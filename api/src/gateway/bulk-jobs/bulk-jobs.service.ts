import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { InjectQueue } from '@nestjs/bull'
import { Queue } from 'bull'
import { Model, Types } from 'mongoose'
import { Device, DeviceDocument } from '../schemas/device.schema'
import { SMSBatch } from '../schemas/sms-batch.schema'
import { GatewayService } from '../gateway.service'
import { BillingService } from '../../billing/billing.service'
import { SmsBatchStatusService } from '../sms-batch-status.service'
import { BatchRequestDetails } from '../batch-request'
import { simCountryIso } from '../contact-number'
import { resolveSimRequest } from '../sim-request'
import {
  messageByteLength,
  messageTooLongError,
  MAX_MESSAGE_BYTES,
} from '../message-size'
import { BulkJob } from './schemas/bulk-job.schema'
import { BulkJobRow } from './schemas/bulk-job-row.schema'
import { MAX_ROWS_PER_CALL, prepareRows } from './bulk-job-rows'
import { renderTemplate, unknownVariables } from './bulk-template'
import {
  ACTIVE_STATUSES,
  BULK_JOB_ERRORS,
  allowedFrom,
  assertTransition,
  transitionError,
} from './bulk-job-state'
import { BulkWaveControl } from './bulk-wave-control'
import { insertSkippingDuplicates } from './insert-new'

export const BULK_JOBS_QUEUE = 'bulk-jobs'
export const MATERIALIZE_JOB = 'materialize'

export const DRAFT_TTL_MS = 24 * 60 * 60 * 1000
// Rows are kept this long after the job ends
export const ROWS_KEPT_AFTER_END_MS = 7 * 24 * 60 * 60 * 1000
// Upper bound for rows of a job still sending, past its scheduled time
const ROWS_KEPT_WHILE_RUNNING_MS = 30 * 24 * 60 * 60 * 1000
export const MAX_LIST_LIMIT = 50
const DEFAULT_LIST_LIMIT = 10

export type CreateBulkJobInput = {
  deviceId?: string
  simSlotIndex?: number
  simSubscriptionId?: number | string
  messageTemplate?: string
  scheduledAt?: string
}

type BatchCounts = Partial<
  Pick<
    SMSBatch,
    | 'status'
    | 'pendingCount'
    | 'dispatchedCount'
    | 'sentCount'
    | 'deliveredCount'
    | 'failureCount'
    | 'unknownCount'
    | 'cancelledCount'
    | 'completedAt'
  >
> & { _id?: Types.ObjectId }

function badRequest(message: string): never {
  throw new HttpException({ message }, HttpStatus.BAD_REQUEST)
}

function notFound(): never {
  throw new HttpException(
    { message: BULK_JOB_ERRORS.notFound },
    HttpStatus.NOT_FOUND,
  )
}

function conflict(message: string): never {
  throw new HttpException({ message }, HttpStatus.CONFLICT)
}

/** A future time from an ISO 8601 string, undefined when absent. */
export function parseScheduledAt(
  value: unknown,
  now = Date.now(),
): Date | undefined {
  if (value == null || value === '') return undefined
  const date = typeof value === 'string' ? new Date(value) : new Date(NaN)
  if (isNaN(date.getTime())) {
    badRequest(
      'Invalid scheduledAt format. Must be a valid ISO 8601 date string.',
    )
  }
  if (date.getTime() < now) badRequest('scheduledAt must be a future date')
  return date
}

/** Counts for the API, from the job and its batch. */
export function presentBulkJob(
  job: any,
  batch?: BatchCounts | null,
  detail = false,
) {
  const b = batch ?? {}
  const pending = (b.pendingCount ?? 0) + (b.dispatchedCount ?? 0)
  const notQueued = Math.max(0, (job.validRows ?? 0) - (job.queuedRows ?? 0))
  const active = ACTIVE_STATUSES.includes(job.status)
  return {
    id: String(job._id),
    status: job.status,
    deviceId: job.device ? String(job.device) : undefined,
    totalRows: job.totalRows ?? 0,
    validRows: job.validRows ?? 0,
    duplicateRows: job.duplicateRows ?? 0,
    invalidRows: job.invalidRows ?? 0,
    queuedCount: pending + (active ? notQueued : 0),
    sentCount: b.sentCount ?? 0,
    deliveredCount: b.deliveredCount ?? 0,
    failedCount:
      (b.failureCount ?? 0) + (job.status === 'failed' ? notQueued : 0),
    unknownCount: b.unknownCount ?? 0,
    cancelledCount:
      (b.cancelledCount ?? 0) + (job.status === 'cancelled' ? notQueued : 0),
    createdAt: job.createdAt,
    scheduledAt: job.scheduledAt ?? null,
    startedAt: job.startedAt ?? null,
    pausedAt: job.pausedAt ?? null,
    completedAt: job.completedAt ?? null,
    cancelledAt: job.cancelledAt ?? null,
    smsBatchId: job.smsBatch ? String(job.smsBatch) : null,
    error: job.error ?? null,
    ...(detail && {
      messageTemplate: job.messageTemplate,
      unknownVariables: unknownVariables(job.messageTemplate, job.variables),
    }),
  }
}

@Injectable()
export class BulkJobsService {
  private readonly logger = new Logger(BulkJobsService.name)

  constructor(
    @InjectModel(BulkJob.name) private bulkJobModel: Model<BulkJob>,
    @InjectModel(BulkJobRow.name) private bulkJobRowModel: Model<BulkJobRow>,
    @InjectModel(Device.name) private deviceModel: Model<DeviceDocument>,
    @InjectModel(SMSBatch.name) private smsBatchModel: Model<SMSBatch>,
    @InjectQueue(BULK_JOBS_QUEUE) private bulkJobsQueue: Queue,
    private gatewayService: GatewayService,
    private billingService: BillingService,
    private batchStatus: SmsBatchStatusService,
    private bulkWaves: BulkWaveControl,
  ) {}

  async create(
    user: any,
    input: CreateBulkJobInput,
    details: BatchRequestDetails,
  ) {
    const template = input?.messageTemplate
    if (typeof template !== 'string' || !template.trim()) {
      badRequest('messageTemplate is required')
    }
    // The text outside the variables alone must fit in one message
    const fixedBytes = messageByteLength(renderTemplate(template, {}))
    if (fixedBytes > MAX_MESSAGE_BYTES) {
      badRequest(messageTooLongError(fixedBytes, 'messageTemplate'))
    }
    const scheduledAt = parseScheduledAt(input.scheduledAt)

    const device = await this.gatewayService.resolveSenderDevice(
      user,
      input.deviceId,
    )
    if (!device?.enabled) badRequest('Device does not exist or is not enabled')
    const sim = resolveSimRequest(device, input as any)
    if (sim.ok === false) badRequest(sim.error)

    const job = await this.bulkJobModel.create({
      user: user._id,
      device: device._id,
      ...(input.simSlotIndex != null
        ? { simSlotIndex: input.simSlotIndex }
        : sim.stored.simSubscriptionId != null && {
            simSubscriptionId: sim.stored.simSubscriptionId,
          }),
      messageTemplate: template,
      ...(scheduledAt && { scheduledAt }),
      status: 'draft',
      expireAt: new Date(Date.now() + DRAFT_TTL_MS),
      ...details,
    })
    return { id: String(job._id), status: job.status }
  }

  async addRows(user: any, id: string, rows: unknown) {
    if (
      !Array.isArray(rows) ||
      rows.length === 0 ||
      rows.length > MAX_ROWS_PER_CALL
    ) {
      badRequest(`rows must hold 1 to ${MAX_ROWS_PER_CALL} rows`)
    }
    const job = await this.findOwn(user, id)
    assertTransition('rows', job.status)

    const device = await this.deviceModel
      .findOne({ _id: job.device }, { simInfo: 1 })
      .lean()
    const prepared = prepareRows(rows, {
      template: job.messageTemplate,
      countryIso: simCountryIso(device as any, {
        simSlotIndex: job.simSlotIndex,
        simSubscriptionId: job.simSubscriptionId,
      }),
    })

    const insertedIds: Types.ObjectId[] = []
    let duplicates = prepared.duplicates
    if (prepared.rows.length > 0) {
      const documents = prepared.rows.map((row) => ({
        _id: new Types.ObjectId(),
        job: job._id,
        phone: row.phone,
        contactNumber: row.contactNumber,
        vars: row.vars,
        expireAt: job.expireAt,
      }))
      const rejected = await insertSkippingDuplicates(
        this.bulkJobRowModel,
        documents,
      )
      duplicates += rejected.size
      for (const doc of documents) {
        if (!rejected.has(String(doc._id))) insertedIds.push(doc._id)
      }
    }

    const updated: any = await this.bulkJobModel.findOneAndUpdate(
      { _id: job._id, status: 'draft' },
      {
        $inc: {
          totalRows: rows.length,
          validRows: insertedIds.length,
          duplicateRows: duplicates,
          invalidRows: prepared.invalid.length,
        },
        ...(prepared.seenVariables.length > 0 && {
          $addToSet: { variables: { $each: prepared.seenVariables } },
        }),
      },
      { returnDocument: 'after' },
    )
    if (!updated) {
      // Started or cancelled meanwhile: these rows are not part of it
      await this.bulkJobRowModel.deleteMany({ _id: { $in: insertedIds } })
      conflict(BULK_JOB_ERRORS.notDraft)
    }

    return {
      accepted: insertedIds.length,
      duplicates,
      invalid: prepared.invalid,
      totalRows: updated.totalRows,
    }
  }

  async start(user: any, id: string) {
    const job: any = await this.bulkJobModel
      .findOne(
        this.ownFilter(user, id),
        '+source +client +clientVersion +apiKey',
      )
      .lean()
    if (!job) notFound()
    assertTransition('start', job.status)
    if (!job.validRows) badRequest(BULK_JOB_ERRORS.noValidRows)
    if (job.scheduledAt && job.scheduledAt.getTime() < Date.now()) {
      badRequest('scheduledAt must be a future date')
    }

    const device = await this.deviceModel.findById(job.device)
    if (!device?.enabled) badRequest('Device does not exist or is not enabled')
    const sim = resolveSimRequest(
      device as any,
      {
        simSlotIndex: job.simSlotIndex,
        simSubscriptionId: job.simSubscriptionId,
      } as any,
    )
    if (sim.ok === false) badRequest(sim.error)

    await this.billingService.canPerformAction(
      String(user._id),
      'bulk_send_sms',
      job.validRows,
    )

    const firstRows = await this.bulkJobRowModel
      .find({ job: job._id }, { phone: 1 }, { sort: { _id: 1 }, limit: 3 })
      .lean()
    const batch = await this.smsBatchModel.create({
      user: job.user,
      device: job.device,
      message: job.messageTemplate,
      recipientCount: job.validRows,
      recipientPreview: this.gatewayService.getRecipientsPreview(
        firstRows.map((row) => row.phone),
        job.validRows,
      ),
      status: 'processing',
      metadata: { bulkJob: job._id },
      ...(job.source && { source: job.source }),
      ...(job.client && { client: job.client }),
      ...(job.clientVersion && { clientVersion: job.clientVersion }),
      ...(job.apiKey && { apiKey: job.apiKey }),
    })

    const now = new Date()
    const started = await this.bulkJobModel.findOneAndUpdate(
      { _id: job._id, status: 'draft', expireAt: { $gt: now } },
      {
        $set: { status: 'queued', startedAt: now, smsBatch: batch._id },
        $unset: { expireAt: 1 },
      },
      { returnDocument: 'after' },
    )
    if (!started) {
      await this.smsBatchModel.deleteOne({ _id: batch._id })
      const current = await this.bulkJobModel
        .findOne({ _id: job._id }, { status: 1 })
        .lean()
      if (!current) notFound()
      conflict(
        transitionError('start', current.status) ?? BULK_JOB_ERRORS.notDraft,
      )
    }

    const runUntil = Math.max(now.getTime(), job.scheduledAt?.getTime() ?? 0)
    await this.bulkJobRowModel.updateMany(
      { job: job._id },
      { $set: { expireAt: new Date(runUntil + ROWS_KEPT_WHILE_RUNNING_MS) } },
    )

    try {
      await this.enqueueChunk(String(job._id))
    } catch (error) {
      await this.fail(job._id, `Failed to queue the job: ${error?.message}`)
      throw new HttpException(
        { message: 'Failed to queue the job' },
        HttpStatus.INTERNAL_SERVER_ERROR,
      )
    }

    return {
      id: String(job._id),
      status: 'queued',
      smsBatchId: String(batch._id),
    }
  }

  async list(user: any, limitInput: unknown) {
    const parsed = Number.parseInt(String(limitInput ?? ''), 10)
    const limit =
      Number.isInteger(parsed) && parsed > 0
        ? Math.min(parsed, MAX_LIST_LIMIT)
        : DEFAULT_LIST_LIMIT
    const jobs = await this.bulkJobModel
      .find({ user: user._id, status: { $ne: 'draft' } }, null, {
        sort: { createdAt: -1 },
        limit,
      })
      .lean()
    const batches = await this.batchesOf(jobs)
    const settled = await this.settle(jobs, batches)
    return {
      data: settled.map((job) =>
        presentBulkJob(job, batches.get(String(job.smsBatch))),
      ),
    }
  }

  async get(user: any, id: string) {
    const job = await this.findOwn(user, id)
    return { data: await this.present(job) }
  }

  async pause(user: any, id: string) {
    const job = await this.transition(user, id, 'pause', (current, now) =>
      current.status === 'paused'
        ? null
        : {
            $set: {
              status: 'paused',
              pausedAt: now,
              statusBeforePause: current.status,
            },
          },
    )
    return { data: await this.present(job) }
  }

  async resume(user: any, id: string) {
    const job = await this.transition(user, id, 'resume', (current, now) => ({
      $set: { status: current.statusBeforePause ?? 'running' },
      $inc: {
        pausedTotalMs: Math.max(
          0,
          now.getTime() - new Date(current.pausedAt ?? now).getTime(),
        ),
      },
      $unset: { pausedAt: 1, statusBeforePause: 1 },
    }))
    return { data: await this.present(job) }
  }

  async cancel(user: any, id: string) {
    const now = new Date()
    const job = await this.transition(user, id, 'cancel', () => ({
      $set: { status: 'cancelled', cancelledAt: now, completedAt: now },
      $unset: { pausedAt: 1, statusBeforePause: 1 },
    }))
    if (job.smsBatch) {
      await this.bulkWaves.cancelRows({ smsBatch: job.smsBatch }, now)
      await this.batchStatus.recompute([job.smsBatch as Types.ObjectId])
    }
    await this.keepRowsUntil(job._id, now)
    return { data: await this.present(job) }
  }

  /** Marks started jobs whose messages all finished as completed. */
  async settleRunning(limit = 200): Promise<number> {
    const jobs = await this.bulkJobModel
      .find(
        {
          status: { $in: ['queued', 'running'] },
          materializedAt: { $exists: true },
        },
        null,
        { limit },
      )
      .lean()
    const settled = await this.settle(jobs, await this.batchesOf(jobs))
    return settled.filter((job) => job.status === 'completed').length
  }

  async enqueueChunk(jobId: string, afterRow?: string) {
    await this.bulkJobsQueue.add(
      MATERIALIZE_JOB,
      { jobId },
      {
        // One queue job per chunk; a repeated add of the same chunk is ignored
        jobId: `${jobId}:${afterRow ?? 'first'}`,
        attempts: 3,
        backoff: { type: 'exponential', delay: 5_000 },
        removeOnComplete: true,
        removeOnFail: { age: 7 * 24 * 3600 },
      },
    )
  }

  async fail(jobId: Types.ObjectId | string, error: string) {
    const now = new Date()
    const job: any = await this.bulkJobModel.findOneAndUpdate(
      { _id: jobId, status: { $in: allowedFrom('cancel') } } as any,
      { $set: { status: 'failed', error, completedAt: now } },
      { returnDocument: 'after' },
    )
    if (!job) return
    if (job.smsBatch) {
      await this.smsBatchModel.updateOne(
        { _id: job.smsBatch },
        { $set: { error } },
      )
      await this.batchStatus.refresh([job.smsBatch])
    }
    await this.keepRowsUntil(job._id, now)
  }

  async keepRowsUntil(jobId: Types.ObjectId | string, endedAt: Date) {
    await this.bulkJobRowModel.updateMany(
      { job: jobId },
      {
        $set: {
          expireAt: new Date(endedAt.getTime() + ROWS_KEPT_AFTER_END_MS),
        },
      },
    )
  }

  private ownFilter(user: any, id: string) {
    if (!Types.ObjectId.isValid(id)) notFound()
    return { _id: new Types.ObjectId(id), user: user._id }
  }

  private async findOwn(user: any, id: string) {
    const job = await this.bulkJobModel.findOne(this.ownFilter(user, id)).lean()
    if (!job) notFound()
    return job
  }

  // Applies an action to a job in a status that allows it. The update is
  // built from the status read, and written only if that status still holds,
  // so two calls at once cannot both apply. A null update changes nothing.
  private async transition(
    user: any,
    id: string,
    action: 'pause' | 'resume' | 'cancel',
    build: (current: any, now: Date) => Record<string, any> | null,
  ) {
    const filter = this.ownFilter(user, id)
    const current: any = await this.bulkJobModel.findOne(filter).lean()
    if (!current) notFound()
    assertTransition(action, current.status)
    const now = new Date()
    const update = build(current, now)
    if (!update) return current
    const updated: any = await this.bulkJobModel
      .findOneAndUpdate(
        {
          ...filter,
          status: current.status,
          ...(action === 'resume' && { pausedAt: current.pausedAt }),
        },
        update,
        { returnDocument: 'after' },
      )
      .lean()
    if (updated) return updated
    // Another call changed the job between the read and the write
    const latest: any = await this.bulkJobModel
      .findOne(filter, { status: 1 })
      .lean()
    conflict(
      transitionError(action, latest?.status ?? current.status) ??
        BULK_JOB_ERRORS.finished,
    )
  }

  private async present(job: any) {
    const batches = await this.batchesOf([job])
    const [settled] = await this.settle([job], batches)
    return presentBulkJob(settled, batches.get(String(settled.smsBatch)), true)
  }

  private async batchesOf(jobs: any[]): Promise<Map<string, BatchCounts>> {
    const ids = jobs.map((job) => job.smsBatch).filter(Boolean)
    if (ids.length === 0) return new Map()
    const batches = await this.smsBatchModel
      .find(
        { _id: { $in: ids } },
        {
          status: 1,
          pendingCount: 1,
          dispatchedCount: 1,
          sentCount: 1,
          deliveredCount: 1,
          failureCount: 1,
          unknownCount: 1,
          cancelledCount: 1,
          completedAt: 1,
        },
      )
      .lean<BatchCounts[]>()
    return new Map(batches.map((batch) => [String(batch._id), batch]))
  }

  // A started job is complete once every row is a message and its batch
  // has nothing pending or dispatched
  private async settle(jobs: any[], batches: Map<string, BatchCounts>) {
    return Promise.all(
      jobs.map(async (job) => {
        const batch = batches.get(String(job.smsBatch))
        const done =
          ['queued', 'running'].includes(job.status) &&
          job.materializedAt &&
          batch &&
          batch.status !== 'processing' &&
          (batch.pendingCount ?? 0) + (batch.dispatchedCount ?? 0) === 0
        if (!done) return job
        const completedAt = batch.completedAt ?? new Date()
        try {
          const updated = await this.bulkJobModel
            .findOneAndUpdate(
              { _id: job._id, status: { $in: ['queued', 'running'] } },
              { $set: { status: 'completed', completedAt } },
              { returnDocument: 'after' },
            )
            .lean()
          if (!updated) return job
          await this.keepRowsUntil(job._id, new Date())
          return updated
        } catch (error) {
          this.logger.warn(
            `Bulk job ${job._id} completion failed: ${error?.message}`,
          )
          return job
        }
      }),
    )
  }
}
