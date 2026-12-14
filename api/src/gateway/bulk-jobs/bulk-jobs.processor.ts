import { Logger } from '@nestjs/common'
import { Process, Processor } from '@nestjs/bull'
import { InjectModel } from '@nestjs/mongoose'
import { Job } from 'bull'
import { Model, Types } from 'mongoose'
import { Device, DeviceDocument } from '../schemas/device.schema'
import { SMS } from '../schemas/sms.schema'
import { GatewayService } from '../gateway.service'
import { SmsBatchStatusService } from '../sms-batch-status.service'
import { resolveSimRequest } from '../sim-request'
import { BulkJob } from './schemas/bulk-job.schema'
import { BulkJobRow } from './schemas/bulk-job-row.schema'
import { renderTemplate } from './bulk-template'
import { BulkJobsService, DEVICE_GONE } from './bulk-jobs.service'
import { BULK_JOBS_QUEUE, MATERIALIZE_JOB, UNPARK_JOB } from './bulk-jobs.queue'
import { PARKED, PARKED_DUE_MS, UNPARK_RUN, UNSENT } from './bulk-sms-state'

export const CHUNK_SIZE = 500

// Statuses in which rows still become messages. A paused job keeps building
// them; its waves wait.
// Statuses in which rows are turned into messages and parked messages go
// back to the queue. A paused job stops its chunk chain; resume restarts it.
const SENDING = ['queued', 'running']

@Processor(BULK_JOBS_QUEUE)
export class BulkJobsProcessor {
  private readonly logger = new Logger(BulkJobsProcessor.name)

  constructor(
    @InjectModel(BulkJob.name) private bulkJobModel: Model<BulkJob>,
    @InjectModel(BulkJobRow.name) private bulkJobRowModel: Model<BulkJobRow>,
    @InjectModel(Device.name) private deviceModel: Model<DeviceDocument>,
    @InjectModel(SMS.name) private smsModel: Model<SMS>,
    private gatewayService: GatewayService,
    private bulkJobs: BulkJobsService,
    private batchStatus: SmsBatchStatusService,
  ) {}

  // Turns the next chunk of rows into queued messages, then queues the
  // chunk after it. Never runs inside a request.
  @Process({ name: MATERIALIZE_JOB, concurrency: 2 })
  async handleChunk(queueJob: Job<{ jobId: string }>) {
    return this.failOnLastAttempt(queueJob, () =>
      this.processChunk(queueJob.data.jobId),
    )
  }

  // Queues the next chunk of a resumed job's parked messages
  @Process({ name: UNPARK_JOB, concurrency: 2 })
  async handleUnpark(queueJob: Job<{ jobId: string }>) {
    return this.failOnLastAttempt(queueJob, () =>
      this.unparkChunk(queueJob.data.jobId),
    )
  }

  private async failOnLastAttempt<T>(
    queueJob: Job<{ jobId: string }>,
    work: () => Promise<T>,
  ): Promise<T> {
    try {
      return await work()
    } catch (error) {
      const attempts = queueJob.opts?.attempts ?? 1
      if (queueJob.attemptsMade + 1 >= attempts) {
        await this.bulkJobs
          .fail(
            queueJob.data.jobId,
            `Failed to queue messages: ${error?.message}`,
          )
          .catch((e) =>
            this.logger.error(
              `Bulk job ${queueJob.data.jobId} fail write failed`,
              e,
            ),
          )
      }
      throw error
    }
  }

  async processChunk(
    jobId: string,
  ): Promise<{ queued: number; done: boolean }> {
    const job: any = await this.bulkJobModel.findById(jobId).lean()
    if (
      !job ||
      !SENDING.includes(job.status) ||
      job.materializedAt ||
      !job.smsBatch
    ) {
      return { queued: 0, done: true }
    }
    const sender = await this.sender(job)
    if (!sender) return { queued: 0, done: true }

    // Never more than the rows start counted, and only rows of counted calls
    const left = Math.max(0, (job.validRows ?? 0) - (job.queuedRows ?? 0))
    const rows =
      left === 0
        ? []
        : await this.bulkJobRowModel
            .find(
              {
                job: job._id,
                call: { $in: job.rowCalls ?? [] },
                ...(job.cursor && { _id: { $gt: job.cursor } }),
              },
              null,
              { sort: { _id: 1 }, limit: Math.min(CHUNK_SIZE, left) },
            )
            .lean()

    if (rows.length === 0) {
      await this.bulkJobModel.updateOne(
        { _id: job._id, materializedAt: { $exists: false } },
        { $set: { materializedAt: new Date() } },
      )
      await this.markRunning(job._id)
      await this.batchStatus.refresh([job.smsBatch])
      return { queued: 0, done: true }
    }

    const smsIds = await this.assignSmsIds(rows)
    const queued = await this.gatewayService.queueBulkJobMessages({
      ...sender,
      smsBatchId: job.smsBatch,
      bulkJobId: String(job._id),
      scheduledAt: job.scheduledAt,
      messages: rows.map((row) => ({
        smsId: smsIds.get(String(row._id)),
        recipient: row.phone,
        contactNumber: row.contactNumber,
        message: renderTemplate(job.messageTemplate, row.vars),
      })),
    })

    const last = rows[rows.length - 1]._id
    await this.bulkJobModel.updateOne(
      { _id: job._id, cursor: job.cursor ?? { $exists: false } },
      { $set: { cursor: last }, $inc: { queuedRows: rows.length } },
    )
    await this.markRunning(job._id)
    await this.bulkJobs.enqueueChunk(String(job._id), String(last))
    return { queued, done: false }
  }

  /**
   * Takes up to one chunk of parked messages of a resumed job and queues
   * them again, then queues the next chunk. Taking marks the rows first, so
   * two runs never queue the same row.
   */
  async unparkChunk(jobId: string): Promise<{ queued: number; done: boolean }> {
    const job: any = await this.bulkJobModel.findById(jobId).lean()
    if (!job || !SENDING.includes(job.status) || !job.smsBatch) {
      return { queued: 0, done: true }
    }
    const sender = await this.sender(job)
    if (!sender) return { queued: 0, done: true }

    const parked = await this.smsModel
      .find(
        { smsBatch: job.smsBatch, [PARKED]: true, ...UNSENT } as any,
        { _id: 1 },
        {
          sort: { _id: 1 },
          limit: CHUNK_SIZE,
        },
      )
      .lean()
    if (parked.length === 0) return { queued: 0, done: true }

    const token = new Types.ObjectId()
    const ids = parked.map((row) => row._id)
    await this.smsModel.updateMany(
      { _id: { $in: ids }, [PARKED]: true, ...UNSENT } as any,
      {
        $set: { [UNPARK_RUN]: token, dispatchDueAt: new Date() },
        $unset: { [PARKED]: 1 },
      },
    )
    const taken: any[] = await this.smsModel
      .find({ _id: { $in: ids }, [UNPARK_RUN]: token } as any, {
        recipient: 1,
        message: 1,
      })
      .lean()

    try {
      await this.gatewayService.requeueBulkJobMessages({
        ...sender,
        smsBatchId: job.smsBatch,
        bulkJobId: String(job._id),
        scheduledAt: job.scheduledAt,
        messages: taken.map((row) => ({
          smsId: row._id,
          recipient: row.recipient,
          message: row.message,
        })),
      })
    } catch (error) {
      // Parked again, so the retry finds them
      await this.smsModel.updateMany(
        { [UNPARK_RUN]: token, ...UNSENT } as any,
        {
          $set: {
            [PARKED]: true,
            dispatchDueAt: new Date(Date.now() + PARKED_DUE_MS),
          },
        },
      )
      throw error
    }
    await this.smsModel.updateMany({ [UNPARK_RUN]: token } as any, {
      $unset: { [UNPARK_RUN]: 1 },
    })
    await this.bulkJobs.enqueueUnpark(
      String(job._id),
      String(ids[ids.length - 1]),
    )
    return { queued: taken.length, done: false }
  }

  // The job's device and SIM, or null after the job was failed for them
  private async sender(job: any) {
    // Only a device still on the job's account sends for it
    const device = await this.deviceModel.findOne({
      _id: job.device,
      user: job.user,
    })
    if (!device) {
      await this.bulkJobs.fail(job._id, DEVICE_GONE)
      return null
    }
    if (!device.enabled) {
      await this.bulkJobs.fail(
        job._id,
        'Device does not exist or is not enabled',
      )
      return null
    }
    const sim = resolveSimRequest(
      device as any,
      {
        simSlotIndex: job.simSlotIndex,
        simSubscriptionId: job.simSubscriptionId,
      } as any,
    )
    if (sim.ok === false) {
      await this.bulkJobs.fail(job._id, sim.error)
      return null
    }
    return { device, sim }
  }

  private async markRunning(jobId: Types.ObjectId) {
    await this.bulkJobModel.updateOne(
      { _id: jobId, status: 'queued' },
      { $set: { status: 'running' } },
    )
    await this.bulkJobModel.updateOne(
      { _id: jobId, status: 'paused', statusBeforePause: 'queued' },
      { $set: { statusBeforePause: 'running' } },
    )
  }

  // Each row gets its message id once, so a repeated run reuses it
  private async assignSmsIds(
    rows: Array<{ _id: Types.ObjectId; smsId?: Types.ObjectId }>,
  ) {
    const missing = rows.filter((row) => !row.smsId)
    if (missing.length > 0) {
      await this.bulkJobRowModel.bulkWrite(
        missing.map((row) => ({
          updateOne: {
            filter: { _id: row._id, smsId: { $exists: false } },
            update: { $set: { smsId: new Types.ObjectId() } },
          },
        })),
        { ordered: false },
      )
    }
    const stored = missing.length
      ? await this.bulkJobRowModel
          .find({ _id: { $in: rows.map((row) => row._id) } }, { smsId: 1 })
          .lean()
      : rows
    return new Map(
      stored.map((row) => [String(row._id), row.smsId as Types.ObjectId]),
    )
  }
}
