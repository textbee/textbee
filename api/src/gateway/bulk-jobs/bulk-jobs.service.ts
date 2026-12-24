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
import { MAX_ROWS_PER_CALL, prepareRows, rowVarsError } from './bulk-job-rows'
import {
  MAX_TEMPLATE_VARIABLES,
  requiredVariables,
  templateVariables,
} from './bulk-template'
import {
  ACTIVE_STATUSES,
  BULK_JOB_ERRORS,
  BULK_JOB_STATUSES,
  BulkJobStatus,
  allowedFrom,
  assertTransition,
  transitionError,
} from './bulk-job-state'
import { BulkWaveControl } from './bulk-wave-control'
import { insertSkippingDuplicates } from './insert-new'
import { BULK_JOBS_QUEUE, enqueueChunk, enqueueUnpark } from './bulk-jobs.queue'

export { BULK_JOBS_QUEUE, MATERIALIZE_JOB } from './bulk-jobs.queue'

export const DEVICE_GONE = 'The device is no longer on this account'
export const ROWS_GONE =
  'The recipient list of this job is no longer stored. Start a new bulk send for the recipients that were not sent.'
// Rows one job may hold when the plan sets no bulk limit
export const MAX_JOB_ROWS = 100_000
// Rows calls one job may take: 100,000 rows at 5,000 a call is 20
export const MAX_ROW_CALLS = 1000
// A started job with no chunk progress this long gets its chunk queued again
export const STALLED_AFTER_MS = 10 * 60 * 1000
// A rows call lock this old is from a call that stopped. Far above any
// request time, so a slow call keeps its lock.
export const ROWS_LOCK_STALE_MS = 5 * 60 * 1000

export const DRAFT_TTL_MS = 24 * 60 * 60 * 1000
// Rows are kept this long after the job ends
export const ROWS_KEPT_AFTER_END_MS = 7 * 24 * 60 * 60 * 1000
// Upper bound for rows of a job still sending, past its scheduled time
export const MAX_LIST_LIMIT = 100
const DEFAULT_LIST_LIMIT = 10
// Highest page a client can ask for, so skip stays far inside what MongoDB takes
export const MAX_LIST_PAGE = 10_000

export type CreateBulkJobInput = {
  deviceId?: string
  simSlotIndex?: number
  simSubscriptionId?: number | string
  messageTemplate?: string
  scheduledAt?: string
  strictVariables?: boolean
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

function capMessage(cap: number) {
  const most = `A bulk send holds at most ${cap.toLocaleString('en-US')} recipients`
  return cap === MAX_JOB_ROWS ? `${most}.` : `${most} on your plan.`
}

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
  const active = ACTIVE_STATUSES.includes(job.status)
  // Rows that never became messages. An ended job counts them from its
  // messages, so a chunk cut short is never counted twice.
  const stored =
    pending +
    (b.sentCount ?? 0) +
    (b.deliveredCount ?? 0) +
    (b.failureCount ?? 0) +
    (b.unknownCount ?? 0) +
    (b.cancelledCount ?? 0)
  const notQueued = Math.max(
    0,
    (job.validRows ?? 0) - (active ? (job.queuedRows ?? 0) : stored),
  )
  // Batch counts of a large job update up to 10 s late. Whatever has no result
  // yet is still queued, so a lagging count never shows as 0.
  const unresolved = Math.max(
    0,
    (job.validRows ?? 0) -
      (b.sentCount ?? 0) -
      (b.deliveredCount ?? 0) -
      (b.failureCount ?? 0) -
      (b.unknownCount ?? 0) -
      (b.cancelledCount ?? 0),
  )
  // A message that never reached the device is cancelled, also for a
  // failed job, and is not billed
  const ended = job.status === 'cancelled' || job.status === 'failed'
  return {
    id: String(job._id),
    status: job.status,
    deviceId: job.device ? String(job.device) : undefined,
    totalRows: job.totalRows ?? 0,
    validRows: job.validRows ?? 0,
    duplicateRows: job.duplicateRows ?? 0,
    invalidRows: job.invalidRows ?? 0,
    queuedCount: active ? Math.max(pending + notQueued, unresolved) : pending,
    sentCount: b.sentCount ?? 0,
    deliveredCount: b.deliveredCount ?? 0,
    failedCount: b.failureCount ?? 0,
    unknownCount: b.unknownCount ?? 0,
    cancelledCount: (b.cancelledCount ?? 0) + (ended ? notQueued : 0),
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
      unknownVariables: job.unknownVariables ?? [],
      strictVariables: job.strictVariables === true,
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
    // Only text: an object with a length of its own never reaches a loop
    const template =
      typeof input?.messageTemplate === 'string' ? input.messageTemplate : ''
    if (!template.trim()) badRequest('messageTemplate is required')
    const templateBytes = messageByteLength(template)
    if (templateBytes > MAX_MESSAGE_BYTES) {
      badRequest(messageTooLongError(templateBytes, 'messageTemplate'))
    }
    const variables = templateVariables(template)
    if (variables.length > MAX_TEMPLATE_VARIABLES) {
      badRequest(
        `messageTemplate has ${variables.length} variables. The limit is ${MAX_TEMPLATE_VARIABLES}.`,
      )
    }
    const scheduledAt = parseScheduledAt(input.scheduledAt)
    const strict = input.strictVariables
    if (strict != null && typeof strict !== 'boolean') {
      badRequest('strictVariables must be true or false')
    }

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
      // A variable with a default is never unknown
      unknownVariables: requiredVariables(template),
      ...(strict && { strictVariables: true }),
      ...(scheduledAt && { scheduledAt }),
      status: 'draft',
      // Set here: the rows call filter compares it
      validRows: 0,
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
    // Only the template's variables: other columns are not kept
    const varsError = rowVarsError(
      rows,
      templateVariables(job.messageTemplate ?? ''),
    )
    if (varsError) badRequest(varsError)
    if ((job.rowCalls?.length ?? 0) >= MAX_ROW_CALLS) {
      badRequest(
        `A job takes at most ${MAX_ROW_CALLS} rows calls. Send up to ${MAX_ROWS_PER_CALL} rows a call.`,
      )
    }
    const cap = await this.rowCap(user)

    // One rows call at a time per job, so a call never counts rows another
    // call has stored but not counted yet. A call that stopped holds the
    // lock until it is stale.
    const call = new Types.ObjectId()
    const locked: any = await this.bulkJobModel
      .findOneAndUpdate(
        {
          _id: job._id,
          status: 'draft',
          $or: [
            { rowsLock: { $exists: false } },
            {
              rowsLock: {
                $lt: Types.ObjectId.createFromTime(
                  Math.floor((Date.now() - ROWS_LOCK_STALE_MS) / 1000),
                ),
              },
            },
          ],
        },
        { $set: { rowsLock: call } },
        { returnDocument: 'after' },
      )
      .lean()
    if (!locked) {
      const current: any = await this.bulkJobModel
        .findOne({ _id: job._id }, { status: 1 })
        .lean()
      conflict(
        current?.status === 'draft'
          ? BULK_JOB_ERRORS.rowsBusy
          : BULK_JOB_ERRORS.notDraft,
      )
    }
    try {
      return await this.addLockedRows(locked, rows, call, cap)
    } finally {
      await this.bulkJobModel
        .updateOne(
          { _id: job._id, rowsLock: call },
          { $unset: { rowsLock: 1 } },
        )
        .catch(() => undefined)
    }
  }

  private async addLockedRows(
    job: any,
    rows: unknown[],
    call: Types.ObjectId,
    cap: number,
  ) {
    const device = await this.deviceModel
      .findOne({ _id: job.device }, { simInfo: 1 })
      .lean()
    const prepared = prepareRows(rows, {
      template: job.messageTemplate,
      strict: job.strictVariables === true,
      countryIso: simCountryIso(device as any, {
        simSlotIndex: job.simSlotIndex,
        simSubscriptionId: job.simSubscriptionId,
      }),
    })

    // Numbers the job already holds. A stored row of a call that was never
    // counted is left from a call that failed: it goes, so this call can
    // store that recipient.
    const counted = new Set((job.rowCalls ?? []).map(String))
    const stored: any[] =
      prepared.rows.length === 0
        ? []
        : await this.bulkJobRowModel
            .find(
              {
                job: job._id,
                contactNumber: {
                  $in: prepared.rows.map((row) => row.contactNumber),
                },
              },
              { contactNumber: 1, call: 1 },
            )
            .lean()
    const leftOver = stored.filter((row) => !counted.has(String(row.call)))
    if (leftOver.length > 0) {
      await this.bulkJobRowModel.deleteMany({
        _id: { $in: leftOver.map((row) => row._id) },
      })
    }
    const held = new Set(
      stored
        .filter((row) => counted.has(String(row.call)))
        .map((row) => row.contactNumber),
    )
    const fresh = prepared.rows.filter((row) => !held.has(row.contactNumber))
    // Only new recipients count against the cap, so a repeated call passes
    if ((job.validRows ?? 0) + fresh.length > cap) badRequest(capMessage(cap))

    const insertedIds: Types.ObjectId[] = []
    let duplicates = prepared.duplicates + prepared.rows.length - fresh.length
    // A call that lost its lock stores nothing another call could count
    // as a duplicate
    const owner = await this.bulkJobModel
      .findOne({ _id: job._id, rowsLock: call }, { _id: 1 })
      .lean()
    if (!owner) conflict(BULK_JOB_ERRORS.rowsBusy)
    if (fresh.length > 0) {
      const documents = fresh.map((row) => ({
        _id: new Types.ObjectId(),
        job: job._id,
        call,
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

    // Counted only while the job is a draft with room for the rows and this
    // call holds the lock. The call id makes these rows sendable; rows of a
    // call not counted never are.
    const updated: any = await this.bulkJobModel.findOneAndUpdate(
      {
        _id: job._id,
        status: 'draft',
        rowsLock: call,
        validRows: { $lte: cap - insertedIds.length },
      },
      {
        $inc: {
          totalRows: rows.length,
          validRows: insertedIds.length,
          duplicateRows: duplicates,
          invalidRows: prepared.invalid.length,
        },
        $push: { rowCalls: call },
        ...(prepared.seenVariables.length > 0 && {
          $addToSet: { variables: { $each: prepared.seenVariables } },
          $pull: { unknownVariables: { $in: prepared.seenVariables } },
        }),
      },
      { returnDocument: 'after' },
    )
    if (!updated) {
      await this.bulkJobRowModel.deleteMany({ call })
      const current: any = await this.bulkJobModel
        .findOne({ _id: job._id }, { status: 1, rowsLock: 1 })
        .lean()
      if (current?.status !== 'draft') {
        // Started or cancelled meanwhile: these rows are not part of it
        conflict(BULK_JOB_ERRORS.notDraft)
      }
      if (String(current.rowsLock) !== String(call)) {
        conflict(BULK_JOB_ERRORS.rowsBusy)
      }
      badRequest(capMessage(cap))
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

    // Only a device still on the job's account sends for it
    const device = await this.deviceModel.findOne({
      _id: job.device,
      user: job.user,
    })
    if (!device) {
      await this.fail(job._id, DEVICE_GONE)
      badRequest(DEVICE_GONE)
    }
    if (!device.enabled) badRequest('Device does not exist or is not enabled')
    const sim = resolveSimRequest(
      device as any,
      {
        simSlotIndex: job.simSlotIndex,
        simSubscriptionId: job.simSubscriptionId,
      } as any,
    )
    if (sim.ok === false) badRequest(sim.error)

    // Rows other started jobs have yet to turn into messages are not
    // counted as usage yet, so they are reserved here
    const others: any[] = await this.bulkJobModel
      .find(
        {
          user: job.user,
          _id: { $ne: job._id },
          status: { $in: ['queued', 'running', 'paused'] },
          materializedAt: { $exists: false },
        },
        { validRows: 1, queuedRows: 1 },
      )
      .lean()
    const reserved = others.reduce(
      (sum, other) =>
        sum + Math.max(0, (other.validRows ?? 0) - (other.queuedRows ?? 0)),
      0,
    )
    await this.billingService.canPerformAction(
      String(user._id),
      'bulk_send_sms',
      job.validRows,
      reserved,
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
    // validRows in the filter: a rows call counted after the plan check
    // makes this fail, so the job never sends more than was checked
    const started = await this.bulkJobModel.findOneAndUpdate(
      {
        _id: job._id,
        status: 'draft',
        validRows: job.validRows,
        expireAt: { $gt: now },
      },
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
        transitionError('start', current.status) ?? BULK_JOB_ERRORS.rowsChanged,
      )
    }

    // Rows of an active job never expire: a paused job keeps them. The end
    // of materialization and every end set the 7 day expiry. The first
    // chunk repeats this unset in case it fails here.
    try {
      await this.bulkJobRowModel.updateMany(
        { job: job._id },
        { $unset: { expireAt: 1 } },
      )
    } catch (error) {
      this.logger.warn(
        `Bulk job ${job._id} row expiry not removed: ${error?.message}`,
      )
    }

    try {
      await this.enqueueChunk(String(job._id), 0)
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

  async list(
    user: any,
    query: { limit?: unknown; page?: unknown; status?: unknown } = {},
  ) {
    const parsed = Number.parseInt(String(query.limit ?? ''), 10)
    const limit =
      Number.isInteger(parsed) && parsed > 0
        ? Math.min(parsed, MAX_LIST_LIMIT)
        : DEFAULT_LIST_LIMIT
    // Only a whole positive number is a page; anything else means page 1
    const pageText = String(query.page ?? '')
    const page = /^\d+$/.test(pageText) && Number(pageText) > 0 ? Number(pageText) : 1
    if (page > MAX_LIST_PAGE) {
      badRequest(`page must be at most ${MAX_LIST_PAGE}`)
    }
    let status: BulkJobStatus | undefined
    if (query.status !== undefined && query.status !== '') {
      // Take the constant from the list, never the request text
      status = BULK_JOB_STATUSES.find(
        (known) => known !== 'draft' && known === query.status,
      )
      if (!status) {
        badRequest(
          `status must be one of: ${BULK_JOB_STATUSES.filter((s) => s !== 'draft').join(', ')}`,
        )
      }
    }
    // Drafts are never listed
    const filter: Record<string, unknown> = {
      user: user._id,
      status: status ?? { $ne: 'draft' },
    }
    const [jobs, total] = await Promise.all([
      this.bulkJobModel
        .find(filter, null, {
          sort: { createdAt: -1 },
          skip: (page - 1) * limit,
          limit,
        })
        .lean(),
      this.bulkJobModel.countDocuments(filter),
    ])
    const batches = await this.batchesOf(jobs)
    const settled = await this.settle(jobs, batches)
    return {
      data: settled.map((job) =>
        presentBulkJob(job, batches.get(String(job.smsBatch))),
      ),
      meta: { page, limit, total, totalPages: Math.ceil(total / limit) },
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
    if (job.smsBatch) {
      // A claim that meets one of them parks it too, so the pause holds anyway
      await this.bulkWaves
        .parkLeft(job._id, job.smsBatch)
        .catch((error) =>
          this.logger.warn(`Bulk job ${job._id} messages not parked: ${error?.message}`),
        )
    }
    return { data: await this.present(job) }
  }

  async resume(user: any, id: string) {
    // A new chain: chunks of the old one stop when they see it
    const job = await this.transition(user, id, 'resume', (current) => ({
      $set: { status: current.statusBeforePause ?? 'running' },
      $unset: { pausedAt: 1, statusBeforePause: 1 },
      $inc: { chain: 1 },
    }))
    // The chunk chain stopped at the pause, and waves that came up while
    // paused parked their messages: start both again
    if (!job.materializedAt) {
      await this.enqueueChunk(
        String(job._id),
        job.chain ?? 0,
        job.cursor && String(job.cursor),
      )
    }
    await this.enqueueUnpark(String(job._id), `resume-${Date.now()}`)
    return { data: await this.present(job) }
  }

  async cancel(user: any, id: string) {
    const now = new Date()
    const job = await this.transition(user, id, 'cancel', () => ({
      // Kept until the stall sweep ended the unsent rows too
      $set: {
        status: 'cancelled',
        cancelledAt: now,
        completedAt: now,
        hasParked: true,
      },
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
    let completed = 0
    let after: Types.ObjectId | undefined
    // Every page, so jobs still sending never hide finished ones
    for (;;) {
      const jobs = await this.bulkJobModel
        .find(
          {
            status: { $in: ['queued', 'running'] },
            materializedAt: { $exists: true },
            ...(after && { _id: { $gt: after } }),
          },
          null,
          { limit, sort: { _id: 1 } },
        )
        .lean()
      if (jobs.length === 0) break
      const settled = await this.settle(jobs, await this.batchesOf(jobs))
      completed += settled.filter((job) => job.status === 'completed').length
      if (jobs.length < limit) break
      after = jobs[jobs.length - 1]._id as Types.ObjectId
    }
    return completed
  }

  async enqueueChunk(jobId: string, chain: number, afterRow?: string) {
    await enqueueChunk(this.bulkJobsQueue, jobId, chain, afterRow)
  }

  async enqueueUnpark(jobId: string, key: string) {
    await enqueueUnpark(this.bulkJobsQueue, jobId, key)
  }

  /**
   * Queues work again for started jobs that stopped moving: the next chunk of
   * a job whose chunk chain was lost, and the parked messages of a job that
   * is no longer paused. Reads job documents only, oldest first, a page at a
   * time. The chunk's queue job id and the cursor keep a repeat harmless.
   */
  async recoverStalled(pageSize = 200): Promise<number> {
    const idleSince = new Date(Date.now() - STALLED_AFTER_MS)
    const sending = {
      status: { $in: ['queued', 'running'] },
      updatedAt: { $lt: idleSince },
    }
    let recovered = 0
    await this.eachPage(
      { ...sending, materializedAt: { $exists: false } },
      pageSize,
      async (job) => {
        await this.enqueueChunk(
          String(job._id),
          job.chain ?? 0,
          job.cursor && String(job.cursor),
        )
        recovered++
      },
    )
    await this.eachPage(
      { ...sending, hasParked: true },
      pageSize,
      async (job) => {
        await this.enqueueUnpark(String(job._id), `recover-${Date.now()}`)
        recovered++
      },
    )
    // A cancel or failure whose sweep failed left parked rows with no wave.
    // Each run ends one page; the flag goes once the rows are ended.
    const ended: any[] = await this.bulkJobModel
      .find(
        {
          status: { $in: ['cancelled', 'failed'] },
          hasParked: true,
          updatedAt: { $lt: idleSince },
        },
        { status: 1, smsBatch: 1, error: 1, cancelledAt: 1, completedAt: 1 },
        { sort: { updatedAt: 1 }, limit: pageSize },
      )
      .lean()
    for (const job of ended) {
      try {
        await this.endUnsent(job)
        await this.keepRowsUntil(job._id, job.completedAt ?? new Date())
        await this.bulkJobModel.updateOne(
          { _id: job._id },
          { $unset: { hasParked: 1 } },
        )
        recovered++
      } catch (error) {
        this.logger.warn(
          `Bulk job ${job._id} cleanup failed: ${error?.message}`,
        )
        // Moves it to the end of the queue, so it does not hold the page
        await this.bulkJobModel
          .updateOne({ _id: job._id }, { $set: { hasParked: true } })
          .catch(() => undefined)
      }
    }
    return recovered
  }

  private async eachPage(
    filter: Record<string, unknown>,
    pageSize: number,
    visit: (job: any) => Promise<void>,
  ) {
    for (let skip = 0; ; skip += pageSize) {
      const page: any[] = await this.bulkJobModel
        .find(
          filter,
          { cursor: 1, chain: 1 },
          {
            sort: { updatedAt: 1 },
            skip,
            limit: pageSize,
          },
        )
        .lean()
      for (const job of page) await visit(job)
      if (page.length < pageSize) return
    }
  }

  /**
   * Fails an active job. only names the chunk that failed: once a resume
   * started a new chain, or the cursor moved on, an old chunk fails nothing.
   */
  async fail(
    jobId: Types.ObjectId | string,
    error: string,
    only?: { chain?: number; after?: string },
  ) {
    const now = new Date()
    const current: Record<string, unknown> = {}
    if (only?.chain !== undefined) {
      current.$or = [
        { chain: only.chain },
        ...(only.chain === 0 ? [{ chain: { $exists: false } }] : []),
      ]
    }
    if (only?.after !== undefined) {
      current.cursor =
        only.after === 'first'
          ? { $exists: false }
          : new Types.ObjectId(only.after)
    }
    const job: any = await this.bulkJobModel.findOneAndUpdate(
      {
        _id: jobId,
        status: { $in: allowedFrom('cancel') },
        ...current,
      } as any,
      { $set: { status: 'failed', error, completedAt: now, hasParked: true } },
      { returnDocument: 'after' },
    )
    if (!job) return
    if (job.smsBatch) {
      await this.smsBatchModel.updateOne(
        { _id: job.smsBatch },
        { $set: { error } },
      )
      // Nothing more goes out for a failed job. Unsent rows never reached
      // the device: cancelled, so not billed, with the job's error.
      await this.bulkWaves.cancelRows({ smsBatch: job.smsBatch }, now, error)
      await this.batchStatus.refresh([job.smsBatch])
    }
    await this.keepRowsUntil(job._id, now)
  }

  /**
   * Ends the messages no wave pushed of a cancelled or failed job, as cancel
   * and fail do. Returns false, and changes nothing, for any other job.
   */
  async endUnsent(job: any): Promise<boolean> {
    if (!job?.smsBatch) return false
    if (job.status === 'cancelled') {
      await this.bulkWaves.cancelRows(
        { smsBatch: job.smsBatch },
        job.cancelledAt ?? new Date(),
      )
    } else if (job.status === 'failed') {
      // Again, in case the write in fail did not go through
      if (job.error) {
        await this.smsBatchModel.updateOne(
          { _id: job.smsBatch },
          { $set: { error: job.error } },
        )
      }
      await this.bulkWaves.cancelRows(
        { smsBatch: job.smsBatch },
        job.completedAt ?? new Date(),
        job.error,
      )
    } else {
      return false
    }
    await this.batchStatus.refresh([job.smsBatch])
    return true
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

  // The most valid rows a job of this account may hold
  private async rowCap(user: any): Promise<number> {
    const limit = await this.billingService.bulkSendLimitFor(String(user._id))
    return limit === -1 ? MAX_JOB_ROWS : Math.min(limit, MAX_JOB_ROWS)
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
        const finished = (batch?: BatchCounts) =>
          batch &&
          batch.status !== 'processing' &&
          (batch.pendingCount ?? 0) + (batch.dispatchedCount ?? 0) === 0
        const done =
          ['queued', 'running'].includes(job.status) &&
          job.materializedAt &&
          finished(batches.get(String(job.smsBatch)))
        if (!done) return job
        try {
          // The rollup may predate the last chunk's messages: count again
          await this.batchStatus.recompute([job.smsBatch])
          const batch = (await this.batchesOf([job])).get(String(job.smsBatch))
          if (batch) batches.set(String(job.smsBatch), batch)
          if (!finished(batch)) return job
          const completedAt = batch.completedAt ?? new Date()
          const updated = await this.bulkJobModel
            .findOneAndUpdate(
              { _id: job._id, status: { $in: ['queued', 'running'] } },
              { $set: { status: 'completed', completedAt } },
              { returnDocument: 'after' },
            )
            .lean()
          if (!updated) return job
          // The end of materialization set an expiry already
          await this.keepRowsUntil(job._id, new Date()).catch((error) =>
            this.logger.warn(
              `Bulk job ${job._id} row expiry not set: ${error?.message}`,
            ),
          )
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
