import { HttpException } from '@nestjs/common'
import { Types } from 'mongoose'
import {
  contactSearchPattern,
  conversationListFilter,
  parseConversationContact,
  parseConversationQuery,
  parseReadAt,
} from './conversation-list'
import { encodeCursor } from './cursor'

const errorOf = (fn: () => unknown) => {
  try {
    fn()
  } catch (error) {
    expect(error).toBeInstanceOf(HttpException)
    return {
      status: (error as HttpException).getStatus(),
      body: (error as HttpException).getResponse() as any,
    }
  }
  throw new Error('expected an error')
}

describe('parseConversationQuery', () => {
  it('defaults to 30 rows and no filters', () => {
    expect(parseConversationQuery({})).toEqual({
      limit: 30,
      cursor: undefined,
      deviceIds: undefined,
      search: undefined,
    })
  })

  it('accepts a limit from 1 to 50', () => {
    expect(parseConversationQuery({ limit: '1' }).limit).toBe(1)
    expect(parseConversationQuery({ limit: '50' }).limit).toBe(50)
    expect(parseConversationQuery({ limit: ' ' }).limit).toBe(30)
  })

  it.each(['0', '51', '-1', '2.5', 'ten'])('rejects limit %s', (limit) => {
    const { status, body } = errorOf(() => parseConversationQuery({ limit }))
    expect(status).toBe(400)
    expect(body.error).toContain('from 1 to 50')
  })

  it('rejects a repeated parameter', () => {
    expect(
      errorOf(() => parseConversationQuery({ search: ['a', 'b'] })).status,
    ).toBe(400)
  })

  it('decodes the cursor and the device ids', () => {
    const id = new Types.ObjectId()
    const at = new Date('2026-12-14T10:00:00Z')
    const deviceId = new Types.ObjectId()
    const parsed = parseConversationQuery({
      cursor: encodeCursor(at, id),
      deviceIds: `${deviceId}`,
    })
    expect(parsed.cursor).toEqual({ createdAt: at, id })
    expect(parsed.deviceIds).toEqual([deviceId])
  })

  it('rejects a cursor that was not issued by the API', () => {
    expect(
      errorOf(() => parseConversationQuery({ cursor: 'abc' })).status,
    ).toBe(400)
  })

  it('trims the search and caps its length', () => {
    expect(parseConversationQuery({ search: '  bank ' }).search).toBe('bank')
    expect(parseConversationQuery({ search: '   ' }).search).toBeUndefined()
    expect(
      errorOf(() => parseConversationQuery({ search: 'x'.repeat(65) })).status,
    ).toBe(400)
  })
})

describe('parseConversationContact', () => {
  it('returns the stored form of the contact', () => {
    expect(parseConversationContact({ contact: '+15555550123' })).toBe(
      '+15555550123',
    )
    expect(parseConversationContact({ contact: '+1 (555) 555-0123' })).toBe(
      '+15555550123',
    )
    expect(parseConversationContact({ contact: 'MyBank' })).toBe('mybank')
    expect(parseConversationContact({ contact: '12345' })).toBe('12345')
  })

  it.each([
    undefined,
    null,
    {},
    { contact: '' },
    { contact: 5 },
    { contact: '+-' },
  ])('rejects %p', (body) => {
    expect(errorOf(() => parseConversationContact(body)).status).toBe(400)
  })

  it('accepts a contact as long as a stored email sender', () => {
    const email = `${'a'.repeat(300)}@example.com`
    expect(parseConversationContact({ contact: email })).toBe(email)
    expect(
      errorOf(() => parseConversationContact({ contact: 'a'.repeat(321) }))
        .status,
    ).toBe(400)
  })
})

describe('parseReadAt', () => {
  const now = new Date('2026-12-14T12:00:00.000Z')

  it('is undefined when the request names no time', () => {
    expect(parseReadAt({}, now)).toBeUndefined()
    expect(parseReadAt({ readAt: '' }, now)).toBeUndefined()
    expect(parseReadAt(null, now)).toBeUndefined()
  })

  it('reads an ISO time', () => {
    expect(parseReadAt({ readAt: '2026-12-14T10:30:00.000Z' }, now)).toEqual(
      new Date('2026-12-14T10:30:00.000Z'),
    )
  })

  it('treats a time in the future as now', () => {
    expect(parseReadAt({ readAt: '2027-01-01T00:00:00.000Z' }, now)).toEqual(
      now,
    )
  })

  it('rejects a value that is not a date', () => {
    expect(errorOf(() => parseReadAt({ readAt: 'soon' }, now)).status).toBe(400)
    expect(errorOf(() => parseReadAt({ readAt: 5 }, now)).status).toBe(400)
  })
})

describe('contactSearchPattern', () => {
  const finds = (search: string, stored: string) =>
    contactSearchPattern(search).test(stored)

  it('finds an E.164 number from a local or formatted spelling', () => {
    expect(finds('555-0123', '+15555550123')).toBe(true)
    expect(finds('+1 555 555 0123', '+15555550123')).toBe(true)
    expect(finds('001 555 555 0123', '+15555550123')).toBe(true)
    expect(finds('0555 555', '+15555550123')).toBe(true)
    expect(finds('4444', '+15555550123')).toBe(false)
  })

  it('finds a sender name in any case', () => {
    expect(finds('BANK', 'mybank')).toBe(true)
    expect(finds('shop', 'mybank')).toBe(false)
  })

  it('treats regex characters as text', () => {
    expect(finds('a.c', 'abc')).toBe(false)
    expect(() => contactSearchPattern('(')).not.toThrow()
  })

  it('keeps an all-zero search', () => {
    expect(finds('00', '1001')).toBe(true)
  })
})

describe('conversationListFilter', () => {
  const userId = new Types.ObjectId()
  const deviceIds = [new Types.ObjectId()]

  it('scopes to the account and to conversations on these devices', () => {
    expect(conversationListFilter({ userId, deviceIds })).toEqual({
      user: userId,
      deviceIds: { $in: deviceIds },
    })
  })

  it('matches the search against contactNumber', () => {
    const filter = conversationListFilter({ userId, deviceIds, search: 'Bank' })
    expect(filter.contactNumber).toEqual({ $regex: /bank/ })
  })

  it('pages on time then id', () => {
    const id = new Types.ObjectId()
    const at = new Date('2026-12-14T10:00:00Z')
    const filter = conversationListFilter({
      userId,
      deviceIds,
      cursor: { createdAt: at, id },
    })
    expect(filter.$or).toEqual([
      { lastMessageAt: { $lt: at } },
      { lastMessageAt: at, _id: { $lt: id } },
    ])
  })
})
