import { Types } from 'mongoose'
import { BulkFakeModel } from '../../../test/bulk-job-fakes'
import {
  BulkWaveControl,
  MAX_WAVE_RETRY_MS,
  WAVE_RETRY_MS,
  decideWave,
} from './bulk-wave-control'
import { PARKED, UNPARK_RUN, WAVE_RUN } from './bulk-sms-state'

const wave = (
  smsIds: Types.ObjectId[],
  extra: Record<string, unknown> = {},
) => ({
  deviceId: 'd1',
  smsBatchId: 'b1',
  bulkJobId: String(new Types.ObjectId()),
  fcmMessages: smsIds.map((id) => ({
    data: { smsData: JSON.stringify({ smsId: id }) },
  })),
  ...extra,
})

describe('decideWave', () => {
  it.each([
    [null, 'send'],
    [{ status: 'running' }, 'send'],
    [{ status: 'queued' }, 'send'],
    [{ status: 'paused' }, 'park'],
    [{ status: 'cancelled' }, 'cancel'],
    [{ status: 'failed' }, 'cancel'],
  ] as const)('%j: %s', (job, decision) => {
    expect(decideWave(job)).toBe(decision)
  })
})

describe('BulkWaveControl', () => {
  let jobs: BulkFakeModel
  let sms: BulkFakeModel
  let queue: { add: jest.Mock }
  let smsQueue: { add: jest.Mock }
  let batchStatus: { refresh: jest.Mock }
  let control: BulkWaveControl

  beforeEach(() => {
    jobs = new BulkFakeModel()
    sms = new BulkFakeModel()
    queue = { add: jest.fn().mockResolvedValue({}) }
    smsQueue = { add: jest.fn().mockResolvedValue({}) }
    batchStatus = { refresh: jest.fn().mockResolvedValue(undefined) }
    control = new BulkWaveControl(
      jobs as any,
      sms as any,
      queue as any,
      batchStatus as any,
      smsQueue as any,
    )
  })

  it('parks a paused wave in the database and adds no queue job', async () => {
    const job = jobs.seed({ status: 'paused' })
    const row = sms.seed({ status: 'pending' })
    const pushed = sms.seed({ status: 'dispatched' })

    const now = Date.now()
    expect(
      await control.apply(
        wave([row._id, pushed._id], { bulkJobId: String(job._id) }),
        now,
      ),
    ).toBe('park')

    expect(queue.add).not.toHaveBeenCalled()
    expect(sms.rows[0][PARKED]).toBe(true)
    // The sweep finds the job by this flag, without reading its messages
    expect(jobs.rows[0].hasParked).toBe(true)
    // Far ahead, so the status sweep leaves it alone
    expect(sms.rows[0].dispatchDueAt.getTime()).toBeGreaterThan(
      now + 300 * 24 * 3600 * 1000,
    )
    expect(sms.rows[0].status).toBe('pending')
    expect(sms.rows[1][PARKED]).toBeUndefined()
  })

  it('asks for the parked rows to be queued again after a resume during the park', async () => {
    const job = jobs.seed({ status: 'paused' })
    const row = sms.seed({ status: 'pending' })
    // The job resumes between the state read and the park write
    const findOne = jobs.findOne.bind(jobs)
    let reads = 0
    jest.spyOn(jobs, 'findOne').mockImplementation((filter: any) => {
      reads++
      if (reads === 2) job.status = 'running'
      return findOne(filter)
    })

    expect(
      await control.apply(wave([row._id], { bulkJobId: String(job._id) })),
    ).toBe('park')

    expect(queue.add).toHaveBeenCalledWith(
      'unpark',
      { jobId: String(job._id) },
      expect.objectContaining({ attempts: 3 }),
    )
  })

  it('cancels the rows of a cancelled job that no wave took', async () => {
    const job = jobs.seed({ status: 'cancelled' })
    const waiting = sms.seed({ status: 'pending' })
    const taken = sms.seed({ status: 'pending', 'metadata.pushJob': 'run-1' })
    const claimed = sms.seed({ status: 'pending', [WAVE_RUN]: 'w' })
    const pushed = sms.seed({ status: 'dispatched' })

    const outcome = await control.apply(
      wave([waiting._id, taken._id, claimed._id, pushed._id], {
        bulkJobId: String(job._id),
      }),
    )

    expect(outcome).toBe('cancel')
    expect(sms.rows.map((row) => row.status)).toEqual([
      'cancelled',
      'pending',
      'pending',
      'dispatched',
    ])
    expect(sms.rows[0].cancelledAt).toBeInstanceOf(Date)
    expect(batchStatus.refresh).toHaveBeenCalledWith(['b1'])
  })

  it('cancels the never pushed rows of a failed job, with its error', async () => {
    const job = jobs.seed({ status: 'failed', error: 'Device gone' })
    const row = sms.seed({ status: 'pending' })

    expect(
      await control.apply(wave([row._id], { bulkJobId: String(job._id) })),
    ).toBe('cancel')

    expect(sms.rows[0].status).toBe('cancelled')
    expect(sms.rows[0].errorMessage).toBe('Device gone')
  })

  it('lets a running wave go out', async () => {
    const job = jobs.seed({ status: 'running' })
    expect(await control.apply(wave([], { bulkJobId: String(job._id) }))).toBe(
      'send',
    )
  })

  it('parks, and does not send, a wave whose job cannot be read', async () => {
    const row = sms.seed({ status: 'pending' })
    jest.spyOn(jobs, 'findOne').mockImplementation(() => {
      throw new Error('down')
    })
    expect(await control.apply(wave([row._id]))).toBe('park')
    expect(sms.rows[0][PARKED]).toBe(true)
    expect(sms.rows[0].status).toBe('pending')
  })

  it('holds back a paused wave whose park write fails, and tries it again later', async () => {
    const job = jobs.seed({ status: 'paused' })
    jest.spyOn(sms, 'updateMany').mockRejectedValue(new Error('down'))
    const data = wave([], {
      bulkJobId: String(job._id),
      inDeviceBacklog: true,
    })

    expect(await control.apply(data)).toBe('park')

    // The flag is written first, so the sweep finds the job either way
    expect(jobs.rows[0].hasParked).toBe(true)
    expect(smsQueue.add).toHaveBeenCalledWith(
      'send-sms',
      {
        ...data,
        inDeviceBacklog: false,
        bulkRetry: 1,
        bulkRetrySince: expect.any(Number),
      },
      expect.objectContaining({ delay: WAVE_RETRY_MS, attempts: 1 }),
    )
  })

  it('backs off each retry, up to 30 minutes', async () => {
    const job = jobs.seed({ status: 'paused' })
    jest.spyOn(sms, 'updateMany').mockRejectedValue(new Error('down'))
    const now = Date.now()

    await control.apply(
      wave([], {
        bulkJobId: String(job._id),
        bulkRetry: 2,
        bulkRetrySince: now,
      }),
      now,
    )
    await control.apply(
      wave([], {
        bulkJobId: String(job._id),
        bulkRetry: 9,
        bulkRetrySince: now,
      }),
      now,
    )

    expect(smsQueue.add.mock.calls.map(([, , opts]) => opts.delay)).toEqual([
      4 * WAVE_RETRY_MS,
      MAX_WAVE_RETRY_MS,
    ])
    expect(smsQueue.add.mock.calls[0][1]).toEqual(
      expect.objectContaining({ bulkRetry: 3, bulkRetrySince: now }),
    )
  })

  it('stops trying once phones can no longer claim the rows', async () => {
    const job = jobs.seed({ status: 'paused' })
    jest.spyOn(sms, 'updateMany').mockRejectedValue(new Error('down'))
    const now = Date.now()

    await control.apply(
      wave([], {
        bulkJobId: String(job._id),
        bulkRetry: 200,
        bulkRetrySince: now - 72 * 3600 * 1000,
      }),
      now,
    )
    expect(smsQueue.add).not.toHaveBeenCalled()
  })

  it('holds back a paused wave whose parked flag write fails', async () => {
    const job = jobs.seed({ status: 'paused' })
    const row = sms.seed({ status: 'pending' })
    jest.spyOn(jobs, 'updateOne').mockRejectedValue(new Error('down'))
    expect(
      await control.apply(wave([row._id], { bulkJobId: String(job._id) })),
    ).toBe('park')
  })

  it('cancels rows it parked when the job was cancelled meanwhile', async () => {
    const job = jobs.seed({ status: 'paused' })
    const row = sms.seed({ status: 'pending' })
    const findOne = jobs.findOne.bind(jobs)
    let reads = 0
    jest.spyOn(jobs, 'findOne').mockImplementation((filter: any) => {
      reads++
      if (reads === 2) job.status = 'cancelled'
      return findOne(filter)
    })

    await control.apply(wave([row._id], { bulkJobId: String(job._id) }))

    expect(sms.rows[0].status).toBe('cancelled')
  })

  it('ends an earlier resume claim when it parks a row again', async () => {
    const job = jobs.seed({ status: 'paused' })
    const row = sms.seed({
      status: 'pending',
      [PARKED]: true,
      [UNPARK_RUN]: new Types.ObjectId(),
    })

    await control.apply(wave([row._id], { bulkJobId: String(job._id) }))

    expect(sms.rows[0][PARKED]).toBe(true)
    expect(sms.rows[0][UNPARK_RUN]).toBeUndefined()
  })

  it('parks rows a wave took but never pushed', async () => {
    const job = jobs.seed({ status: 'running' })
    const mine = sms.seed({ status: 'pending', [WAVE_RUN]: 'w1' })
    const other = sms.seed({ status: 'pending', [WAVE_RUN]: 'w2' })

    await control.returnRows(
      job._id,
      [String(mine._id), String(other._id)],
      'w1',
    )

    expect(sms.rows[0][WAVE_RUN]).toBeUndefined()
    expect(sms.rows[0][PARKED]).toBe(true)
    expect(sms.rows[1][WAVE_RUN]).toBe('w2')
    expect(sms.rows[1][PARKED]).toBeUndefined()
    expect(jobs.rows[0].hasParked).toBe(true)
  })

  it('sets the job flag again after it returns rows', async () => {
    const job = jobs.seed({ status: 'running' })
    const row = sms.seed({ status: 'pending', [WAVE_RUN]: 'w1' })
    const write = sms.updateMany.bind(sms)
    jest.spyOn(sms, 'updateMany').mockImplementation((...args: any[]) => {
      // An empty unpark run clears the flag while the rows are still taken
      delete jobs.rows[0].hasParked
      return (write as any)(...args)
    })

    await control.returnRows(job._id, [String(row._id)], 'w1')

    expect(sms.rows[0][PARKED]).toBe(true)
    expect(jobs.rows[0].hasParked).toBe(true)
  })

  it('cancels and parks rows the status sweep timed out, never handed ones only', async () => {
    const cancelled = jobs.seed({ status: 'cancelled' })
    const timedOut = { status: 'unknown', errorMessage: 'timed out' }
    const swept = sms.seed(timedOut)
    const handed = sms.seed({ ...timedOut, 'metadata.handedTo': 'fcm' })
    await control.apply(
      wave([swept._id, handed._id], { bulkJobId: String(cancelled._id) }),
    )
    expect(sms.rows.map((row) => row.status)).toEqual(['cancelled', 'unknown'])

    const paused = jobs.seed({ status: 'paused' })
    const later = sms.seed(timedOut)
    await control.apply(wave([later._id], { bulkJobId: String(paused._id) }))
    expect(sms.rows[2]).toEqual(
      expect.objectContaining({ status: 'pending', [PARKED]: true }),
    )
    expect(sms.rows[2].errorMessage).toBeUndefined()
  })

  it('sets the job flag before it returns rows', async () => {
    const job = jobs.seed({ status: 'running' })
    jest.spyOn(sms, 'updateMany').mockRejectedValue(new Error('down'))

    await expect(control.returnRows(job._id, [], 'w1')).rejects.toThrow('down')
    expect(jobs.rows[0].hasParked).toBe(true)
  })
})
