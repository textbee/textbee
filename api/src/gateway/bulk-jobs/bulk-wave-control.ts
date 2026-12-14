import { Injectable, Logger } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { InjectQueue } from '@nestjs/bull'
import { Queue } from 'bull'
import { Model } from 'mongoose'
import { SMS } from '../schemas/sms.schema'
import { SmsBatchStatusService } from '../sms-batch-status.service'
import { BulkJob } from './schemas/bulk-job.schema'
import { BULK_JOBS_QUEUE, enqueueUnpark } from './bulk-jobs.queue'
import {
  PARKED,
  PARKED_DUE_MS,
  UNPARK_RUN,
  UNSENT,
  WAVE_RUN,
} from './bulk-sms-state'

export type WaveDecision = 'send' | 'cancel' | 'park'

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
  ) {}

  /**
   * Applies the job's state to a wave before it is pushed. A parked or
   * cancelled wave ends here and adds no queue job. An unread state parks
   * the wave, and a failed park still holds it back: the stall sweep queues
   * parked rows again, and the status sweep ends rows it never reaches.
   */
  async apply(
    data: Record<string, any>,
    now = Date.now(),
  ): Promise<WaveDecision> {
    let decision: WaveDecision
    try {
      decision = decideWave(await this.readJob(data.bulkJobId))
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
        await this.cancelRows(ids, new Date(now))
      } else {
        await this.parkRows(data.bulkJobId, ids, now)
        // A resume or a cancel between the read and the park would miss
        // these rows
        const after = await this.readJob(data.bulkJobId)
        if (decideWave(after) === 'cancel') {
          await this.cancelRows(ids, new Date(now))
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
      return decision
    }
    return decision
  }

  /**
   * Parks rows a wave took but never pushed, so the stall sweep queues them
   * again. Only rows still held by that wave's run token.
   */
  async returnRows(bulkJobId: unknown, ids: string[], token: string) {
    const result = await this.smsModel.updateMany(
      { _id: { $in: ids }, [WAVE_RUN]: token, status: 'pending' } as any,
      {
        $set: {
          [PARKED]: true,
          dispatchDueAt: new Date(Date.now() + PARKED_DUE_MS),
        },
        $unset: { [WAVE_RUN]: 1 },
      },
    )
    if ((result?.modifiedCount ?? 0) > 0) await this.markParked(bulkJobId)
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
    const result = await this.smsModel.updateMany(
      { _id: { $in: ids }, ...UNSENT } as any,
      {
        $set: { [PARKED]: true, dispatchDueAt: new Date(now + PARKED_DUE_MS) },
        $unset: { [UNPARK_RUN]: 1 },
      },
    )
    if ((result?.modifiedCount ?? 0) > 0) await this.markParked(bulkJobId)
  }

  private markParked(bulkJobId: unknown) {
    return this.bulkJobModel.updateOne(
      { _id: bulkJobId },
      { $set: { hasParked: true } },
    )
  }

  private readJob(id: unknown) {
    return this.bulkJobModel.findOne({ _id: id }, { status: 1 }).lean()
  }
}
