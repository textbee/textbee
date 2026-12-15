import { HttpException } from '@nestjs/common'
import { Types } from 'mongoose'
import { UNREAD_COUNT_CAP } from './conversation-list'
import { decodeCursor } from './cursor'
import { markReadUpdate } from './conversation-summary'
import {
  CONVERSATIONS_MAX_TIME_MS,
  ConversationsService,
  REMOVE_DEVICE_JOB,
  REPAIR_BATCH,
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
      if (cond === null) return field === undefined || field === null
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
        if (op === '$not' && arg.$elemMatch?.$in)
          return !arg.$elemMatch.$in.some((x: any) =>
            values.some((v) => value(v) === value(x)),
          )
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
      updateMany: jest.fn(),
      deleteOne: jest.fn(),
    },
  }
  const smsModel = { find: jest.fn(), aggregate: jest.fn() }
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

  describe('device repair', () => {
    // sms rows the repair reads, grouped the way its aggregation groups them
    let smsRows: any[]
    const sms = (
      contact: string,
      minutes: number,
      type: SMSType,
      device: Types.ObjectId,
    ) =>
      smsRows.push({
        _id: new Types.ObjectId(),
        contactNumber: contact,
        createdAt: at(minutes),
        type,
        device,
      })
    const applyUpdate = (doc: any, update: any) => {
      const out = { ...doc, ...update.$set }
      for (const field of Object.keys(update.$unset ?? {})) delete out[field]
      if (update.$pull)
        out.deviceIds = out.deviceIds.filter(
          (id: any) => !id.equals(update.$pull.deviceIds),
        )
      if (update.$inc) out.rev = (out.rev ?? 0) + update.$inc.rev
      return out
    }
    let queue: { add: jest.Mock; getJob: jest.Mock }
    let repairModel: {
      updateOne: jest.Mock
      deleteOne: jest.Mock
      find: jest.Mock
    }

    beforeEach(() => {
      smsRows = []
      queue = {
        add: jest.fn().mockResolvedValue({}),
        getJob: jest.fn().mockResolvedValue(null),
      }
      repairModel = {
        updateOne: jest.fn().mockResolvedValue({}),
        deleteOne: jest.fn().mockResolvedValue({}),
        find: jest.fn(),
      }
      service = new ConversationsService(
        smsModel as any,
        deviceModel as any,
        conversationModel as any,
        repairModel as any,
        queue as any,
      )
      // The deleted device is gone from the account
      deviceModel.find.mockResolvedValue([{ _id: deviceA }, { _id: deviceB }])
      smsModel.aggregate.mockImplementation((pipeline: any[]) => {
        const match = pipeline[0].$match
        const groups = new Map<string, any>()
        for (const m of [...smsRows].sort(
          (a, b) => b.createdAt - a.createdAt,
        )) {
          if (!match.contactNumber.$in.includes(m.contactNumber)) continue
          if (!match.device.$in.some((d: any) => d.equals(m.device))) continue
          const g = groups.get(m.contactNumber) ?? {
            _id: m.contactNumber,
            messageId: m._id,
            createdAt: m.createdAt,
            type: m.type,
            device: m.device,
            receivedAt: null,
          }
          if (m.type === SMSType.RECEIVED && !g.receivedAt)
            g.receivedAt = m.createdAt
          groups.set(m.contactNumber, g)
        }
        return { option: async () => [...groups.values()] }
      })
      conversationModel.collection.bulkWrite.mockImplementation(async (ops) => {
        for (const op of ops) {
          if (op.deleteOne) {
            rows = rows.filter((r) => !matches(r, op.deleteOne.filter))
            continue
          }
          const { filter, update } = op.updateOne
          const target = rows.find((r) => matches(r, filter))
          if (!target) continue
          rows[rows.indexOf(target)] = applyUpdate(target, update)
        }
        return {}
      })
      conversationModel.collection.updateMany.mockImplementation(
        async (filter, update) => {
          rows = rows.map((r) =>
            matches(r, filter) ? applyUpdate(r, update) : r,
          )
          return {}
        },
      )
    })

    // Runs the batches the way the queue would, with a fresh service per
    // batch, as after a restart between two jobs
    const runAll = async () => {
      let batches = 0
      let kept: string[] = []
      for (;;) {
        const fresh = new ConversationsService(
          smsModel as any,
          deviceModel as any,
          conversationModel as any,
          repairModel as any,
          queue as any,
        )
        batches++
        const result = await fresh.repairDeviceBatch(
          userId,
          deletedDevice,
          kept,
        )
        if (!result.more) break
        kept = result.kept
      }
      return batches
    }

    it('stores the repair, then queues the first batch with a job id per device', async () => {
      await service.removeDevice(userId, deletedDevice)
      expect(repairModel.updateOne).toHaveBeenCalledWith(
        { deviceId: deletedDevice },
        { $setOnInsert: { user: userId, deviceId: deletedDevice, step: 0 } },
        { upsert: true },
      )
      expect(queue.add).toHaveBeenCalledWith(
        REMOVE_DEVICE_JOB,
        { userId: String(userId), deviceId: String(deletedDevice), step: 0 },
        { jobId: `${deletedDevice}:0` },
      )
      expect(repairModel.updateOne.mock.invocationCallOrder[0]).toBeLessThan(
        queue.add.mock.invocationCallOrder[0],
      )
    })

    it('keeps the stored repair when the queue rejects the job', async () => {
      queue.add.mockRejectedValue(new Error('redis down'))
      const log = jest
        .spyOn((service as any).logger, 'error')
        .mockImplementation(() => undefined)
      await expect(
        service.removeDevice(userId, deletedDevice),
      ).resolves.toBeUndefined()
      expect(repairModel.updateOne).toHaveBeenCalled()
      expect(repairModel.deleteOne).not.toHaveBeenCalled()
      expect(log).toHaveBeenCalled()
    })

    it('still queues the repair when storing it fails', async () => {
      repairModel.updateOne.mockRejectedValue(new Error('db down'))
      jest
        .spyOn((service as any).logger, 'error')
        .mockImplementation(() => undefined)
      await service.removeDevice(userId, deletedDevice)
      expect(queue.add).toHaveBeenCalled()
    })

    it('moves the stored step forward, and deletes the repair after the last batch', async () => {
      await service.recordRepairStep(deletedDevice, 3)
      expect(repairModel.updateOne).toHaveBeenCalledWith(
        { deviceId: deletedDevice, step: { $lt: 3 } },
        { $set: { step: 3 } },
      )
      await service.recordRepairStep(deletedDevice, null)
      expect(repairModel.deleteOne).toHaveBeenCalledWith({
        deviceId: deletedDevice,
      })
    })

    describe('resumeStalledRepairs', () => {
      const before = new Date('2026-12-14T10:00:00.000Z')
      const stored = (step: number) => ({
        user: userId,
        deviceId: deletedDevice,
        step,
      })
      const storedRepairs = (list: any[]) =>
        repairModel.find.mockReturnValue({
          lean: () => ({ exec: async () => list }),
        })
      const jobIn = (state: string) => {
        const job = {
          getState: jest.fn().mockResolvedValue(state),
          retry: jest.fn(),
        }
        queue.getJob.mockResolvedValue(job)
        return job
      }

      it('reads only repairs with no progress since the cutoff', async () => {
        storedRepairs([])
        expect(await service.resumeStalledRepairs(before)).toBe(0)
        expect(repairModel.find.mock.calls[0][0]).toEqual({
          updatedAt: { $lt: before },
        })
      })

      it('adds a lost job again under the same job id', async () => {
        storedRepairs([stored(2)])
        expect(await service.resumeStalledRepairs(before)).toBe(1)
        expect(queue.getJob).toHaveBeenCalledWith(`${deletedDevice}:2`)
        expect(queue.add).toHaveBeenCalledWith(
          REMOVE_DEVICE_JOB,
          { userId: String(userId), deviceId: String(deletedDevice), step: 2 },
          { jobId: `${deletedDevice}:2` },
        )
      })

      it('retries a job that used up its attempts', async () => {
        storedRepairs([stored(0)])
        const job = jobIn('failed')
        expect(await service.resumeStalledRepairs(before)).toBe(1)
        expect(job.retry).toHaveBeenCalled()
        expect(queue.add).not.toHaveBeenCalled()
      })

      it('queues the next step when a step finished without its mark', async () => {
        storedRepairs([stored(1)])
        jobIn('completed')
        await service.resumeStalledRepairs(before)
        expect(queue.add.mock.calls[0][2]).toEqual({
          jobId: `${deletedDevice}:2`,
        })
      })

      it('leaves a job that is still in line', async () => {
        storedRepairs([stored(1)])
        const job = jobIn('waiting')
        expect(await service.resumeStalledRepairs(before)).toBe(0)
        expect(job.retry).not.toHaveBeenCalled()
        expect(queue.add).not.toHaveBeenCalled()
      })
    })

    it('only takes the device out when another device had the newest message', async () => {
      row('+15555550101', 10, { deviceIds: [deviceA, deletedDevice] })
      expect(
        (await service.repairDeviceBatch(userId, deletedDevice)).more,
      ).toBe(false)
      expect(smsModel.aggregate).not.toHaveBeenCalled()
      expect(rows[0].deviceIds).toEqual([deviceA])
    })

    it('moves the last message to the newest one on a live device', async () => {
      row('+15555550101', 10, {
        lastDeviceId: deletedDevice,
        deviceIds: [deviceA, deletedDevice],
      })
      sms('+15555550101', 10, SMSType.RECEIVED, deletedDevice)
      sms('+15555550101', 4, SMSType.SENT, deviceA)
      sms('+15555550101', 2, SMSType.SENT, deviceB)
      await service.repairDeviceBatch(userId, deletedDevice)
      expect(rows[0]).toMatchObject({
        lastMessageId: smsRows[1]._id,
        lastMessageAt: at(4),
        lastDirection: 'sent',
        lastDeviceId: deviceA,
        deviceIds: [deviceA],
      })
    })

    it('deletes a conversation with no message left on a live device', async () => {
      row('+15555550101', 10, { lastDeviceId: deletedDevice })
      sms('+15555550101', 10, SMSType.RECEIVED, deletedDevice)
      expect(
        (await service.repairDeviceBatch(userId, deletedDevice)).more,
      ).toBe(false)
      expect(rows).toEqual([])
    })

    // After the repair read the sms, a live device uploads an older
    // message. Its summary write moves rev on and keeps the newer fields.
    const lateLiveSms = (minutes: number, type: SMSType) => {
      const aggregate = smsModel.aggregate.getMockImplementation()!
      smsModel.aggregate.mockImplementationOnce((pipeline: any[]) => {
        const result = aggregate(pipeline)
        sms('+15555550101', minutes, type, deviceA)
        const [current] = rows
        rows[0] = {
          ...current,
          deviceIds: current.deviceIds.some((id: any) => id.equals(deviceA))
            ? current.deviceIds
            : [...current.deviceIds, deviceA],
          rev: (current.rev ?? 0) + 1,
        }
        return result
      })
    }

    it('keeps a row that a late SMS from a live device joined during the batch', async () => {
      // Only the deleted device has messages with this contact
      row('+15555550101', 10, { lastDeviceId: deletedDevice })
      sms('+15555550101', 10, SMSType.RECEIVED, deletedDevice)
      lateLiveSms(3, SMSType.RECEIVED)

      const first = await service.repairDeviceBatch(userId, deletedDevice)
      expect(first.more).toBe(true)
      expect(rows).toHaveLength(1)
      // The skipped row keeps the device, so the next batch reads it again
      expect(rows[0].deviceIds.map(String)).toContain(String(deletedDevice))
      await service.repairDeviceBatch(userId, deletedDevice, first.kept)
      expect(rows[0]).toMatchObject({
        lastMessageAt: at(3),
        lastDeviceId: deviceA,
        deviceIds: [deviceA],
      })
    })

    it('keeps the preview of a late live SMS older than the deleted one', async () => {
      row('+15555550101', 10, {
        lastDeviceId: deletedDevice,
        deviceIds: [deviceA, deletedDevice],
      })
      sms('+15555550101', 3, SMSType.RECEIVED, deviceA)
      sms('+15555550101', 9, SMSType.RECEIVED, deletedDevice)
      sms('+15555550101', 10, SMSType.RECEIVED, deletedDevice)
      // Arrives between the repair read and its write
      lateLiveSms(7, SMSType.RECEIVED)

      const first = await service.repairDeviceBatch(userId, deletedDevice)
      // The stale 3 minute result is not written
      expect(first.more).toBe(true)
      expect(rows[0]).toMatchObject({
        lastMessageAt: at(10),
        lastDeviceId: deletedDevice,
      })
      await service.repairDeviceBatch(userId, deletedDevice, first.kept)
      expect(rows[0]).toMatchObject({
        lastMessageAt: at(7),
        lastDeviceId: deviceA,
        deviceIds: [deviceA],
      })
    })

    it('keeps unread for a late live SMS received after the read', async () => {
      row('+15555550101', 10, {
        unread: true,
        lastReceivedAt: at(9),
        lastReadAt: at(5),
        deviceIds: [deviceA, deletedDevice],
      })
      sms('+15555550101', 3, SMSType.RECEIVED, deviceA)
      sms('+15555550101', 9, SMSType.RECEIVED, deletedDevice)
      sms('+15555550101', 10, SMSType.SENT, deviceA)
      // Arrives between the repair read and its write
      lateLiveSms(7, SMSType.RECEIVED)

      const first = await service.repairDeviceBatch(userId, deletedDevice)
      // The stale 3 minute result does not clear unread
      expect(first.more).toBe(true)
      expect(rows[0]).toMatchObject({ unread: true, lastReceivedAt: at(9) })
      await service.repairDeviceBatch(userId, deletedDevice, first.kept)
      expect(rows[0]).toMatchObject({
        unread: true,
        lastReceivedAt: at(7),
        deviceIds: [deviceA],
      })
    })

    it('takes only the device out of a row skipped twice', async () => {
      row('+15555550101', 10, { lastDeviceId: deletedDevice })
      sms('+15555550101', 10, SMSType.RECEIVED, deletedDevice)
      // Each write is skipped: another write moves rev on every time
      conversationModel.collection.bulkWrite.mockImplementation(async () => {
        rows[0] = { ...rows[0], rev: (rows[0].rev ?? 0) + 1 }
        return {}
      })

      const first = await service.repairDeviceBatch(userId, deletedDevice)
      expect(first).toEqual({ more: true, kept: [String(rows[0]._id)] })
      expect(rows[0].deviceIds.map(String)).toContain(String(deletedDevice))

      const second = await service.repairDeviceBatch(
        userId,
        deletedDevice,
        first.kept,
      )
      // The row stays with its last message; the chain ends
      expect(second).toEqual({ more: false, kept: [] })
      expect(rows).toHaveLength(1)
      expect(rows[0].deviceIds).toEqual([])
      expect(
        (await service.repairDeviceBatch(userId, deletedDevice, second.kept))
          .more,
      ).toBe(false)
    })

    it('clears an unread mark that only the deleted device made', async () => {
      row('+15555550101', 10, {
        unread: true,
        lastReceivedAt: at(8),
        lastReadAt: at(5),
        deviceIds: [deviceA, deletedDevice],
      })
      sms('+15555550101', 8, SMSType.RECEIVED, deletedDevice)
      sms('+15555550101', 3, SMSType.RECEIVED, deviceA)
      sms('+15555550101', 10, SMSType.SENT, deviceA)
      await service.repairDeviceBatch(userId, deletedDevice)
      expect(rows[0]).toMatchObject({ unread: false, lastReceivedAt: at(3) })
    })

    it('keeps unread when a live device received a message after the read', async () => {
      row('+15555550101', 10, {
        unread: true,
        lastReceivedAt: at(9),
        lastReadAt: at(5),
        deviceIds: [deviceA, deletedDevice],
      })
      sms('+15555550101', 9, SMSType.RECEIVED, deletedDevice)
      sms('+15555550101', 7, SMSType.RECEIVED, deviceA)
      await service.repairDeviceBatch(userId, deletedDevice)
      expect(rows[0]).toMatchObject({ unread: true, lastReceivedAt: at(7) })
    })

    it('leaves a row a live message changed since the batch read it', async () => {
      row('+15555550101', 10, {
        unread: true,
        lastReceivedAt: at(9),
        deviceIds: [deviceA, deletedDevice],
      })
      sms('+15555550101', 9, SMSType.RECEIVED, deletedDevice)
      const read = conversationModel.find.getMockImplementation()!
      conversationModel.find.mockImplementationOnce((...args: any[]) => {
        const chain = read(...args)
        const exec = chain.exec
        chain.exec = async () => {
          const found = (await exec()).map((r: any) => ({ ...r }))
          // A live message arrives after the read
          rows[0].lastReceivedAt = at(20)
          rows[0].rev = 1
          return found
        }
        return chain
      })
      expect(
        (await service.repairDeviceBatch(userId, deletedDevice)).more,
      ).toBe(true)
      expect(rows[0]).toMatchObject({ unread: true, lastReceivedAt: at(20) })
      expect(rows[0].deviceIds.map(String)).toContain(String(deletedDevice))
    })

    it('covers every row over several batches and resumes after a restart', async () => {
      const count = REPAIR_BATCH * 2 + 50
      for (let i = 0; i < count; i++) {
        const contact = `+1555556${String(i).padStart(4, '0')}`
        row(contact, i, {
          lastDeviceId: deletedDevice,
          unread: true,
          lastReceivedAt: at(i),
          deviceIds: [deviceA, deletedDevice],
        })
        sms(contact, i, SMSType.RECEIVED, deletedDevice)
        sms(contact, -1, SMSType.SENT, deviceA)
      }
      expect(await runAll()).toBe(3)
      expect(rows).toHaveLength(count)
      expect(
        rows.every(
          (r) =>
            r.deviceIds.length === 1 &&
            r.lastDeviceId.equals(deviceA) &&
            r.unread === false,
        ),
      ).toBe(true)
      // One read of sms per batch, not one per row
      expect(smsModel.aggregate).toHaveBeenCalledTimes(3)
    })

    it('is safe to run a batch again', async () => {
      row('+15555550101', 10, {
        lastDeviceId: deletedDevice,
        deviceIds: [deviceA, deletedDevice],
      })
      sms('+15555550101', 4, SMSType.SENT, deviceA)
      await service.repairDeviceBatch(userId, deletedDevice)
      const after = { ...rows[0] }
      expect(
        (await service.repairDeviceBatch(userId, deletedDevice)).more,
      ).toBe(false)
      expect(rows[0]).toEqual(after)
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
