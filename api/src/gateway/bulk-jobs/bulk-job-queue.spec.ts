import { Types } from 'mongoose'
import { BulkFakeModel } from '../../../test/bulk-job-fakes'
import { GatewayService } from '../gateway.service'
import { PARKED, WAVE_RUN } from './bulk-sms-state'

// GatewayService.queueBulkJobMessages: the hand-off from a bulk job chunk to
// the wave queue, shared with send-bulk-sms
describe('GatewayService.queueBulkJobMessages', () => {
  const none = {} as any
  let sms: BulkFakeModel
  let devices: BulkFakeModel
  let queue: Record<string, jest.Mock>
  let batchStatus: { refresh: jest.Mock }
  let gateway: GatewayService
  let device: Record<string, any>
  const batchId = new Types.ObjectId()
  const sim = { stored: {}, payload: {}, metadata: {} }
  const env = { ...process.env }

  beforeEach(() => {
    process.env.DEVICE_DISPATCH_PACING_ENABLED = 'false'
    sms = new BulkFakeModel()
    devices = new BulkFakeModel()
    device = devices.seed({
      user: new Types.ObjectId(),
      fcmToken: 'token',
      smsSendDelaySeconds: 5,
    })
    queue = {
      planSendSmsJob: jest.fn((count: number, delayMs?: number) => ({
        waves: [{ start: 0, end: count, delayMs: delayMs ?? 0 }],
        sendDelaySeconds: 5,
        projectedCompletionMs: 0,
      })),
      addSendSmsJob: jest.fn().mockResolvedValue([{ id: 'wave' }]),
      removeJobs: jest.fn().mockResolvedValue([]),
      dispatchWaveSize: jest.fn().mockReturnValue(50),
    }
    batchStatus = { refresh: jest.fn().mockResolvedValue(undefined) }
    gateway = new GatewayService(
      devices as any,
      none,
      sms as any,
      none,
      none,
      none,
      none,
      none,
      queue as any,
      none,
      none,
      batchStatus as any,
      none,
    )
  })

  afterEach(() => {
    process.env = { ...env }
  })

  const message = (n: number) => ({
    smsId: new Types.ObjectId(),
    recipient: `+1555010000${n}`,
    contactNumber: `+1555010000${n}`,
    message: `Hi ${n}`,
  })

  it('stores the messages with their own ids and queues them for the job', async () => {
    const messages = [message(1), message(2)]

    const queued = await gateway.queueBulkJobMessages({
      device,
      smsBatchId: batchId,
      bulkJobId: 'job-1',
      sim,
      messages,
    })

    expect(queued).toBe(2)
    expect(sms.rows.map((row) => String(row._id))).toEqual(
      messages.map((m) => String(m.smsId)),
    )
    expect(sms.rows[0]).toEqual(
      expect.objectContaining({
        smsBatch: batchId,
        recipient: '+15550100001',
        contactNumber: '+15550100001',
        message: 'Hi 1',
        status: 'pending',
        type: 'SENT',
      }),
    )
    const args = queue.addSendSmsJob.mock.calls[0]
    expect(args[1]).toHaveLength(2)
    expect(JSON.parse(args[1][0].data.smsData)).toEqual(
      expect.objectContaining({
        smsId: String(messages[0].smsId),
        recipients: ['+15550100001'],
      }),
    )
    expect(args[7]).toEqual({ bulkJobId: 'job-1' })
  })

  it('skips messages an earlier run already stored', async () => {
    const done = message(1)
    sms.seed({ _id: done.smsId, status: 'dispatched' })

    const queued = await gateway.queueBulkJobMessages({
      device,
      smsBatchId: batchId,
      bulkJobId: 'job-1',
      sim,
      messages: [done, message(2)],
    })

    expect(queued).toBe(1)
    expect(queue.addSendSmsJob.mock.calls[0][1]).toHaveLength(1)
    expect(sms.rows[0].status).toBe('dispatched')
  })

  it('waits until scheduledAt', async () => {
    const scheduledAt = new Date(Date.now() + 3_600_000)
    await gateway.queueBulkJobMessages({
      device,
      smsBatchId: batchId,
      bulkJobId: 'job-1',
      sim,
      scheduledAt,
      messages: [message(1)],
    })
    const delayMs = queue.addSendSmsJob.mock.calls[0][3]
    expect(delayMs).toBeGreaterThan(3_500_000)
  })

  it('starts a scheduled chunk after the chunks queued before it', async () => {
    const scheduledAt = new Date(Date.now() + 3_600_000)
    await gateway.queueBulkJobMessages({
      device,
      smsBatchId: batchId,
      bulkJobId: 'job-1',
      sim,
      scheduledAt,
      scheduledOffsetMs: 2_500_000,
      messages: [message(1)],
    })
    expect(queue.planSendSmsJob.mock.calls[0][1]).toBeGreaterThan(
      3_600_000 + 2_400_000,
    )
  })

  it('keeps the offset for a chunk that comes after scheduledAt passed', async () => {
    await gateway.queueBulkJobMessages({
      device,
      smsBatchId: batchId,
      bulkJobId: 'job-1',
      sim,
      scheduledAt: new Date(Date.now() - 60_000),
      scheduledOffsetMs: 300_000,
      messages: [message(1)],
    })
    const delayMs = queue.planSendSmsJob.mock.calls[0][1]
    expect(delayMs).toBeGreaterThan(230_000)
    expect(delayMs).toBeLessThanOrEqual(240_000)
  })

  it('sends a chunk now once its start after the earlier chunks is past', async () => {
    await gateway.queueBulkJobMessages({
      device,
      smsBatchId: batchId,
      bulkJobId: 'job-1',
      sim,
      scheduledAt: new Date(Date.now() - 600_000),
      scheduledOffsetMs: 300_000,
      messages: [message(1)],
    })
    // Not scheduled: paced by the device backlog instead
    expect(queue.planSendSmsJob.mock.calls[0][1]).toBeUndefined()
  })

  const queueChunk = (messages: any[]) =>
    gateway.queueBulkJobMessages({
      device,
      smsBatchId: batchId,
      bulkJobId: 'job-1',
      sim,
      messages,
    })
  const queuedIds = (call: number) =>
    queue.addSendSmsJob.mock.calls[call][1].map(
      (m: any) => JSON.parse(m.data.smsData).smsId,
    )

  it('queues rows an earlier run stored but never queued', async () => {
    const [stored, taken, parked, fresh] = [1, 2, 3, 4].map(message)
    // The earlier run stopped between the insert and the queue step
    sms.seed({ _id: stored.smsId, status: 'pending' })
    sms.seed({ _id: taken.smsId, status: 'pending', [WAVE_RUN]: 'w' })
    sms.seed({ _id: parked.smsId, status: 'pending', [PARKED]: true })

    expect(await queueChunk([stored, taken, parked, fresh])).toBe(2)
    expect(queuedIds(0)).toEqual([String(stored.smsId), String(fresh.smsId)])
    expect(sms.rows).toHaveLength(4)
  })

  it('leaves the rows pending when the queue refuses them, and the retry queues them', async () => {
    queue.addSendSmsJob.mockRejectedValueOnce(new Error('redis down'))
    const messages = [message(1)]

    await expect(queueChunk(messages)).rejects.toThrow('redis down')
    expect(sms.rows[0].status).toBe('pending')

    expect(await queueChunk(messages)).toBe(1)
    expect(queuedIds(1)).toEqual([String(messages[0].smsId)])
  })

  it('stores a message with a cancel reason as cancelled and never queues it', async () => {
    const [tooLong, fine] = [message(1), message(2)]

    const queued = await gateway.queueBulkJobMessages({
      device,
      smsBatchId: batchId,
      bulkJobId: 'job-1',
      sim,
      messages: [
        {
          ...tooLong,
          message: '',
          cancelReason: 'Message is longer than 9000 bytes',
        },
        fine,
      ],
    } as any)

    expect(queued).toBe(1)
    const stored = sms.rows.find(
      (row) => String(row._id) === String(tooLong.smsId),
    )
    // Cancelled messages are left out of the plan usage
    expect(stored).toEqual(
      expect.objectContaining({
        status: 'cancelled',
        errorMessage: 'Message is longer than 9000 bytes',
        cancelledAt: expect.any(Date),
      }),
    )
    expect(queuedIds(0)).toEqual([String(fine.smsId)])
  })

  it('records only the stored messages in conversations', async () => {
    const conversations = { recordMessages: jest.fn() }
    gateway = new GatewayService(
      devices as any,
      none,
      sms as any,
      none,
      none,
      none,
      none,
      none,
      queue as any,
      none,
      none,
      batchStatus as any,
      none,
      conversations as any,
    )
    const [stored, fresh] = [message(1), message(2)]
    sms.seed({ _id: stored.smsId, smsBatch: batchId, status: 'delivered' })

    await gateway.queueBulkJobMessages({
      device,
      smsBatchId: batchId,
      bulkJobId: String(new Types.ObjectId()),
      sim,
      messages: [stored, fresh],
    } as any)

    const recorded = conversations.recordMessages.mock.calls[0][0]
    expect(recorded.map((row) => String(row._id))).toEqual([
      String(fresh.smsId),
    ])
    // The time stored on the row, so the thread order matches
    expect(recorded[0].createdAt).toEqual(
      sms.rows.find((row) => String(row._id) === String(fresh.smsId))
        ?.createdAt,
    )
  })

  it('records a stored row a stopped run did not queue', async () => {
    const conversations = { recordMessages: jest.fn() }
    gateway = new GatewayService(
      devices as any,
      none,
      sms as any,
      none,
      none,
      none,
      none,
      none,
      queue as any,
      none,
      none,
      batchStatus as any,
      none,
      conversations as any,
    )
    const msg = message(1)
    const storedAt = new Date(Date.now() - 60_000)
    sms.seed({
      _id: msg.smsId,
      smsBatch: batchId,
      status: 'pending',
      contactNumber: msg.contactNumber,
      createdAt: storedAt,
    })

    await gateway.queueBulkJobMessages({
      device,
      smsBatchId: batchId,
      bulkJobId: String(new Types.ObjectId()),
      sim,
      messages: [msg],
    } as any)

    const [recorded] = conversations.recordMessages.mock.calls[0][0]
    expect(String(recorded._id)).toBe(String(msg.smsId))
    expect(recorded.createdAt).toEqual(storedAt)
  })

  describe('a phone claim', () => {
    let jobs: BulkFakeModel
    const overdue = new Date(Date.now() - 3600_000)
    const claimable = (fields: Record<string, unknown> = {}) =>
      sms.seed({
        device: device._id,
        type: 'SENT',
        status: 'pending',
        requestedAt: overdue,
        dispatchDueAt: overdue,
        'metadata.appVersionCode': 99,
        smsBatch: new Types.ObjectId(),
        ...fields,
      })
    const claim = async () =>
      (
        await (gateway as any).takeClaimableMessages(
          String(device._id),
          new Date(),
          10,
        )
      ).map((entry) => entry.smsId)

    beforeEach(() => {
      jobs = new BulkFakeModel()
      gateway = new GatewayService(
        devices as any,
        none,
        sms as any,
        none,
        none,
        none,
        none,
        none,
        queue as any,
        none,
        none,
        batchStatus as any,
        none,
        undefined,
        undefined,
        jobs as any,
      )
    })

    it('never hands a phone the unsent rows of a paused job', async () => {
      const job = jobs.seed({ status: 'paused', smsBatch: batchId })
      // A wave of the paused job whose park write failed
      const held = claimable({
        smsBatch: batchId,
        metadata: { bulkJob: job._id },
      })
      const other = claimable()

      expect(await claim()).toEqual([String(other._id)])
      // Given back as it was
      const row = sms.rows.find((entry) => entry._id === held._id)
      expect(row).toEqual(expect.objectContaining({ status: 'pending' }))
      expect(row?.dispatchAttempts).toBeUndefined()
      expect(row?.['metadata.recoveredAt']).toBeUndefined()
    })

    it('reads no bulk job for a row without one', async () => {
      const findById = jest.spyOn(jobs, 'findById')
      const row = claimable()

      expect(await claim()).toEqual([String(row._id)])
      expect(findById).not.toHaveBeenCalled()
    })

    it('holds a bulk row unchanged when its job cannot be read', async () => {
      jest.spyOn(jobs, 'findById').mockImplementation(() => {
        throw new Error('down')
      })
      const row = claimable({ metadata: { bulkJob: new Types.ObjectId() } })
      const other = claimable()

      expect(await claim()).toEqual([String(other._id)])
      const stored = sms.rows.find((entry) => entry._id === row._id)
      expect(stored?.status).toBe('pending')
      expect(stored?.dispatchAttempts).toBeUndefined()
    })

    it('holds the unsent rows of an ended job for the sweep', async () => {
      const job = jobs.seed({ status: 'cancelled', smsBatch: batchId })
      claimable({ smsBatch: batchId, metadata: { bulkJob: job._id } })

      expect(await claim()).toEqual([])
      expect(sms.rows[0].status).toBe('pending')
    })

    it('holds a row a failed give-back left dispatched', async () => {
      const job = jobs.seed({ status: 'paused', smsBatch: batchId })
      claimable({
        smsBatch: batchId,
        status: 'dispatched',
        dispatchedAt: overdue,
        metadata: { bulkJob: job._id },
      })

      expect(await claim()).toEqual([])
      expect(sms.rows[0].status).toBe('dispatched')
      expect(sms.rows[0].dispatchedAt).toEqual(overdue)
    })

    it('hands out a bulk row of a running job', async () => {
      const job = jobs.seed({ status: 'running', smsBatch: batchId })
      const row = claimable({
        smsBatch: batchId,
        metadata: { bulkJob: job._id },
      })

      expect(await claim()).toEqual([String(row._id)])
    })
  })
})
