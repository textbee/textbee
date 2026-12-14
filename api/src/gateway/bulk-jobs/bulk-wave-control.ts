import { Injectable, Logger } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { Model } from 'mongoose'
import { SMS } from '../schemas/sms.schema'
import { SmsQueueService } from '../queue/sms-queue.service'
import { SmsBatchStatusService } from '../sms-batch-status.service'
import { BulkJob } from './schemas/bulk-job.schema'

// A paused job's waves look again this often
export const PAUSE_RECHECK_MS = 60_000
// A wave this close to its time goes out now
const DUE_TOLERANCE_MS = 1_000

export type WaveDecision =
  { kind: 'send' } | { kind: 'cancel' } | { kind: 'defer'; delayMs: number }

/**
 * What a bulk job wave does when it comes up. A paused job holds it, a
 * cancelled job drops it, and a job that was paused moves every wave back by
 * the total pause time, so the waves keep their planned spacing.
 */
export function decideWave(
  job: { status?: string; pausedTotalMs?: number } | null,
  dueAt: unknown,
  now: number,
): WaveDecision {
  if (!job) return { kind: 'send' }
  if (job.status === 'cancelled') return { kind: 'cancel' }
  if (job.status === 'paused')
    return { kind: 'defer', delayMs: PAUSE_RECHECK_MS }
  const due = Number(dueAt) + Math.max(0, Number(job.pausedTotalMs) || 0)
  if (Number.isFinite(due) && due - now > DUE_TOLERANCE_MS) {
    return { kind: 'defer', delayMs: due - now }
  }
  return { kind: 'send' }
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

// Rows the phone was never handed: no push run took them
export const NOT_HANDED_OUT = {
  status: 'pending',
  'metadata.pushJob': { $exists: false },
} as const

@Injectable()
export class BulkWaveControl {
  private readonly logger = new Logger(BulkWaveControl.name)

  constructor(
    @InjectModel(BulkJob.name) private bulkJobModel: Model<BulkJob>,
    @InjectModel(SMS.name) private smsModel: Model<SMS>,
    private smsQueueService: SmsQueueService,
    private batchStatus: SmsBatchStatusService,
  ) {}

  /**
   * Applies the job's state to a wave before it is pushed. Returns 'send'
   * when the wave goes out now. On an error the wave goes out as planned.
   */
  async apply(
    data: Record<string, any>,
    now = Date.now(),
  ): Promise<WaveDecision['kind']> {
    let decision: WaveDecision
    try {
      const job = await this.bulkJobModel
        .findOne({ _id: data.bulkJobId }, { status: 1, pausedTotalMs: 1 })
        .lean()
      decision = decideWave(job, data.dueAt, now)
    } catch (error) {
      this.logger.warn(
        `Bulk job ${data.bulkJobId} state read failed: ${error?.message}`,
      )
      return 'send'
    }

    const ids = waveSmsIds(data.fcmMessages)
    if (decision.kind === 'cancel') {
      await this.cancelRows(ids, new Date(now))
      await this.batchStatus.refresh([data.smsBatchId])
      return 'cancel'
    }
    if (decision.kind === 'defer') {
      try {
        // Keeps the status sweep and phone claims away while the wave waits
        await this.smsModel.updateMany(
          { _id: { $in: ids } as any, status: 'pending' },
          { $set: { dispatchDueAt: new Date(now + decision.delayMs) } },
        )
        await this.smsQueueService.requeueSendSmsJob(data, decision.delayMs)
      } catch (error) {
        this.logger.warn(
          `Bulk job ${data.bulkJobId} wave hold failed: ${error?.message}`,
        )
        return 'send'
      }
      return 'defer'
    }
    return 'send'
  }

  // Cancels messages the phone was never handed. Returns how many changed.
  async cancelRows(
    filterOrIds: string[] | Record<string, unknown>,
    at: Date,
  ): Promise<number> {
    const filter = Array.isArray(filterOrIds)
      ? { _id: { $in: filterOrIds } }
      : filterOrIds
    const result = await this.smsModel.updateMany(
      { ...filter, ...NOT_HANDED_OUT } as any,
      { $set: { status: 'cancelled', cancelledAt: at } },
    )
    return result?.modifiedCount ?? 0
  }
}
