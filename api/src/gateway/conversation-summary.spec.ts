import { Types } from 'mongoose'
import {
  conversationChanges,
  ConversationMessage,
  conversationUpsert,
  markReadUpdate,
} from './conversation-summary'
import { SMSType } from './sms-type.enum'

// Applies the upsert the way MongoDB would, for the operators it uses, so
// ordering rules are tested on real documents rather than on the shape
const NOW = new Date('2027-01-01T00:00:00Z')
const rank = (v: any): [number, any] => {
  if (v === undefined || v === null) return [0, 0]
  if (typeof v === 'boolean') return [3, v ? 1 : 0]
  if (v instanceof Types.ObjectId) return [1, v.toHexString()]
  if (v instanceof Date) return [2, v.getTime()]
  return [1, v]
}
const cmp = (a: any, b: any) => {
  const [ra, va] = rank(a)
  const [rb, vb] = rank(b)
  if (ra !== rb) return ra - rb
  return va < vb ? -1 : va > vb ? 1 : 0
}
const evaluate = (expr: any, doc: any): any => {
  if (Array.isArray(expr)) return expr.map((e) => evaluate(e, doc))
  if (typeof expr === 'string' && expr === '$$NOW') return NOW
  if (typeof expr === 'string' && expr.startsWith('$'))
    return doc[expr.slice(1)]
  if (
    !expr ||
    typeof expr !== 'object' ||
    expr instanceof Date ||
    expr instanceof Types.ObjectId
  )
    return expr
  const [op, args] = Object.entries<any>(expr)[0]
  const v = (i: number) => evaluate(args[i], doc)
  switch (op) {
    case '$cond':
      return v(0) ? v(1) : v(2)
    case '$or':
      return args.some((a: any) => evaluate(a, doc))
    case '$and':
      return args.every((a: any) => evaluate(a, doc))
    case '$gt':
      return cmp(v(0), v(1)) > 0
    case '$lte':
      return cmp(v(0), v(1)) <= 0
    case '$eq':
      return cmp(v(0), v(1)) === 0
    case '$ifNull':
      return v(0) ?? v(1)
    case '$add':
      return v(0) + v(1)
    case '$setUnion': {
      // MongoDB leaves the order open; sorted here so rows compare equal
      const all = args.flatMap((a: any) => evaluate(a, doc) ?? [])
      const byHex = new Map(all.map((id: any) => [String(id), id]))
      return [...byHex.keys()].sort().map((k) => byHex.get(k))
    }
    case '$max':
      return args
        .map((a: any) => evaluate(a, doc))
        .filter((x: any) => x != null)
        .sort(cmp)
        .at(-1)
    default:
      throw new Error(`operator ${op} not handled`)
  }
}

describe('conversation summary', () => {
  const user = new Types.ObjectId()
  const deviceA = new Types.ObjectId()
  const deviceB = new Types.ObjectId()
  const at = (minutes: number) => new Date(Date.UTC(2026, 11, 14, 0, minutes))
  const message = (
    minutes: number,
    type: SMSType,
    over: Partial<ConversationMessage> = {},
  ): ConversationMessage => ({
    _id: new Types.ObjectId(),
    user,
    device: deviceA,
    contactNumber: '+15555550123',
    type,
    createdAt: at(minutes),
    ...over,
  })

  // A store of conversation rows keyed by contact, written with the upserts
  let rows: Map<string, any>
  // Each $set stage reads the document the stage before it wrote
  const run = (stages: any[], doc: any) =>
    stages.reduce((current, stage) => {
      const next = { ...current }
      for (const [field, expr] of Object.entries(stage.$set)) {
        next[field] = evaluate(expr, current)
      }
      return next
    }, doc)
  const apply = (messages: ConversationMessage[], options = {}) => {
    for (const change of conversationChanges(messages)) {
      const { filter, update } = conversationUpsert(change, options).updateOne
      const key = `${filter.user}:${filter.contactNumber}`
      rows.set(key, run(update, rows.get(key) ?? { ...filter }))
    }
  }
  const row = (contact = '+15555550123') => rows.get(`${user}:${contact}`)
  const markRead = (minutes: number) => {
    const key = `${user}:+15555550123`
    rows.set(key, run(markReadUpdate(at(minutes)), rows.get(key)))
  }

  beforeEach(() => {
    rows = new Map()
  })

  describe('conversationChanges', () => {
    it('keeps one change per contact with its newest message', () => {
      const older = message(1, SMSType.RECEIVED)
      const newer = message(2, SMSType.SENT, { device: deviceB })
      const other = message(3, SMSType.SENT, { contactNumber: 'mybank' })
      const changes = conversationChanges([newer, other, older])
      expect(changes).toHaveLength(2)
      expect(changes[0]).toEqual({
        user,
        contactNumber: '+15555550123',
        lastMessageId: newer._id,
        lastMessageAt: at(2),
        lastDirection: 'sent',
        lastDeviceId: deviceB,
        lastReceivedAt: at(1),
        deviceIds: [deviceB, deviceA],
      })
    })

    it('breaks a time tie on the message id', () => {
      const first = message(1, SMSType.SENT)
      const second = message(1, SMSType.SENT)
      expect(conversationChanges([second, first])[0].lastMessageId).toBe(
        second._id,
      )
    })

    it('skips messages without a contact or a time', () => {
      expect(
        conversationChanges([
          message(1, SMSType.SENT, { contactNumber: undefined }),
          message(1, SMSType.SENT, { createdAt: undefined }),
        ]),
      ).toEqual([])
    })

    it('reads populated user and device refs', () => {
      const [change] = conversationChanges([
        message(1, SMSType.SENT, {
          user: { _id: user },
          device: { _id: deviceB },
        }),
      ])
      expect(change.user).toBe(user)
      expect(change.lastDeviceId).toBe(deviceB)
    })
  })

  describe('conversationUpsert', () => {
    it('creates a row for a received message as unread', () => {
      const received = message(5, SMSType.RECEIVED)
      apply([received])
      expect(row()).toEqual({
        user,
        contactNumber: '+15555550123',
        lastMessageId: received._id,
        lastMessageAt: at(5),
        lastDirection: 'received',
        lastDeviceId: deviceA,
        deviceIds: [deviceA],
        lastReceivedAt: at(5),
        unread: true,
        createdAt: NOW,
        updatedAt: NOW,
        rev: 1,
      })
    })

    it('creates a row for a sent message as read', () => {
      apply([message(5, SMSType.SENT)])
      expect(row().unread).toBe(false)
      expect(row().lastReceivedAt).toBeUndefined()
    })

    it('keeps the newest message when an older one arrives later', () => {
      const newer = message(10, SMSType.SENT, { device: deviceB })
      apply([newer])
      apply([message(5, SMSType.RECEIVED)])
      expect(row()).toMatchObject({
        lastMessageId: newer._id,
        lastMessageAt: at(10),
        lastDirection: 'sent',
        lastDeviceId: deviceB,
        lastReceivedAt: at(5),
      })
      expect(row().deviceIds.map(String).sort()).toEqual(
        [deviceA, deviceB].map(String).sort(),
      )
    })

    it('adds each device once', () => {
      apply([message(1, SMSType.SENT), message(2, SMSType.SENT)])
      apply([message(3, SMSType.RECEIVED, { device: deviceB })])
      apply([message(4, SMSType.SENT)])
      expect(row().deviceIds).toHaveLength(2)
    })

    it('ends the same whatever order the writes run in', () => {
      const messages = [
        message(1, SMSType.RECEIVED),
        message(3, SMSType.SENT),
        message(2, SMSType.RECEIVED),
      ]
      apply([messages[0]])
      apply([messages[1]])
      apply([messages[2]])
      const forward = { ...row(), createdAt: undefined }
      rows = new Map()
      apply([messages[2]])
      apply([messages[1]])
      apply([messages[0]])
      expect({ ...row(), createdAt: undefined }).toEqual(forward)
      expect(forward).toMatchObject({
        lastMessageAt: at(3),
        lastReceivedAt: at(2),
      })
    })

    it('is unchanged when the same message is recorded twice', () => {
      const received = message(5, SMSType.RECEIVED)
      apply([received])
      const before = { ...row() }
      apply([received])
      // Only the write count moves
      expect(row()).toEqual({ ...before, rev: before.rev + 1 })
    })

    it('never moves lastReceivedAt back', () => {
      apply([message(10, SMSType.RECEIVED)])
      apply([message(4, SMSType.RECEIVED)])
      expect(row().lastReceivedAt).toEqual(at(10))
    })

    it('turns unread again only for a message received after the last read', () => {
      apply([message(5, SMSType.RECEIVED)])
      markRead(20)
      apply([message(15, SMSType.RECEIVED)])
      expect(row().unread).toBe(false)
      apply([message(25, SMSType.SENT)])
      expect(row().unread).toBe(false)
      apply([message(30, SMSType.RECEIVED)])
      expect(row().unread).toBe(true)
    })

    it('keeps a row unread when the read is older than the newest received message', () => {
      apply([message(5, SMSType.RECEIVED), message(9, SMSType.RECEIVED)])
      markRead(7)
      expect(row()).toMatchObject({ unread: true, lastReadAt: at(7) })
      markRead(9)
      expect(row()).toMatchObject({ unread: false, lastReadAt: at(9) })
    })

    it('never moves lastReadAt back', () => {
      apply([message(5, SMSType.RECEIVED)])
      markRead(20)
      markRead(6)
      expect(row()).toMatchObject({ unread: false, lastReadAt: at(20) })
    })

    it('reads a row that never received a message', () => {
      apply([message(5, SMSType.SENT)])
      markRead(5)
      expect(row()).toMatchObject({ unread: false, lastReadAt: at(5) })
    })

    it('never makes a backfilled row unread', () => {
      apply([message(5, SMSType.RECEIVED)], { backfill: true })
      expect(row().unread).toBe(false)
    })

    it('keeps the unread a live write set when the backfill runs after it', () => {
      apply([message(50, SMSType.RECEIVED)])
      apply([message(5, SMSType.RECEIVED), message(6, SMSType.SENT)], {
        backfill: true,
      })
      expect(row()).toMatchObject({ unread: true, lastMessageAt: at(50) })
    })

    it('upserts by account and contact', () => {
      const { filter, upsert } = conversationUpsert(
        conversationChanges([message(1, SMSType.SENT)])[0],
      ).updateOne
      expect(filter).toEqual({ user, contactNumber: '+15555550123' })
      expect(upsert).toBe(true)
    })

    it('moves rev on with every write, a backfill and a read included', () => {
      apply([message(1, SMSType.SENT)])
      expect(row().rev).toBe(1)
      // An older message leaves the fields but still counts as a write
      apply([message(10, SMSType.RECEIVED)])
      apply([message(5, SMSType.RECEIVED)], { backfill: true })
      expect(row()).toMatchObject({ rev: 3, lastMessageAt: at(10) })
      markRead(20)
      expect(row().rev).toBe(4)
    })
  })
})
