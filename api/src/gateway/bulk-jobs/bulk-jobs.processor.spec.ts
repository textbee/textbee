import { Types } from 'mongoose'
import { bulkJobModels } from '../../../test/bulk-job-fakes'
import { BulkJobsProcessor, CHUNK_SIZE } from './bulk-jobs.processor'

describe('BulkJobsProcessor', () => {
  let models: ReturnType<typeof bulkJobModels>
  let gateway: { queueBulkJobMessages: jest.Mock }
  let bulkJobs: { enqueueChunk: jest.Mock; fail: jest.Mock }
  let batchStatus: { refresh: jest.Mock }
  let processor: BulkJobsProcessor
  let job: Record<string, any>
  const batchId = new Types.ObjectId()

  beforeEach(() => {
    models = bulkJobModels()
    gateway = {
      queueBulkJobMessages: jest.fn(async ({ messages }) => messages.length),
    }
    bulkJobs = {
      enqueueChunk: jest.fn().mockResolvedValue(undefined),
      fail: jest.fn().mockResolvedValue(undefined),
    }
    batchStatus = { refresh: jest.fn().mockResolvedValue(undefined) }
    processor = new BulkJobsProcessor(
      models.jobs as any,
      models.rows as any,
      models.devices as any,
      gateway as any,
      bulkJobs as any,
      batchStatus as any,
    )
    const device = models.devices.seed({
      enabled: true,
      user: new Types.ObjectId(),
    })
    job = models.jobs.seed({
      status: 'queued',
      device: device._id,
      smsBatch: batchId,
      messageTemplate: 'Hi {{ name }}',
      queuedRows: 0,
    })
  })

  const seedRows = (count: number) => {
    for (let i = 0; i < count; i++) {
      models.rows.seed({
        job: job._id,
        phone: `+1555${String(i).padStart(7, '0')}`,
        vars: { name: `n${i}` },
      })
    }
  }

  it('turns rows into messages one chunk at a time, then marks the job built', async () => {
    seedRows(CHUNK_SIZE + 20)

    const first = await processor.processChunk(String(job._id))
    expect(first).toEqual({ queued: CHUNK_SIZE, done: false })
    const [call] = gateway.queueBulkJobMessages.mock.calls[0]
    expect(call.messages).toHaveLength(CHUNK_SIZE)
    expect(call.messages[0]).toEqual(
      expect.objectContaining({
        recipient: '+15550000000',
        message: 'Hi n0',
        smsId: expect.any(Types.ObjectId),
      }),
    )
    expect(call.bulkJobId).toBe(String(job._id))
    expect(models.jobs.rows[0]).toEqual(
      expect.objectContaining({ status: 'running', queuedRows: CHUNK_SIZE }),
    )
    const lastOfChunk = models.rows.rows[CHUNK_SIZE - 1]._id
    expect(bulkJobs.enqueueChunk).toHaveBeenLastCalledWith(
      String(job._id),
      String(lastOfChunk),
    )

    const second = await processor.processChunk(String(job._id))
    expect(second).toEqual({ queued: 20, done: false })
    expect(models.jobs.rows[0].queuedRows).toBe(CHUNK_SIZE + 20)

    const third = await processor.processChunk(String(job._id))
    expect(third).toEqual({ queued: 0, done: true })
    expect(models.jobs.rows[0].materializedAt).toBeInstanceOf(Date)
    expect(batchStatus.refresh).toHaveBeenCalledWith([batchId])
  })

  it('reuses the message ids when a chunk runs again', async () => {
    seedRows(3)
    gateway.queueBulkJobMessages.mockRejectedValueOnce(new Error('queue down'))

    await expect(processor.processChunk(String(job._id))).rejects.toThrow(
      'queue down',
    )
    const firstIds = gateway.queueBulkJobMessages.mock.calls[0][0].messages.map(
      (m) => String(m.smsId),
    )

    await processor.processChunk(String(job._id))
    const retryIds = gateway.queueBulkJobMessages.mock.calls[1][0].messages.map(
      (m) => String(m.smsId),
    )

    expect(retryIds).toEqual(firstIds)
  })

  it('keeps building while paused and sets the status a resume returns to', async () => {
    seedRows(2)
    models.jobs.rows[0].status = 'paused'
    models.jobs.rows[0].statusBeforePause = 'queued'

    await processor.processChunk(String(job._id))

    expect(models.jobs.rows[0]).toEqual(
      expect.objectContaining({
        status: 'paused',
        statusBeforePause: 'running',
      }),
    )
  })

  it.each([['cancelled'], ['failed'], ['completed'], ['draft']])(
    'does nothing for a %s job',
    async (status) => {
      seedRows(2)
      models.jobs.rows[0].status = status

      expect(await processor.processChunk(String(job._id))).toEqual({
        queued: 0,
        done: true,
      })
      expect(gateway.queueBulkJobMessages).not.toHaveBeenCalled()
    },
  )

  it('fails the job when the device was turned off', async () => {
    seedRows(2)
    models.devices.rows[0].enabled = false

    await processor.processChunk(String(job._id))

    expect(bulkJobs.fail).toHaveBeenCalledWith(
      job._id,
      'Device does not exist or is not enabled',
    )
    expect(gateway.queueBulkJobMessages).not.toHaveBeenCalled()
  })

  it('fails the job after its last queue attempt', async () => {
    seedRows(1)
    gateway.queueBulkJobMessages.mockRejectedValue(new Error('queue down'))
    const queueJob = (attemptsMade: number) =>
      ({
        data: { jobId: String(job._id) },
        opts: { attempts: 3 },
        attemptsMade,
      }) as any

    await expect(processor.handleChunk(queueJob(0))).rejects.toThrow(
      'queue down',
    )
    expect(bulkJobs.fail).not.toHaveBeenCalled()

    await expect(processor.handleChunk(queueJob(2))).rejects.toThrow(
      'queue down',
    )
    expect(bulkJobs.fail).toHaveBeenCalledWith(
      String(job._id),
      'Failed to queue messages: queue down',
    )
  })
})
