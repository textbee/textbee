import { Types } from 'mongoose'
import { BulkFakeModel } from '../../../test/bulk-job-fakes'
import {
  BulkWaveControl,
  PAUSE_RECHECK_MS,
  decideWave,
} from './bulk-wave-control'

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
  const now = 1_000_000

  it('sends when the job is running and the wave is due', () => {
    expect(
      decideWave({ status: 'running', pausedTotalMs: 0 }, now, now),
    ).toEqual({ kind: 'send' })
  })

  it('sends a wave whose job is gone', () => {
    expect(decideWave(null, now, now)).toEqual({ kind: 'send' })
  })

  it('holds a paused job for a minute', () => {
    expect(decideWave({ status: 'paused' }, now, now)).toEqual({
      kind: 'defer',
      delayMs: PAUSE_RECHECK_MS,
    })
  })

  it('drops the wave of a cancelled job', () => {
    expect(decideWave({ status: 'cancelled' }, now, now)).toEqual({
      kind: 'cancel',
    })
  })

  it('moves a wave back by the total pause time', () => {
    expect(
      decideWave({ status: 'running', pausedTotalMs: 30_000 }, now, now),
    ).toEqual({
      kind: 'defer',
      delayMs: 30_000,
    })
    // Already late by more than the pause: it goes now
    expect(
      decideWave(
        { status: 'running', pausedTotalMs: 30_000 },
        now - 60_000,
        now,
      ),
    ).toEqual({
      kind: 'send',
    })
  })
})

describe('BulkWaveControl', () => {
  let jobs: BulkFakeModel
  let sms: BulkFakeModel
  let queue: { requeueSendSmsJob: jest.Mock }
  let batchStatus: { refresh: jest.Mock }
  let control: BulkWaveControl

  beforeEach(() => {
    jobs = new BulkFakeModel()
    sms = new BulkFakeModel()
    queue = { requeueSendSmsJob: jest.fn().mockResolvedValue({}) }
    batchStatus = { refresh: jest.fn().mockResolvedValue(undefined) }
    control = new BulkWaveControl(
      jobs as any,
      sms as any,
      queue as any,
      batchStatus as any,
    )
  })

  it('re-queues a paused wave and keeps its rows away from the sweep', async () => {
    const job = jobs.seed({ status: 'paused' })
    const row = sms.seed({ status: 'pending' })
    const data = wave([row._id], { bulkJobId: String(job._id), dueAt: 0 })

    const now = Date.now()
    expect(await control.apply(data, now)).toBe('defer')

    expect(queue.requeueSendSmsJob).toHaveBeenCalledWith(data, PAUSE_RECHECK_MS)
    expect(sms.rows[0].dispatchDueAt).toEqual(new Date(now + PAUSE_RECHECK_MS))
    expect(sms.rows[0].status).toBe('pending')
  })

  it('cancels the rows of a cancelled job that no push took', async () => {
    const job = jobs.seed({ status: 'cancelled' })
    const waiting = sms.seed({ status: 'pending' })
    const taken = sms.seed({ status: 'pending', 'metadata.pushJob': 'run-1' })
    const pushed = sms.seed({ status: 'dispatched' })

    const outcome = await control.apply(
      wave([waiting._id, taken._id, pushed._id], {
        bulkJobId: String(job._id),
      }),
    )

    expect(outcome).toBe('cancel')
    expect(sms.rows.map((row) => row.status)).toEqual([
      'cancelled',
      'pending',
      'dispatched',
    ])
    expect(sms.rows[0].cancelledAt).toBeInstanceOf(Date)
    expect(queue.requeueSendSmsJob).not.toHaveBeenCalled()
    expect(batchStatus.refresh).toHaveBeenCalledWith(['b1'])
  })

  it('lets a running wave go out', async () => {
    const job = jobs.seed({ status: 'running', pausedTotalMs: 0 })
    expect(
      await control.apply(
        wave([], { bulkJobId: String(job._id), dueAt: Date.now() }),
      ),
    ).toBe('send')
  })

  it('sends as planned when the job cannot be read', async () => {
    jest.spyOn(jobs, 'findOne').mockImplementation(() => {
      throw new Error('down')
    })
    expect(await control.apply(wave([]))).toBe('send')
  })
})
