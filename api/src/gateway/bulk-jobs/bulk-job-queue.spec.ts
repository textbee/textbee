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

  it('never hands a phone the unsent rows of a paused job', async () => {
    const jobs = new BulkFakeModel()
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
      jobs as any,
    )
    jobs.seed({ device: device._id, status: 'paused', smsBatch: batchId })
    const overdue = new Date(Date.now() - 3600_000)
    const row = {
      device: device._id,
      type: 'SENT',
      requestedAt: overdue,
      dispatchDueAt: overdue,
      'metadata.appVersionCode': 99,
    }
    // A wave of the paused job whose park write failed
    sms.seed({ ...row, smsBatch: batchId, status: 'pending' })
    const other = sms.seed({
      ...row,
      smsBatch: new Types.ObjectId(),
      status: 'pending',
    })

    const claimed = await (gateway as any).takeClaimableMessages(
      String(device._id),
      new Date(),
      10,
    )

    expect(claimed.map((entry) => String(entry.smsId))).toEqual([
      String(other._id),
    ])
  })
})
