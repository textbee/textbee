import { Injectable, Logger } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { InjectQueue } from '@nestjs/bull'
import { Queue } from 'bull'
import { Model, Types } from 'mongoose'
import { SMS } from '../schemas/sms.schema'
import { SmsBatchStatusService } from '../sms-batch-status.service'
import { RECOVERY_WINDOW_MS } from '../pending-recovery'
import { BulkJob } from './schemas/bulk-job.schema'
import { SEND_JOB_TIMEOUT_MS } from '../queue/send-timeout'
import { BULK_JOBS_QUEUE, enqueueUnpark } from './bulk-jobs.queue'
import {
  PARKED,
  PARKED_DUE_MS,
  UNPARK_RUN,
  UNSENT,
  WAITING,
  WAVE_RUN,
  parkLeftUpdate,
} from './bulk-sms-state'
import { PULL_TRANSPORT } from '../push-ownership'

export type WaveDecision = 'send' | 'cancel' | 'park'

// A wave whose park or cancel write failed comes back later: 1, 2, 4 ...
// minutes, at most 30, for as long as a phone could still claim its rows
export const WAVE_RETRY_MS = 60_000
export const MAX_WAVE_RETRY_MS = 30 * 60_000

/**
 * What a bulk job wave does when it comes up. A cancelled or failed job
 * drops it, a paused job parks its messages in the database until a resume
 * queues them again, and any other job sends it.
 */
export function decideWave(job: { status?: string } | null): WaveDecision {
  if (job?.status === 'cancelled' || job?.status === 'failed') return 'cancel'
  if (job?.status === 'paused') return 'park'
  return 'send'
}

export function waveSmsIds(fcmMessages: any[]): string[] {
  const ids: string[] = []
  for (const message of fcmMessages ?? []) {
    try {
      const id = JSON.parse(message?.data?.smsData).smsId
      if (id) ids.push(String(id))
    } catch {
      // not a message of ours
    }
  }
  return ids
}

@Injectable()
export class BulkWaveControl {
  private readonly logger = new Logger(BulkWaveControl.name)

  constructor(
    @InjectModel(BulkJob.name) private bulkJobModel: Model<BulkJob>,
    @InjectModel(SMS.name) private smsModel: Model<SMS>,
    @InjectQueue(BULK_JOBS_QUEUE) private bulkJobsQueue: Queue,
    private batchStatus: SmsBatchStatusService,
    @InjectQueue('sms') private smsQueue: Queue,
  ) {}

  /**
   * Applies the job's state to a wave before it is pushed. A parked or
   * cancelled wave ends here. An unread state parks the wave. A failed park
   * or cancel write still holds the wave back, and the wave comes back
   * later to try again.
   */
  async apply(
    data: Record<string, any>,
    now = Date.now(),
  ): Promise<WaveDecision> {
    let decision: WaveDecision
    let job: any
    try {
      job = await this.readJob(data.bulkJobId)
      decision = decideWave(job)
    } catch (error) {
      this.logger.warn(
        `Bulk job ${data.bulkJobId} state read failed: ${error?.message}`,
      )
      decision = 'park'
    }
    if (decision === 'send') return 'send'

    const ids = waveSmsIds(data.fcmMessages)
    try {
      if (decision === 'cancel') {
        await this.endRows(job, ids, now)
      } else {
        await this.parkRows(data.bulkJobId, ids, now)
        // A resume or a cancel between the read and the park would miss
        // these rows
        const after = await this.readJob(data.bulkJobId)
        if (decideWave(after) === 'cancel') {
          await this.endRows(after, ids, now)
        } else if (after?.status === 'queued' || after?.status === 'running') {
          await enqueueUnpark(
            this.bulkJobsQueue,
            String(data.bulkJobId),
            `wave-${now}`,
          )
        }
      }
      await this.batchStatus.refresh([data.smsBatchId])
    } catch (error) {
      this.logger.warn(
        `Bulk job ${data.bulkJobId} wave ${decision} failed: ${error?.message}`,
      )
      await this.retryLater(data, now)
      return decision
    }
    return decision
  }

  // Rows that never reached the device are cancelled and not billed. A
  // failed job's rows keep its error, so the reason shows.
  private endRows(job: any, ids: string[], now: number) {
    return this.cancelRows(
      ids,
      new Date(now),
      job?.status === 'failed' ? job.error : undefined,
    )
  }

  // The device time of the first try was given back, so the copy holds none
  private async retryLater(data: Record<string, any>, now = Date.now()) {
    const tries = Number(data.bulkRetry ?? 0)
    const since = Number(data.bulkRetrySince ?? now)
    const delay = Math.min(WAVE_RETRY_MS * 2 ** tries, MAX_WAVE_RETRY_MS)
    if (now + delay - since > RECOVERY_WINDOW_MS) {
      this.logger.error(
        `Bulk job ${data.bulkJobId} wave given up after ${tries} tries`,
      )
      return
    }
    try {
      await this.smsQueue.add(
        'send-sms',
        {
          ...data,
          inDeviceBacklog: false,
          bulkRetry: tries + 1,
          bulkRetrySince: since,
        },
        {
          priority: 1,
          attempts: 1,
          delay,
          timeout: SEND_JOB_TIMEOUT_MS,
          removeOnComplete: { age: 24 * 3600 },
          removeOnFail: { age: 72 * 3600 },
        },
      )
    } catch (error) {
      this.logger.error(
        `Bulk job ${data.bulkJobId} wave retry not queued: ${error?.message}`,
      )
    }
  }

  /**
   * Parks the messages of a paused job that wait for a claim of their device,
   * so no pause, however long, lets them run out of time. A resume queues them
   * again. Rows the device took already are left alone.
   */
  async parkLeft(bulkJobId: unknown, smsBatchId: unknown, now = Date.now()) {
    const left: any = {
      smsBatch: new Types.ObjectId(String(smsBatchId)),
      'metadata.transport': PULL_TRANSPORT,
      ...UNSENT,
    }
    if (!(await this.smsModel.exists(left))) return
    await this.markParked(bulkJobId)
    await this.smsModel.updateMany(left, parkLeftUpdate(now) as any)
    // Again: an unpark run may have cleared it before these rows were parked
    await this.markParked(bulkJobId)
  }

  /** After a wave left its messages for a claim: a pause may have come first. */
  async parkLeftIfPaused(data: Record<string, any>) {
    if (decideWave(await this.readJob(data.bulkJobId)) !== 'park') return
    await this.parkLeft(data.bulkJobId, data.smsBatchId)
    await this.batchStatus.refresh([data.smsBatchId])
  }

  /**
   * Parks rows a wave took but never pushed, so the stall sweep queues them
   * again. Only rows still held by that wave's run token.
   */
  async returnRows(bulkJobId: unknown, ids: string[], token: string) {
    // The flag first: a spare flag costs one empty sweep, a missing one
    // hides the rows
    await this.markParked(bulkJobId)
    await this.smsModel.updateMany(
      { _id: { $in: ids }, [WAVE_RUN]: token, status: UNSENT.status } as any,
      {
        $set: {
          ...WAITING,
          [PARKED]: true,
          dispatchDueAt: new Date(Date.now() + PARKED_DUE_MS),
        },
        $unset: { [WAVE_RUN]: 1, errorMessage: 1 },
      },
    )
    // Again: an unpark run that found no free rows may have cleared it
    // while these rows were still taken
    await this.markParked(bulkJobId)
  }

  // Cancels messages no wave pushed. error names why, for a failed job.
  // Returns how many changed.
  async cancelRows(
    filterOrIds: string[] | Record<string, unknown>,
    at: Date,
    error?: string,
  ): Promise<number> {
    const filter = Array.isArray(filterOrIds)
      ? { _id: { $in: filterOrIds } }
      : filterOrIds
    const result = await this.smsModel.updateMany(
      { ...filter, ...UNSENT } as any,
      {
        $set: {
          status: 'cancelled',
          cancelledAt: at,
          ...(error && { errorMessage: error }),
        },
      },
    )
    return result?.modifiedCount ?? 0
  }

  // A new park also ends an earlier resume's claim, so that resume cannot
  // clear it
  private async parkRows(bulkJobId: unknown, ids: string[], now: number) {
    await this.markParked(bulkJobId)
    await this.smsModel.updateMany({ _id: { $in: ids }, ...UNSENT } as any, {
      $set: {
        ...WAITING,
        [PARKED]: true,
        dispatchDueAt: new Date(now + PARKED_DUE_MS),
      },
      $unset: { [UNPARK_RUN]: 1, errorMessage: 1 },
    })
  }

  private markParked(bulkJobId: unknown) {
    return this.bulkJobModel.updateOne(
      { _id: bulkJobId },
      { $set: { hasParked: true } },
    )
  }

  private readJob(id: unknown) {
    return this.bulkJobModel
      .findOne({ _id: id }, { status: 1, error: 1 })
      .lean()
  }
}
