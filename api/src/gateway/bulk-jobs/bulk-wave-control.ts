import { Injectable, Logger } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { InjectQueue } from '@nestjs/bull'
import { Queue } from 'bull'
import { Model } from 'mongoose'
import { SMS } from '../schemas/sms.schema'
import { SmsBatchStatusService } from '../sms-batch-status.service'
import { BulkJob } from './schemas/bulk-job.schema'
import { BULK_JOBS_QUEUE, enqueueUnpark } from './bulk-jobs.queue'
import { PARKED, PARKED_DUE_MS, UNSENT } from './bulk-sms-state'

export type WaveDecision = 'send' | 'cancel' | 'park'

/**
 * What a bulk job wave does when it comes up. A cancelled job drops it, a
 * paused job parks its messages in the database until a resume queues them
 * again, and any other job sends it.
 */
export function decideWave(job: { status?: string } | null): WaveDecision {
  if (job?.status === 'cancelled') return 'cancel'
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
   * cancelled wave ends here and adds no queue job. On an error the wave goes
   * out as planned.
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
      return 'send'
    }
    if (decision === 'send') return 'send'

    const ids = waveSmsIds(data.fcmMessages)
    try {
      if (decision === 'cancel') {
        await this.cancelRows(ids, new Date(now))
      } else {
        await this.parkRows(ids, now)
        // A resume between the read and the park would miss these rows
        const after = await this.readJob(data.bulkJobId)
        if (after?.status === 'queued' || after?.status === 'running') {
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
      // A wave that cannot park goes out rather than being lost. A cancelled
      // job's wave never goes out; its rows end as unknown.
      return decision === 'park' ? 'send' : 'cancel'
    }
    return decision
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

  async hasParkedRows(smsBatch: unknown): Promise<boolean> {
    const row = await this.smsModel
      .findOne({ smsBatch, [PARKED]: true, ...UNSENT } as any, { _id: 1 })
      .lean()
    return Boolean(row)
  }

  private parkRows(ids: string[], now: number) {
    return this.smsModel.updateMany({ _id: { $in: ids }, ...UNSENT } as any, {
      $set: { [PARKED]: true, dispatchDueAt: new Date(now + PARKED_DUE_MS) },
    })
  }

  private readJob(id: unknown) {
    return this.bulkJobModel.findOne({ _id: id }, { status: 1 }).lean()
  }
}
