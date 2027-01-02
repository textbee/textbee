import { Types } from 'mongoose'
import { bulkJobModels } from '../../../test/bulk-job-fakes'
import { BulkJobsProcessor, CHUNK_SIZE } from './bulk-jobs.processor'
import { PARKED, PARKED_DUE_MS, UNPARK_RUN } from './bulk-sms-state'
import { ROWS_GONE } from './bulk-jobs.service'

describe('BulkJobsProcessor', () => {
  let models: ReturnType<typeof bulkJobModels>
  let gateway: {
    queueBulkJobMessages: jest.Mock
    requeueBulkJobMessages: jest.Mock
  }
  let bulkJobs: {
    enqueueChunk: jest.Mock
    enqueueUnpark: jest.Mock
    fail: jest.Mock
    endUnsent: jest.Mock
    keepRowsUntil: jest.Mock
  }
  let batchStatus: { refresh: jest.Mock }
  let processor: BulkJobsProcessor
  let job: Record<string, any>
  const batchId = new Types.ObjectId()
  const owner = new Types.ObjectId()
  const call = new Types.ObjectId()

  beforeEach(() => {
    models = bulkJobModels()
    gateway = {
      queueBulkJobMessages: jest.fn(async ({ messages }) => messages.length),
      requeueBulkJobMessages: jest.fn().mockResolvedValue(undefined),
    }
    bulkJobs = {
      enqueueChunk: jest.fn().mockResolvedValue(undefined),
      enqueueUnpark: jest.fn().mockResolvedValue(undefined),
      fail: jest.fn().mockResolvedValue(undefined),
      endUnsent: jest.fn().mockResolvedValue(false),
      keepRowsUntil: jest.fn().mockResolvedValue(undefined),
    }
    batchStatus = { refresh: jest.fn().mockResolvedValue(undefined) }
    processor = new BulkJobsProcessor(
      models.jobs as any,
      models.rows as any,
      models.devices as any,
      models.sms as any,
      gateway as any,
      bulkJobs as any,
      batchStatus as any,
    )
    const device = models.devices.seed({ enabled: true, user: owner })
    job = models.jobs.seed({
      status: 'queued',
      user: owner,
      device: device._id,
      rowCalls: [call],
      validRows: 0,
      smsBatch: batchId,
      messageTemplate: 'Hi {{ name }}',
      queuedRows: 0,
    })
  })

  const seedRows = (count: number, rowCall = call) => {
    if (rowCall === call) models.jobs.rows[0].validRows += count
    for (let i = 0; i < count; i++) {
      models.rows.seed({
        job: job._id,
        call: rowCall,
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
      0,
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

  it('stores a row whose message is too long as cancelled, and goes on', async () => {
    seedRows(2)
    models.rows.rows[0].vars = { name: 'x'.repeat(20_000) }

    await processor.processChunk(String(job._id))

    const [call] = gateway.queueBulkJobMessages.mock.calls[0]
    expect(call.messages).toEqual([
      expect.objectContaining({
        message: '',
        cancelReason: 'Message is longer than 9000 bytes',
      }),
      expect.objectContaining({ message: 'Hi n1' }),
    ])
    expect(call.messages[1].cancelReason).toBeUndefined()
    // Both rows count, so the job's totals add up
    expect(models.jobs.rows[0].queuedRows).toBe(2)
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

  it('drops a chunk of an older chain or cursor, so only one chain runs', async () => {
    seedRows(3)
    // A resume started chain 1 while a chunk of chain 0 waited
    models.jobs.rows[0].chain = 1

    expect(await processor.processChunk(String(job._id), 0, 'first')).toEqual({
      queued: 0,
      done: true,
    })
    expect(await processor.processChunk(String(job._id), 1, 'first')).toEqual({
      queued: 3,
      done: false,
    })
    // The same chunk again finds the cursor moved on
    expect(await processor.processChunk(String(job._id), 1, 'first')).toEqual({
      queued: 0,
      done: true,
    })
    expect(gateway.queueBulkJobMessages).toHaveBeenCalledTimes(1)
    expect(bulkJobs.enqueueChunk).toHaveBeenCalledWith(
      String(job._id),
      1,
      String(models.rows.rows[2]._id),
    )
  })

  it('hands the chain on when a resume came during the chunk', async () => {
    seedRows(3)
    // Resume raises the chain while this chunk queues its messages. It read
    // the old cursor, so its own chunk is dropped.
    gateway.queueBulkJobMessages.mockImplementationOnce(
      async ({ messages }) => {
        models.jobs.rows[0].chain = 1
        return messages.length
      },
    )

    await processor.processChunk(String(job._id), 0, 'first')
    expect(await processor.processChunk(String(job._id), 1, 'first')).toEqual({
      queued: 0,
      done: true,
    })

    expect(bulkJobs.enqueueChunk).toHaveBeenCalledTimes(1)
    expect(bulkJobs.enqueueChunk).toHaveBeenCalledWith(
      String(job._id),
      1,
      String(models.rows.rows[2]._id),
    )
  })

  it('stops the chunk chain while paused, with no new queue jobs', async () => {
    seedRows(2)
    models.jobs.rows[0].status = 'paused'

    expect(await processor.processChunk(String(job._id))).toEqual({
      queued: 0,
      done: true,
    })
    expect(gateway.queueBulkJobMessages).not.toHaveBeenCalled()
    expect(bulkJobs.enqueueChunk).not.toHaveBeenCalled()
    expect(models.jobs.rows[0].materializedAt).toBeUndefined()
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

  it('never sends rows of a call that start did not count', async () => {
    seedRows(2)
    // A rows call that lost the race with start: stored, never counted
    seedRows(3, new Types.ObjectId())

    await processor.processChunk(String(job._id))

    const [input] = gateway.queueBulkJobMessages.mock.calls[0]
    expect(input.messages).toHaveLength(2)
  })

  it('sends at most the rows start counted', async () => {
    seedRows(4)
    models.jobs.rows[0].validRows = 3

    await processor.processChunk(String(job._id))
    const done = await processor.processChunk(String(job._id))

    expect(gateway.queueBulkJobMessages.mock.calls[0][0].messages).toHaveLength(
      3,
    )
    expect(done).toEqual({ queued: 0, done: true })
    expect(models.jobs.rows[0].materializedAt).toBeInstanceOf(Date)
  })

  it('fails the job when its device moved to another account', async () => {
    seedRows(2)
    models.devices.rows[0].user = new Types.ObjectId()

    await processor.processChunk(String(job._id))

    expect(bulkJobs.fail).toHaveBeenCalledWith(
      job._id,
      'The device is no longer on this account',
    )
    expect(gateway.queueBulkJobMessages).not.toHaveBeenCalled()
  })

  describe('after a resume', () => {
    const parked = (count: number) =>
      Array.from({ length: count }, (_, i) =>
        models.sms.seed({
          smsBatch: batchId,
          status: 'pending',
          recipient: `+1555000000${i}`,
          message: `m${i}`,
          [PARKED]: true,
          dispatchDueAt: new Date(Date.now() + PARKED_DUE_MS),
        }),
      )

    beforeEach(() => {
      models.jobs.rows[0].status = 'running'
      models.jobs.rows[0].hasParked = true
    })

    it('queues the parked messages again and chains the next chunk', async () => {
      parked(2)
      models.sms.seed({ smsBatch: batchId, status: 'pending' })

      expect(await processor.unparkChunk(String(job._id))).toEqual({
        queued: 2,
        done: false,
      })

      const [input] = gateway.requeueBulkJobMessages.mock.calls[0]
      expect(input.messages.map((m) => m.message)).toEqual(['m0', 'm1'])
      expect(models.sms.rows[0][PARKED]).toBeUndefined()
      expect(models.sms.rows[0][UNPARK_RUN]).toBeUndefined()
      expect(models.sms.rows[0].dispatchDueAt.getTime()).toBeLessThanOrEqual(
        Date.now(),
      )
      expect(bulkJobs.enqueueUnpark).toHaveBeenCalledWith(
        String(job._id),
        String(models.sms.rows[1]._id),
      )
      expect(await processor.unparkChunk(String(job._id))).toEqual({
        queued: 0,
        done: true,
      })
    })

    it('keeps the messages parked and free when the queue refuses them', async () => {
      parked(1)
      // The queue step set a near due time before it failed
      gateway.requeueBulkJobMessages.mockImplementationOnce(async () => {
        models.sms.rows[0].dispatchDueAt = new Date()
        throw new Error('redis down')
      })

      await expect(processor.unparkChunk(String(job._id))).rejects.toThrow(
        'redis down',
      )
      expect(models.sms.rows[0][PARKED]).toBe(true)
      expect(models.sms.rows[0][UNPARK_RUN]).toBeUndefined()
      expect(models.sms.rows[0].dispatchDueAt.getTime()).toBeGreaterThan(
        Date.now() + PARKED_DUE_MS / 2,
      )

      // The retry queues them
      await processor.unparkChunk(String(job._id))
      expect(gateway.requeueBulkJobMessages).toHaveBeenCalledTimes(2)
      expect(models.sms.rows[0][PARKED]).toBeUndefined()
    })

    it('redoes a run that stopped between taking the rows and queueing them', async () => {
      parked(2)
      // The process dies inside the queue step: nothing after it runs
      let atCrash: any[] = []
      gateway.requeueBulkJobMessages.mockImplementationOnce(async () => {
        atCrash = models.sms.rows.map((row) => ({ ...row }))
        throw new Error('process died')
      })
      await processor.unparkChunk(String(job._id)).catch(() => {})
      models.sms.rows = atCrash

      // Still parked and held by the dead run, so nothing is lost or billed
      // without a send
      expect(models.sms.rows.every((row) => row[PARKED] === true)).toBe(true)
      expect(models.sms.rows.every((row) => row[UNPARK_RUN])).toBe(true)
      expect(models.jobs.rows[0].hasParked).toBe(true)

      // A fresh run leaves rows a live run holds alone
      expect(await processor.unparkChunk(String(job._id))).toEqual({
        queued: 0,
        done: true,
      })
      expect(models.jobs.rows[0].hasParked).toBe(true)

      // Once the dead run is stale, the next run takes the rows again
      const stale = Types.ObjectId.createFromTime(
        Math.floor((Date.now() - 11 * 60_000) / 1000),
      )
      for (const row of models.sms.rows) row[UNPARK_RUN] = stale
      expect(await processor.unparkChunk(String(job._id))).toEqual({
        queued: 2,
        done: false,
      })
      expect(gateway.requeueBulkJobMessages).toHaveBeenCalledTimes(2)
      expect(models.sms.rows.some((row) => row[PARKED])).toBe(false)
    })

    it('clears the job flag once no parked messages are left', async () => {
      models.jobs.rows[0].hasParked = true

      expect(await processor.unparkChunk(String(job._id))).toEqual({
        queued: 0,
        done: true,
      })
      expect(models.jobs.rows[0].hasParked).toBeUndefined()
    })

    it('keeps the cleanup flag of a job cancelled during the run', async () => {
      const running = { ...models.jobs.rows[0] }
      jest
        .spyOn(models.jobs, 'findById')
        .mockReturnValueOnce({ lean: async () => running } as any)
      models.jobs.rows[0].status = 'cancelled'

      await processor.unparkChunk(String(job._id))

      expect(models.jobs.rows[0].hasParked).toBe(true)
    })

    it('leaves the messages parked while the job is paused again', async () => {
      parked(1)
      models.jobs.rows[0].status = 'paused'

      expect(await processor.unparkChunk(String(job._id))).toEqual({
        queued: 0,
        done: true,
      })
      expect(models.sms.rows[0][PARKED]).toBe(true)
    })
  })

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
      { chain: undefined, after: undefined },
    )
  })

  it('fails only the chunk it names on the last attempt', async () => {
    gateway.queueBulkJobMessages.mockRejectedValue(new Error('queue down'))
    seedRows(1)

    await expect(
      processor.handleChunk({
        data: { jobId: String(job._id), chain: 0, after: 'first' },
        opts: { attempts: 3 },
        attemptsMade: 2,
      } as any),
    ).rejects.toThrow('queue down')

    expect(bulkJobs.fail).toHaveBeenCalledWith(
      String(job._id),
      'Failed to queue messages: queue down',
      { chain: 0, after: 'first' },
    )
  })

  it('ends the messages it stored when the job was cancelled during the insert', async () => {
    seedRows(2)
    gateway.queueBulkJobMessages.mockImplementationOnce(
      async ({ messages }) => {
        models.jobs.rows[0].status = 'cancelled'
        return messages.length
      },
    )
    bulkJobs.endUnsent.mockImplementation(
      async (read: any) => read?.status === 'cancelled',
    )

    expect(await processor.processChunk(String(job._id))).toEqual({
      queued: 0,
      done: true,
    })
    expect(bulkJobs.endUnsent).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'cancelled', smsBatch: batchId }),
    )
    expect(bulkJobs.enqueueChunk).not.toHaveBeenCalled()
    // Counted as queued, so the ended rows are not counted a second time
    expect(models.jobs.rows[0].queuedRows).toBe(2)
    expect(models.jobs.rows[0].cursor).toEqual(models.rows.rows[1]._id)
  })

  it('ends what it stored when the insert fails after a cancel', async () => {
    seedRows(2)
    gateway.queueBulkJobMessages.mockImplementationOnce(async () => {
      models.jobs.rows[0].status = 'cancelled'
      throw new Error('queue down')
    })

    await expect(processor.processChunk(String(job._id))).rejects.toThrow(
      'queue down',
    )
    expect(bulkJobs.endUnsent).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'cancelled' }),
    )
  })

  it('counts only the rows it stored when the insert fails after a cancel', async () => {
    seedRows(2)
    bulkJobs.endUnsent.mockResolvedValue(true)
    gateway.queueBulkJobMessages.mockImplementationOnce(
      async ({ messages }) => {
        models.sms.seed({ _id: messages[0].smsId, status: 'cancelled' })
        throw new Error('queue down')
      },
    )

    await expect(processor.processChunk(String(job._id))).rejects.toThrow(
      'queue down',
    )
    expect(models.jobs.rows[0].queuedRows).toBe(1)
  })

  it('sets the 7 day row expiry once every row is a message', async () => {
    seedRows(1)
    await processor.processChunk(String(job._id))
    expect(bulkJobs.keepRowsUntil).not.toHaveBeenCalled()

    await processor.processChunk(String(job._id))
    expect(bulkJobs.keepRowsUntil).toHaveBeenCalledWith(
      job._id,
      models.jobs.rows[0].materializedAt,
    )
  })

  it('marks the job running when the row expiry write fails', async () => {
    seedRows(1)
    bulkJobs.keepRowsUntil.mockRejectedValue(new Error('down'))
    await processor.processChunk(String(job._id))

    expect(await processor.processChunk(String(job._id))).toEqual({
      queued: 0,
      done: true,
    })
    expect(models.jobs.rows[0].status).toBe('running')
  })

  it('removes a draft expiry the start could not remove', async () => {
    seedRows(1)
    models.rows.rows[0].expireAt = new Date(Date.now() + 3600_000)

    await processor.processChunk(String(job._id))

    expect(models.rows.rows[0].expireAt).toBeUndefined()
  })

  it('fails the job, and never completes it, when its rows are gone', async () => {
    models.jobs.rows[0].validRows = 3

    expect(await processor.processChunk(String(job._id))).toEqual({
      queued: 0,
      done: true,
    })
    expect(bulkJobs.fail).toHaveBeenCalledWith(job._id, ROWS_GONE)
    expect(models.jobs.rows[0].materializedAt).toBeUndefined()
  })

  it('never fails the job when an unpark fails', async () => {
    models.jobs.rows[0].status = 'running'
    jest.spyOn(processor, 'unparkChunk').mockRejectedValue(new Error('down'))

    await expect(
      processor.handleUnpark({
        data: { jobId: String(job._id) },
        opts: { attempts: 3 },
        attemptsMade: 2,
      } as any),
    ).rejects.toThrow('down')
    expect(bulkJobs.fail).not.toHaveBeenCalled()
  })

  it('starts a scheduled chunk after the rows queued before it', async () => {
    seedRows(2)
    models.devices.rows[0].smsSendDelaySeconds = 4
    models.jobs.rows[0].queuedRows = 500
    models.jobs.rows[0].validRows = 502

    await processor.processChunk(String(job._id))

    expect(
      gateway.queueBulkJobMessages.mock.calls[0][0].scheduledOffsetMs,
    ).toBe(2_000_000)
  })
})
