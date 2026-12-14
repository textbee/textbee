import { Logger } from '@nestjs/common'
import { Process, Processor } from '@nestjs/bull'
import { InjectModel } from '@nestjs/mongoose'
import { Job } from 'bull'
import { Model, Types } from 'mongoose'
import { Device, DeviceDocument } from '../schemas/device.schema'
import { GatewayService } from '../gateway.service'
import { SmsBatchStatusService } from '../sms-batch-status.service'
import { resolveSimRequest } from '../sim-request'
import { BulkJob } from './schemas/bulk-job.schema'
import { BulkJobRow } from './schemas/bulk-job-row.schema'
import { renderTemplate } from './bulk-template'
import {
  BULK_JOBS_QUEUE,
  BulkJobsService,
  MATERIALIZE_JOB,
} from './bulk-jobs.service'

export const CHUNK_SIZE = 500

// Statuses in which rows still become messages. A paused job keeps building
// them; its waves wait.
const BUILDING = ['queued', 'running', 'paused']

@Processor(BULK_JOBS_QUEUE)
export class BulkJobsProcessor {
  private readonly logger = new Logger(BulkJobsProcessor.name)

  constructor(
    @InjectModel(BulkJob.name) private bulkJobModel: Model<BulkJob>,
    @InjectModel(BulkJobRow.name) private bulkJobRowModel: Model<BulkJobRow>,
    @InjectModel(Device.name) private deviceModel: Model<DeviceDocument>,
    private gatewayService: GatewayService,
    private bulkJobs: BulkJobsService,
    private batchStatus: SmsBatchStatusService,
  ) {}

  // Turns the next chunk of rows into queued messages, then queues the
  // chunk after it. Never runs inside a request.
  @Process({ name: MATERIALIZE_JOB, concurrency: 2 })
  async handleChunk(queueJob: Job<{ jobId: string }>) {
    try {
      return await this.processChunk(queueJob.data.jobId)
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
      !BUILDING.includes(job.status) ||
      job.materializedAt ||
      !job.smsBatch
    ) {
      return { queued: 0, done: true }
    }

    const device = await this.deviceModel.findById(job.device)
    if (!device?.enabled) {
      await this.bulkJobs.fail(
        job._id,
        'Device does not exist or is not enabled',
      )
      return { queued: 0, done: true }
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
      return { queued: 0, done: true }
    }

    const rows = await this.bulkJobRowModel
      .find(
        { job: job._id, ...(job.cursor && { _id: { $gt: job.cursor } }) },
        null,
        {
          sort: { _id: 1 },
          limit: CHUNK_SIZE,
        },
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
      device,
      smsBatchId: job.smsBatch,
      bulkJobId: String(job._id),
      sim,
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
