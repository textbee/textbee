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
import { resolveSendDelaySeconds } from '../queue/dispatch-pacing'
import { BulkJob } from './schemas/bulk-job.schema'
import { BulkJobRow } from './schemas/bulk-job-row.schema'
import { renderTemplate } from './bulk-template'
import { ROW_ERRORS } from './bulk-job-rows'
import { MAX_MESSAGE_BYTES, messageByteLength } from '../message-size'
import { BulkJobsService, DEVICE_GONE, ROWS_GONE } from './bulk-jobs.service'
import {
  BULK_JOBS_QUEUE,
  ChunkData,
  MATERIALIZE_JOB,
  UNPARK_JOB,
} from './bulk-jobs.queue'
import { PARKED, PARKED_DUE_MS, UNPARK_RUN, UNSENT } from './bulk-sms-state'

// An unpark run that took rows this long ago and never finished is redone
export const UNPARK_STALE_MS = 10 * 60 * 1000

export const CHUNK_SIZE = 500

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
  async handleChunk(queueJob: Job<ChunkData>) {
    const { jobId, chain, after } = queueJob.data
    return this.failOnLastAttempt(
      queueJob,
      () => this.processChunk(jobId, chain, after),
      { chain, after },
    )
  }

  // Queues the next chunk of a resumed job's parked messages. A failure
  // never fails the job: the rows stay parked and the stall sweep retries.
  @Process({ name: UNPARK_JOB, concurrency: 2 })
  async handleUnpark(queueJob: Job<{ jobId: string }>) {
    return this.unparkChunk(queueJob.data.jobId)
  }

  // only names the chunk that must still be current for the failure to count
  private async failOnLastAttempt<T>(
    queueJob: Job<{ jobId: string }>,
    work: () => Promise<T>,
    only?: { chain?: number; after?: string },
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
            only,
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

  // chain and after name the chunk; one of an older chain or an older
  // cursor is dropped, so only one chain ever runs
  async processChunk(
    jobId: string,
    chain?: number,
    after?: string,
  ): Promise<{ queued: number; done: boolean }> {
    const job: any = await this.bulkJobModel.findById(jobId).lean()
    if (
      !job ||
      !SENDING.includes(job.status) ||
      job.materializedAt ||
      !job.smsBatch ||
      (chain !== undefined && chain !== (job.chain ?? 0)) ||
      (after !== undefined && after !== String(job.cursor ?? 'first'))
    ) {
      return { queued: 0, done: true }
    }
    const sender = await this.sender(job)
    if (!sender) return { queued: 0, done: true }

    // Start removes the draft expiry from the rows; the first chunk makes
    // sure, as that write may have failed
    if (!job.cursor) {
      await this.bulkJobRowModel.updateMany(
        { job: job._id, expireAt: { $exists: true } },
        { $unset: { expireAt: 1 } },
      )
    }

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

    if (rows.length === 0 && left > 0) {
      // Rows of an active job never expire, so this is a loss: say so
      await this.bulkJobs.fail(job._id, ROWS_GONE)
      return { queued: 0, done: true }
    }
    if (rows.length === 0) {
      const now = new Date()
      await this.bulkJobModel.updateOne(
        { _id: job._id, materializedAt: { $exists: false } },
        { $set: { materializedAt: now } },
      )
      // No code reads the rows any more. Completion, cancel and fail set
      // the expiry too, so a failed write here is not retried.
      await this.bulkJobs
        .keepRowsUntil(job._id, now)
        .catch((error) =>
          this.logger.warn(
            `Bulk job ${job._id} row expiry not set: ${error?.message}`,
          ),
        )
      await this.markRunning(job._id)
      await this.batchStatus.refresh([job.smsBatch])
      return { queued: 0, done: true }
    }

    const smsIds = await this.assignSmsIds(rows)
    const last = rows[rows.length - 1]._id
    // The rows call rejects a row whose message is too long. A stored row
    // that is too long anyway is stored cancelled with the reason, so the
    // counts add up and it is not billed, and the rest go on.
    const messages = rows.map((row) => {
      const message = renderTemplate(
        job.messageTemplate,
        row.vars,
        MAX_MESSAGE_BYTES,
      )
      const fits =
        messageByteLength(message, MAX_MESSAGE_BYTES) <= MAX_MESSAGE_BYTES
      if (!fits) {
        this.logger.error(
          `Bulk job ${job._id} row ${row._id} not sent: message too long`,
        )
      }
      return {
        smsId: smsIds.get(String(row._id)),
        recipient: row.phone,
        contactNumber: row.contactNumber,
        message: fits ? message : '',
        ...(!fits && { cancelReason: ROW_ERRORS.messageTooLong }),
      }
    })
    let queued: number
    try {
      queued = await this.gatewayService.queueBulkJobMessages({
        ...sender,
        smsBatchId: job.smsBatch,
        bulkJobId: String(job._id),
        scheduledAt: job.scheduledAt,
        // A scheduled chunk starts after the chunks before it
        scheduledOffsetMs:
          (job.queuedRows ?? 0) *
          resolveSendDelaySeconds(sender.device.smsSendDelaySeconds) *
          1000,
        messages,
      })
    } catch (error) {
      // Rows stored before the error are counted, so an ended job shows
      // each recipient once
      if (await this.endIfStopped(job._id).catch(() => false)) {
        const stored = await this.smsModel
          .countDocuments({ _id: { $in: [...smsIds.values()] } } as any)
          .catch(() => 0)
        await this.moveCursor(job, last, stored).catch(() => undefined)
      }
      throw error
    }
    const moved = await this.moveCursor(job, last, rows.length)
    // A cancel or a failure during the insert swept before these rows
    // existed: end them here, so they never count or go out
    if (await this.endIfStopped(job._id)) return { queued: 0, done: true }
    await this.markRunning(job._id)
    await this.bulkJobs.enqueueChunk(
      String(job._id),
      (moved ?? job).chain ?? 0,
      String(last),
    )
    return { queued, done: false }
  }

  /**
   * Takes up to one chunk of parked messages of a resumed job and queues
   * them again, then queues the next chunk. Taking marks the rows with a run
   * id, so two runs never queue the same row. The parked flag stays until
   * the queue has the rows; a run that stops in between is redone once its
   * run id is stale.
   */
  async unparkChunk(jobId: string): Promise<{ queued: number; done: boolean }> {
    const job: any = await this.bulkJobModel.findById(jobId).lean()
    if (!job || !SENDING.includes(job.status) || !job.smsBatch) {
      return { queued: 0, done: true }
    }
    const sender = await this.sender(job)
    if (!sender) return { queued: 0, done: true }

    let ids = await this.freeParkedIds(job)
    if (ids.length === 0) {
      // Clear the flag, then look again: a wave may have parked rows since.
      // A job that ended since keeps it for the terminal sweep.
      await this.bulkJobModel.updateOne(
        { _id: job._id, status: { $in: SENDING as any } },
        { $unset: { hasParked: 1 } },
      )
      ids = await this.freeParkedIds(job)
      const held = await this.smsModel
        .findOne({ smsBatch: job.smsBatch, [PARKED]: true, ...UNSENT } as any)
        .lean()
      // Rows another run holds keep the flag, so the sweep redoes them
      if (held) {
        await this.bulkJobModel.updateOne(
          { _id: job._id },
          { $set: { hasParked: true } },
        )
      }
      if (ids.length === 0) return { queued: 0, done: true }
    }

    const run = new Types.ObjectId()
    await this.smsModel.updateMany(
      { _id: { $in: ids }, ...this.freeParked(job) } as any,
      { $set: { [UNPARK_RUN]: run } },
    )
    const taken: any[] = await this.smsModel
      .find({ _id: { $in: ids }, [UNPARK_RUN]: run, ...UNSENT } as any, {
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
      // Free for the retry at once, and held again: the queue step may have
      // set a near due time
      await this.smsModel.updateMany({ [UNPARK_RUN]: run } as any, {
        $set: { dispatchDueAt: new Date(Date.now() + PARKED_DUE_MS) },
        $unset: { [UNPARK_RUN]: 1 },
      })
      throw error
    }
    // Queued: no longer parked. A row the queue did not give a due time
    // is due now.
    const now = new Date()
    await this.smsModel.updateMany(
      {
        [UNPARK_RUN]: run,
        dispatchDueAt: { $gt: new Date(now.getTime() + PARKED_DUE_MS / 2) },
      } as any,
      { $set: { dispatchDueAt: now } },
    )
    await this.smsModel.updateMany({ [UNPARK_RUN]: run } as any, {
      $unset: { [PARKED]: 1, [UNPARK_RUN]: 1 },
    })
    await this.bulkJobs.enqueueUnpark(
      String(job._id),
      String(ids[ids.length - 1]),
    )
    return { queued: taken.length, done: false }
  }

  // The chain read with the cursor move: a resume during this chunk saw
  // the old cursor and its chunk is dropped, so this one carries on under
  // the new chain
  private moveCursor(job: any, last: Types.ObjectId, count: number) {
    return this.bulkJobModel
      .findOneAndUpdate(
        { _id: job._id, cursor: job.cursor ?? { $exists: false } },
        { $set: { cursor: last }, $inc: { queuedRows: count } },
        { returnDocument: 'after' },
      )
      .lean<any>()
  }

  private async endIfStopped(jobId: Types.ObjectId): Promise<boolean> {
    const job: any = await this.bulkJobModel
      .findById(jobId, { status: 1, smsBatch: 1, error: 1, cancelledAt: 1 })
      .lean()
    return this.bulkJobs.endUnsent(job)
  }

  // Parked rows of the job that no unpark run holds, or whose run is stale
  private freeParked(job: any) {
    const stale = Types.ObjectId.createFromTime(
      Math.floor((Date.now() - UNPARK_STALE_MS) / 1000),
    )
    return {
      smsBatch: job.smsBatch,
      [PARKED]: true,
      ...UNSENT,
      $or: [
        { [UNPARK_RUN]: { $exists: false } },
        { [UNPARK_RUN]: { $lt: stale } },
      ],
    }
  }

  private async freeParkedIds(job: any): Promise<Types.ObjectId[]> {
    const rows = await this.smsModel
      .find(
        this.freeParked(job) as any,
        { _id: 1 },
        {
          sort: { _id: 1 },
          limit: CHUNK_SIZE,
        },
      )
      .lean()
    return rows.map((row) => row._id)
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
