import { HttpException } from '@nestjs/common'
import { Types } from 'mongoose'
import { UNREAD_COUNT_CAP } from './conversation-list'
import { decodeCursor } from './cursor'
import { markReadUpdate } from './conversation-summary'
import {
  CONVERSATIONS_MAX_TIME_MS,
  ConversationsService,
} from './conversations.service'
import { SMSType } from './sms-type.enum'

describe('ConversationsService', () => {
  const userId = new Types.ObjectId()
  const user = { _id: userId } as any
  const deviceA = new Types.ObjectId()
  const deviceB = new Types.ObjectId()
  const deletedDevice = new Types.ObjectId()
  const at = (minutes: number) => new Date(Date.UTC(2026, 11, 14, 0, minutes))

  // Conversation rows, filtered with the exact filter the service builds
  let rows: any[]
  let messages: any[]
  const value = (v: any) => (v instanceof Date ? v.getTime() : String(v))
  const matches = (doc: any, filter: any): boolean =>
    Object.entries<any>(filter).every(([key, cond]) => {
      if (key === '$or') return cond.some((sub: any) => matches(doc, sub))
      const field = doc[key]
      // An array field matches when one of its elements does
      const values = Array.isArray(field) ? field : [field]
      if (
        cond instanceof Date ||
        cond instanceof Types.ObjectId ||
        typeof cond !== 'object'
      ) {
        return values.some((v) => value(v) === value(cond))
      }
      return Object.entries<any>(cond).every(([op, arg]) => {
        if (op === '$in')
          return arg.some((x: any) => values.some((v) => value(v) === value(x)))
        if (op === '$lt') return value(field) < value(arg)
        if (op === '$regex') return arg.test(field)
        throw new Error(`operator ${op} not handled`)
      })
    })

  let maxTimeMS: jest.Mock
  let findError: Error | undefined
  const conversationModel = {
    find: jest.fn(),
    countDocuments: jest.fn(),
    updateOne: jest.fn(),
    collection: {
      bulkWrite: jest.fn(),
      updateOne: jest.fn(),
      deleteOne: jest.fn(),
    },
  }
  const smsModel = { find: jest.fn(), findOne: jest.fn() }
  const deviceModel = { find: jest.fn() }
  let service: ConversationsService

  const row = (
    contact: string,
    minutes: number,
    over: Record<string, unknown> = {},
  ) => {
    const lastMessageId = new Types.ObjectId()
    const direction = (over.lastDirection as string) ?? 'received'
    messages.push({
      _id: lastMessageId,
      message: `last ${contact}`,
      status: direction === 'received' ? 'received' : 'delivered',
    })
    rows.push({
      _id: new Types.ObjectId(),
      user: userId,
      contactNumber: contact,
      lastMessageId,
      lastMessageAt: at(minutes),
      lastDirection: direction,
      lastDeviceId: deviceA,
      unread: false,
      ...over,
      deviceIds: over.deviceIds ?? [over.lastDeviceId ?? deviceA],
    })
  }

  beforeEach(() => {
    jest.clearAllMocks()
    rows = []
    messages = []
    findError = undefined
    maxTimeMS = jest.fn()
    conversationModel.find.mockImplementation(
      (filter, _projection, options) => {
        const chain: any = {
          maxTimeMS: (ms: number) => {
            maxTimeMS(ms)
            return chain
          },
          lean: () => chain,
          exec: async () => {
            if (findError) throw findError
            return rows
              .filter((r) => matches(r, filter))
              .sort(
                (a, b) =>
                  b.lastMessageAt - a.lastMessageAt ||
                  (String(b._id) > String(a._id) ? 1 : -1),
              )
              .slice(0, options.limit)
          },
        }
        return chain
      },
    )
    conversationModel.countDocuments.mockImplementation((filter, options) => ({
      exec: async () =>
        Math.min(rows.filter((r) => matches(r, filter)).length, options.limit),
    }))
    conversationModel.updateOne.mockResolvedValue({})
    conversationModel.collection.bulkWrite.mockResolvedValue({})
    conversationModel.collection.updateOne.mockResolvedValue({})
    conversationModel.collection.deleteOne.mockResolvedValue({
      deletedCount: 1,
    })
    smsModel.find.mockImplementation((filter) => ({
      lean: async () =>
        messages.filter((m) =>
          filter._id.$in.some((id: any) => String(id) === String(m._id)),
        ),
    }))
    deviceModel.find.mockResolvedValue([{ _id: deviceA }, { _id: deviceB }])
    service = new ConversationsService(
      smsModel as any,
      deviceModel as any,
      conversationModel as any,
    )
  })

  describe('list', () => {
    it('returns the newest conversations with their last message', async () => {
      row('+15555550101', 10, { unread: true })
      row('mybank', 20, { lastDirection: 'sent' })

      const result = await service.list(user, { limit: 30 })

      expect(result).toEqual({
        data: [
          {
            contact: 'mybank',
            lastMessage: {
              id: String(rows[1].lastMessageId),
              message: 'last mybank',
              direction: 'sent',
              status: 'delivered',
              createdAt: at(20).toISOString(),
              deviceId: String(deviceA),
            },
            unread: false,
          },
          expect.objectContaining({ contact: '+15555550101', unread: true }),
        ],
        nextCursor: null,
        hasMore: false,
      })
      expect(maxTimeMS).toHaveBeenCalledWith(CONVERSATIONS_MAX_TIME_MS)
      // One message query for the whole page
      expect(smsModel.find).toHaveBeenCalledTimes(1)
    })

    it('walks every row once across pages, ties included', async () => {
      for (let i = 0; i < 7; i++) row(`+1555555010${i}`, i < 4 ? 5 : i)
      const seen: string[] = []
      let cursor: any
      for (let page = 0; page < 10; page++) {
        const result = await service.list(user, { limit: 3, cursor })
        seen.push(...result.data.map((c) => c.contact))
        if (!result.hasMore) break
        cursor = decodeCursor(result.nextCursor)
      }
      expect(seen).toHaveLength(7)
      expect(new Set(seen).size).toBe(7)
    })

    it('narrows to the requested devices', async () => {
      row('+15555550101', 10)
      row('+15555550102', 20, { lastDeviceId: deviceB })
      const result = await service.list(user, {
        limit: 30,
        deviceIds: [deviceB],
      })
      expect(result.data.map((c) => c.contact)).toEqual(['+15555550102'])
    })

    it('hides a conversation that only deleted devices had', async () => {
      row('+15555550101', 10)
      row('+15555550102', 20, { lastDeviceId: deletedDevice })
      row('+15555550103', 30, {
        lastDeviceId: deletedDevice,
        deviceIds: [deletedDevice, deviceB],
      })
      const result = await service.list(user, { limit: 30 })
      expect(result.data.map((c) => c.contact)).toEqual([
        '+15555550103',
        '+15555550101',
      ])
    })

    it('finds a conversation by any device it used, not only the last', async () => {
      row('+15555550101', 10, { deviceIds: [deviceA, deviceB] })
      const result = await service.list(user, {
        limit: 30,
        deviceIds: [deviceB],
      })
      expect(result.data.map((c) => c.contact)).toEqual(['+15555550101'])
    })

    it('matches the search against the contact', async () => {
      row('+15555550101', 10)
      row('mybank', 20)
      const result = await service.list(user, { limit: 30, search: '555 0101' })
      expect(result.data.map((c) => c.contact)).toEqual(['+15555550101'])
    })

    it('keeps a row whose message is gone, without its text', async () => {
      row('+15555550101', 10)
      messages = []
      const result = await service.list(user, { limit: 30 })
      expect(result.data[0].lastMessage).toMatchObject({
        message: undefined,
        status: 'received',
      })
    })

    it('answers 404 for a device that is not on the account', async () => {
      const other = new Types.ObjectId()
      await expect(
        service.list(user, { limit: 30, deviceIds: [other] }),
      ).rejects.toMatchObject({
        status: 404,
        response: { error: `Device not found: ${other}` },
      })
      expect(conversationModel.find).not.toHaveBeenCalled()
    })

    it('skips the queries when the account has no devices', async () => {
      deviceModel.find.mockResolvedValue([])
      expect(await service.list(user, { limit: 30 })).toEqual({
        data: [],
        nextCursor: null,
        hasMore: false,
      })
      expect(conversationModel.find).not.toHaveBeenCalled()
    })

    it('answers 503 when the query runs past maxTimeMS', async () => {
      findError = Object.assign(new Error('time limit'), { code: 50 })
      const error = await service.list(user, { limit: 30 }).catch((e) => e)
      expect(error).toBeInstanceOf(HttpException)
      expect(error.getStatus()).toBe(503)
    })

    it('passes other database errors through', async () => {
      findError = new Error('network')
      await expect(service.list(user, { limit: 30 })).rejects.toThrow('network')
    })
  })

  describe('unreadCount', () => {
    it('counts unread rows of live devices up to the cap', async () => {
      row('+15555550101', 10, { unread: true })
      row('+15555550102', 11, { unread: true, lastDeviceId: deletedDevice })
      row('+15555550103', 12)
      expect(await service.unreadCount(user)).toEqual({ data: { count: 1 } })
      expect(conversationModel.countDocuments.mock.calls[0][1]).toEqual({
        limit: UNREAD_COUNT_CAP,
        maxTimeMS: CONVERSATIONS_MAX_TIME_MS,
      })
    })

    it('is zero without a query when there are no devices', async () => {
      deviceModel.find.mockResolvedValue([])
      expect(await service.unreadCount(user)).toEqual({ data: { count: 0 } })
      expect(conversationModel.countDocuments).not.toHaveBeenCalled()
    })
  })

  describe('markRead', () => {
    it('updates the row with the read pipeline, without creating a row', async () => {
      const readAt = new Date('2026-12-14T10:00:00.000Z')
      await service.markRead(user, '+15555550123', readAt)
      const [filter, update, options] =
        conversationModel.collection.updateOne.mock.calls[0]
      expect(filter).toEqual({ user: userId, contactNumber: '+15555550123' })
      expect(update).toEqual(markReadUpdate(readAt))
      expect(options).toBeUndefined()
    })

    it('reads up to now when the request names no time', async () => {
      const before = Date.now()
      await service.markRead(user, '+15555550123')
      const update = conversationModel.collection.updateOne.mock.calls[0][1]
      const readAt = update[0].$set.lastReadAt.$max[1]
      expect(readAt.getTime()).toBeGreaterThanOrEqual(before)
    })
  })

  describe('removeDevice', () => {
    // Rows that still hold the device, as removeDevice queries them
    const pulled = () =>
      conversationModel.collection.updateOne.mock.calls.filter(
        ([, update]) => update.$pull,
      )
    const newestOnLive = (message: any) =>
      smsModel.findOne.mockImplementation(() => {
        const chain: any = {
          maxTimeMS: () => chain,
          lean: () => chain,
          exec: async () => message,
        }
        return chain
      })
    beforeEach(() => {
      // The deleted device is gone from the account
      deviceModel.find.mockResolvedValue([{ _id: deviceA }])
      conversationModel.collection.updateOne.mockImplementation(
        async (filter, update) => {
          const target = rows.find((r) => String(r._id) === String(filter._id))
          if (target && update.$pull) {
            target.deviceIds = target.deviceIds.filter(
              (id: any) => !id.equals(update.$pull.deviceIds),
            )
          }
          return {}
        },
      )
      conversationModel.collection.deleteOne.mockImplementation(
        async (filter) => {
          rows = rows.filter((r) => String(r._id) !== String(filter._id))
          return { deletedCount: 1 }
        },
      )
    })

    it('only takes the device out when another device had the newest message', async () => {
      row('+15555550101', 10, { deviceIds: [deviceA, deletedDevice] })
      await service.removeDevice(userId, deletedDevice)
      expect(smsModel.findOne).not.toHaveBeenCalled()
      expect(rows[0].deviceIds).toEqual([deviceA])
    })

    it('moves the last message to the newest one on a live device', async () => {
      row('+15555550101', 10, {
        lastDeviceId: deletedDevice,
        deviceIds: [deviceA, deletedDevice],
      })
      const lastMessageId = rows[0].lastMessageId
      const live = {
        _id: new Types.ObjectId(),
        createdAt: at(4),
        type: SMSType.SENT,
        device: deviceA,
      }
      newestOnLive(live)

      await service.removeDevice(userId, deletedDevice)

      expect(smsModel.findOne.mock.calls[0][0]).toEqual({
        user: userId,
        contactNumber: '+15555550101',
        device: { $in: [deviceA] },
      })
      const [filter, update] =
        conversationModel.collection.updateOne.mock.calls[0]
      // Applies only while no live write moved the row on
      expect(filter).toEqual({ _id: rows[0]._id, lastMessageId })
      expect(update).toEqual({
        $set: {
          lastMessageId: live._id,
          lastMessageAt: at(4),
          lastDirection: 'sent',
          lastDeviceId: deviceA,
        },
      })
      expect(pulled()).toHaveLength(1)
    })

    it('deletes a conversation with no message left on a live device', async () => {
      row('+15555550101', 10, { lastDeviceId: deletedDevice })
      newestOnLive(null)
      await service.removeDevice(userId, deletedDevice)
      expect(rows).toEqual([])
      expect(pulled()).toHaveLength(0)
    })

    it('clears an unread mark that only the deleted device made', async () => {
      row('+15555550101', 10, {
        unread: true,
        lastReceivedAt: at(10),
        deviceIds: [deviceA, deletedDevice],
      })
      newestOnLive(null)
      await service.removeDevice(userId, deletedDevice)
      const [filter, update] =
        conversationModel.collection.updateOne.mock.calls[0]
      expect(filter).toEqual({ _id: rows[0]._id, lastReceivedAt: at(10) })
      expect(update[0].$set).toEqual({
        lastReceivedAt: '$$REMOVE',
        unread: false,
      })
    })

    it('still takes the device out when the recompute fails', async () => {
      row('+15555550101', 10, {
        lastDeviceId: deletedDevice,
        deviceIds: [deviceA, deletedDevice],
      })
      smsModel.findOne.mockImplementation(() => {
        throw new Error('timeout')
      })
      jest
        .spyOn((service as any).logger, 'error')
        .mockImplementation(() => undefined)
      await service.removeDevice(userId, deletedDevice)
      expect(rows[0].deviceIds).toEqual([deviceA])
    })

    it('works through more rows than one batch', async () => {
      for (let i = 0; i < 450; i++) {
        row(`+1555555${String(i).padStart(4, '0')}`, i, {
          deviceIds: [deviceA, deletedDevice],
        })
      }
      await service.removeDevice(userId, deletedDevice)
      expect(rows.every((r) => r.deviceIds.length === 1)).toBe(true)
      expect(conversationModel.find).toHaveBeenCalledTimes(3)
    })

    it('logs a failure instead of throwing', async () => {
      deviceModel.find.mockRejectedValue(new Error('down'))
      const log = jest
        .spyOn((service as any).logger, 'error')
        .mockImplementation(() => undefined)
      await expect(
        service.removeDevice(userId, deletedDevice),
      ).resolves.toBeUndefined()
      expect(log).toHaveBeenCalled()
    })
  })

  describe('recordMessages', () => {
    const sms = (contactNumber: string | undefined, minutes: number) => ({
      _id: new Types.ObjectId(),
      user: userId,
      device: deviceA,
      contactNumber,
      type: SMSType.RECEIVED,
      createdAt: at(minutes),
    })

    it('writes one unordered upsert per contact', async () => {
      await service.recordMessages([
        sms('+15555550101', 1),
        sms('+15555550101', 2),
        sms('mybank', 3),
        sms(undefined, 4),
      ])
      const [ops, options] =
        conversationModel.collection.bulkWrite.mock.calls[0]
      expect(ops.map((op: any) => op.updateOne.filter.contactNumber)).toEqual([
        '+15555550101',
        'mybank',
      ])
      expect(options).toEqual({ ordered: false })
    })

    it('writes nothing when no message has a contact', async () => {
      await service.recordMessages([sms(undefined, 1)])
      expect(conversationModel.collection.bulkWrite).not.toHaveBeenCalled()
    })

    it('logs a failed write instead of throwing', async () => {
      conversationModel.collection.bulkWrite.mockRejectedValue(
        new Error('down'),
      )
      const log = jest
        .spyOn((service as any).logger, 'error')
        .mockImplementation(() => undefined)
      await expect(
        service.recordMessages([sms('+15555550101', 1)]),
      ).resolves.toBeUndefined()
      expect(log).toHaveBeenCalled()
    })
  })
})
