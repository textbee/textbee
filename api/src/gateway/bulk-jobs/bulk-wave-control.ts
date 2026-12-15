import { Injectable, Logger } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { InjectQueue } from '@nestjs/bull'
import { Queue } from 'bull'
import { Model } from 'mongoose'
import { SMS } from '../schemas/sms.schema'
import { SmsBatchStatusService } from '../sms-batch-status.service'
import { GatewayService } from '../gateway.service'
import { BulkJob } from './schemas/bulk-job.schema'
import { SEND_JOB_TIMEOUT_MS } from '../queue/send-timeout'
import { BULK_JOBS_QUEUE, enqueueUnpark } from './bulk-jobs.queue'
import {
  PARKED,
  PARKED_DUE_MS,
  UNPARK_RUN,
  UNSENT,
  WAVE_RUN,
} from './bulk-sms-state'

export type WaveDecision = 'send' | 'cancel' | 'fail' | 'park'

// A wave whose park or cancel write failed comes back this much later, up
// to this many times, so its rows never wait unheld
export const WAVE_RETRY_MS = 60_000
export const MAX_WAVE_RETRIES = 30

/**
 * What a bulk job wave does when it comes up. A cancelled or failed job
 * drops it, a paused job parks its messages in the database until a resume
 * queues them again, and any other job sends it.
 */
export function decideWave(job: { status?: string } | null): WaveDecision {
  if (job?.status === 'cancelled') return 'cancel'
  if (job?.status === 'failed') return 'fail'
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
    private gatewayService: GatewayService,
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
      if (decision === 'cancel' || decision === 'fail') {
        await this.endRows(job, ids, now)
      } else {
        await this.parkRows(data.bulkJobId, ids, now)
        // A resume or a cancel between the read and the park would miss
        // these rows
        const after = await this.readJob(data.bulkJobId)
        const later = decideWave(after)
        if (later === 'cancel' || later === 'fail') {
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
      await this.retryLater(data)
      return decision
    }
    return decision
  }

  // A failed job's rows fail with its error, so they count as failed sends
  private async endRows(job: any, ids: string[], now: number) {
    if (job?.status === 'failed') {
      await this.gatewayService.failBulkJobRows(
        ids,
        job.error ?? 'The bulk send failed',
      )
    } else {
      await this.cancelRows(ids, new Date(now))
    }
  }

  // The device time of the first try was given back, so the copy holds none
  private async retryLater(data: Record<string, any>) {
    const tries = Number(data.bulkRetry ?? 0)
    if (tries >= MAX_WAVE_RETRIES) return
    try {
      await this.smsQueue.add(
        'send-sms',
        { ...data, inDeviceBacklog: false, bulkRetry: tries + 1 },
        {
          priority: 1,
          attempts: 1,
          delay: WAVE_RETRY_MS,
          timeout: SEND_JOB_TIMEOUT_MS,
          removeOnComplete: { age: 24 * 3600 },
          removeOnFail: { age: 72 * 3600 },
        },
      )
    } catch (error) {
      this.logger.warn(
        `Bulk job ${data.bulkJobId} wave retry not queued: ${error?.message}`,
      )
    }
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
      { _id: { $in: ids }, [WAVE_RUN]: token, status: 'pending' } as any,
      {
        $set: {
          [PARKED]: true,
          dispatchDueAt: new Date(Date.now() + PARKED_DUE_MS),
        },
        $unset: { [WAVE_RUN]: 1 },
      },
    )
  }

  // Cancels messages no wave pushed. Returns how many changed.
  async cancelRows(
    filterOrIds: string[] | Record<string, unknown>,
    at: Date,
  ): Promise<number> {
    const filter = Array.isArray(filterOrIds)
      ? { _id: { $in: filterOrIds } }
      : filterOrIds
    const result = await this.smsModel.updateMany(
      { ...filter, ...UNSENT } as any,
      { $set: { status: 'cancelled', cancelledAt: at } },
    )
    return result?.modifiedCount ?? 0
  }

  // A new park also ends an earlier resume's claim, so that resume cannot
  // clear it
  private async parkRows(bulkJobId: unknown, ids: string[], now: number) {
    await this.markParked(bulkJobId)
    await this.smsModel.updateMany({ _id: { $in: ids }, ...UNSENT } as any, {
      $set: { [PARKED]: true, dispatchDueAt: new Date(now + PARKED_DUE_MS) },
      $unset: { [UNPARK_RUN]: 1 },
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
