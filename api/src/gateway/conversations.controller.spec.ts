import { HttpException } from '@nestjs/common'
import { Types } from 'mongoose'
import { ConversationsController } from './conversations.controller'
import { ConversationsService } from './conversations.service'

describe('ConversationsController', () => {
  const user = { _id: new Types.ObjectId() }
  let service: { list: jest.Mock; unreadCount: jest.Mock; markRead: jest.Mock }
  let controller: ConversationsController

  beforeEach(() => {
    service = {
      list: jest
        .fn()
        .mockResolvedValue({ data: [], nextCursor: null, hasMore: false }),
      unreadCount: jest.fn().mockResolvedValue({ data: { count: 2 } }),
      markRead: jest.fn().mockResolvedValue(undefined),
    }
    controller = new ConversationsController(
      service as unknown as ConversationsService,
    )
  })

  it('passes the parsed list query to the service', async () => {
    const deviceId = new Types.ObjectId()
    await controller.listConversations({
      user,
      query: { limit: '10', search: ' bank ', deviceIds: String(deviceId) },
    })
    expect(service.list).toHaveBeenCalledWith(user, {
      limit: 10,
      cursor: undefined,
      deviceIds: [deviceId],
      search: 'bank',
    })
  })

  it('rejects an invalid query before reaching the service', async () => {
    await expect(
      controller.listConversations({ user, query: { limit: '500' } }),
    ).rejects.toBeInstanceOf(HttpException)
    expect(service.list).not.toHaveBeenCalled()
  })

  it('returns the unread count', async () => {
    expect(await controller.unreadConversationCount({ user })).toEqual({
      data: { count: 2 },
    })
    expect(service.unreadCount).toHaveBeenCalledWith(user)
  })

  it('marks the stored form of the contact read', async () => {
    await controller.markConversationRead(
      { user },
      { contact: '+1 555 555 0123' },
    )
    expect(service.markRead).toHaveBeenCalledWith(
      user,
      '+15555550123',
      undefined,
    )
  })

  it('passes the read time of the request', async () => {
    await controller.markConversationRead(
      { user },
      { contact: '+15555550123', readAt: '2026-12-01T10:30:00.000Z' },
    )
    expect(service.markRead).toHaveBeenCalledWith(
      user,
      '+15555550123',
      new Date('2026-12-01T10:30:00.000Z'),
    )
  })

  it('rejects a mark-read without a contact', async () => {
    await expect(
      controller.markConversationRead({ user }, {} as any),
    ).rejects.toMatchObject({ status: 400 })
    expect(service.markRead).not.toHaveBeenCalled()
  })
})
