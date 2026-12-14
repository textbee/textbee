import { Types } from 'mongoose'
import { BulkFakeModel } from '../../../test/bulk-job-fakes'
import { GatewayService } from '../gateway.service'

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

  it('fails the chunk when the queue refuses it', async () => {
    queue.addSendSmsJob.mockRejectedValue(new Error('redis down'))
    jest.spyOn(sms, 'updateMany')

    await expect(
      gateway.queueBulkJobMessages({
        device,
        smsBatchId: batchId,
        bulkJobId: 'job-1',
        sim,
        messages: [message(1)],
      }),
    ).rejects.toThrow('redis down')
    // The failure write is a pipeline on the pending rows of this chunk
    expect(sms.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'pending' }),
      expect.any(Array),
      { updatePipeline: true },
    )
    expect(batchStatus.refresh).toHaveBeenCalledWith([batchId])
  })
})
