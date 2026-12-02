import {
  CallHandler,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { createHash } from 'crypto'
import { Model, Types } from 'mongoose'
import {
  Observable,
  catchError,
  defer,
  finalize,
  from,
  mergeMap,
  of,
  throwError,
} from 'rxjs'
import { PartiallySentError } from './partially-sent.error'
import {
  IdempotencyKey,
  IdempotencyKeyDocument,
} from './schemas/idempotency-key.schema'

export const IDEMPOTENCY_KEY_HEADER = 'Idempotency-Key'
export const IDEMPOTENT_REPLAYED_HEADER = 'Idempotent-Replayed'

// A running request refreshes heartbeatAt this often. One whose heartbeat is
// older than ABANDONED_AFTER_MS died with its process, so its key is freed
// instead of answering 409 until the record expires. A slow request that is
// still alive keeps its key however long it runs.
export const HEARTBEAT_INTERVAL_MS = 30 * 1000
export const ABANDONED_AFTER_MS = 2 * 60 * 1000

// Larger responses are stored in compact form, see compactBody.
export const MAX_STORED_BODY_BYTES = 64 * 1024

// The fields a client needs to follow a send, kept when the full response is
// too large to store.
const COMPACT_FIELDS = [
  'success',
  'error',
  'message',
  'smsBatchId',
  'recipientCount',
  'successCount',
  'failureCount',
  'estimatedCompletionAt',
  'warning',
]

const VALID_KEY = /^[\x21-\x7e]{1,255}$/
const DUPLICATE_KEY = 11000
const MAX_CLAIM_ATTEMPTS = 3

const INVALID_KEY_ERROR =
  'Idempotency-Key must be 1 to 255 printable ASCII characters with no spaces.'
const KEY_REUSED_ERROR =
  'This Idempotency-Key was already used with a different request.'
const IN_PROGRESS_ERROR =
  'A request with this Idempotency-Key is still in progress. Retry shortly.'

function fail(error: string, status: HttpStatus): never {
  throw new HttpException({ success: false, error }, status)
}

/** The key a request carries, or undefined when it carries none. */
export function readIdempotencyKey(value: unknown): string | undefined {
  if (value === undefined || value === '') return undefined
  if (typeof value !== 'string' || !VALID_KEY.test(value)) {
    fail(INVALID_KEY_ERROR, HttpStatus.BAD_REQUEST)
  }
  return value
}

/** JSON with object keys sorted, so equal bodies give equal text. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item ?? null)).join(',')}]`
  }
  if (value !== null && typeof value === 'object') {
    const entries = Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
    return `{${entries.join(',')}}`
  }
  return JSON.stringify(value ?? null)
}

// The route pattern alone would match one device's send to another's, so the
// path parameters are part of the identity.
export function requestFingerprint(request: any): string {
  const identity = {
    route: `${request.method} ${request.route?.path ?? request.path}`,
    params: request.params ?? {},
    body: request.body ?? null,
  }
  return createHash('sha256').update(canonicalJson(identity)).digest('hex')
}

function pick(source: unknown): Record<string, unknown> {
  const picked: Record<string, unknown> = {}
  if (source === null || typeof source !== 'object') return picked
  for (const field of COMPACT_FIELDS) {
    if (source[field] !== undefined) picked[field] = source[field]
  }
  return picked
}

/** A response reduced to the fields in COMPACT_FIELDS, as plain JSON. */
export function compactBody(body: unknown): unknown {
  const data = (body as { data?: unknown })?.data
  const compact = data === undefined ? pick(body) : { data: pick(data) }
  return JSON.parse(JSON.stringify(compact))
}

/** The response as plain JSON, or its compact form when that is too large. */
export function storableBody(body: unknown): unknown {
  if (body === undefined) return null
  try {
    const json = JSON.stringify(body)
    if (Buffer.byteLength(json) <= MAX_STORED_BODY_BYTES)
      return JSON.parse(json)
  } catch {
    // Not serialisable as is: fall through to the compact form.
  }
  return compactBody(body)
}

// A send can answer 200 and still report that nothing went out. Keeping that
// answer would replay the failure for a day, so its key is freed instead.
function reportsFailure(body: unknown): boolean {
  return (body as { data?: { success?: unknown } })?.data?.success === false
}

type Claim =
  | { kind: 'claimed'; id: Types.ObjectId }
  | { kind: 'replay'; status: number; body: unknown }

/**
 * Makes a send safe to retry. The first request with a key claims it and runs;
 * a retry of a finished request gets the stored response without sending again.
 * A failed request frees its key, so a retry after an error is processed anew,
 * unless the failure came after messages went out.
 */
@Injectable()
export class IdempotencyInterceptor implements NestInterceptor {
  private readonly logger = new Logger(IdempotencyInterceptor.name)

  constructor(
    @InjectModel(IdempotencyKey.name)
    private readonly idempotencyKeyModel: Model<IdempotencyKeyDocument>,
  ) {}

  async intercept(
    context: ExecutionContext,
    next: CallHandler,
  ): Promise<Observable<unknown>> {
    const http = context.switchToHttp()
    const request = http.getRequest()
    const response = http.getResponse()

    const key = readIdempotencyKey(request.headers?.['idempotency-key'])
    const user = request.user?._id
    if (key === undefined || !user) return next.handle()

    const claim = await this.claim(user, key, requestFingerprint(request))
    if (claim.kind === 'replay') {
      response.setHeader(IDEMPOTENT_REPLAYED_HEADER, 'true')
      if (claim.status >= 400) {
        throw new HttpException(claim.body as object, claim.status)
      }
      // A route answers every success with its one fixed status, so the
      // stored status is the one Nest sends.
      return of(claim.body)
    }

    const id = claim.id
    let heartbeat: ReturnType<typeof setInterval> | undefined
    // The timer starts inside defer and stops in finalize, so it is cleared
    // and the key freed even when the handler throws before it returns.
    return defer(() => {
      heartbeat = setInterval(() => this.beat(id), HEARTBEAT_INTERVAL_MS)
      heartbeat.unref?.()
      return next.handle()
    }).pipe(
      mergeMap(async (body) => {
        if (reportsFailure(body)) await this.release(id)
        else await this.complete(id, response.statusCode, body)
        return body
      }),
      catchError((error) =>
        from(
          error instanceof PartiallySentError
            ? // Compact, so the stored copy holds no message data
              this.complete(
                id,
                error.getStatus(),
                compactBody(error.getResponse()),
              )
            : this.release(id),
        ).pipe(mergeMap(() => throwError(() => error))),
      ),
      finalize(() => clearInterval(heartbeat)),
    )
  }

  private async claim(
    user: Types.ObjectId,
    key: string,
    requestHash: string,
  ): Promise<Claim> {
    for (let attempt = 0; attempt < MAX_CLAIM_ATTEMPTS; attempt++) {
      const now = new Date()
      try {
        const created = await this.idempotencyKeyModel.create({
          user,
          key,
          requestHash,
          state: 'in_progress',
          createdAt: now,
          heartbeatAt: now,
        })
        return { kind: 'claimed', id: created._id as Types.ObjectId }
      } catch (error) {
        if (error?.code !== DUPLICATE_KEY) throw error
      }

      const existing = await this.idempotencyKeyModel
        .findOne({ user, key })
        .lean()
      // Freed between the insert and the read: claim it again.
      if (!existing) continue

      const lastBeat = existing.heartbeatAt ?? existing.createdAt
      const cutoff = new Date(Date.now() - ABANDONED_AFTER_MS)
      if (
        existing.state === 'in_progress' &&
        new Date(lastBeat).getTime() < cutoff.getTime()
      ) {
        // Conditional, so a heartbeat that lands meanwhile keeps the record.
        await this.idempotencyKeyModel.deleteOne({
          _id: existing._id,
          state: 'in_progress',
          $or: [
            { heartbeatAt: { $lt: cutoff } },
            { heartbeatAt: { $exists: false }, createdAt: { $lt: cutoff } },
          ],
        })
        continue
      }

      if (existing.requestHash !== requestHash) {
        fail(KEY_REUSED_ERROR, HttpStatus.UNPROCESSABLE_ENTITY)
      }
      if (existing.state !== 'completed') {
        fail(IN_PROGRESS_ERROR, HttpStatus.CONFLICT)
      }
      return {
        kind: 'replay',
        status: existing.responseStatus,
        body: existing.responseBody,
      }
    }
    fail(IN_PROGRESS_ERROR, HttpStatus.CONFLICT)
  }

  private async beat(id: Types.ObjectId) {
    try {
      await this.idempotencyKeyModel.updateOne(
        { _id: id, state: 'in_progress' },
        { $set: { heartbeatAt: new Date() } },
      )
    } catch (error) {
      this.logger.warn(
        `Could not refresh an idempotency key: ${error?.message}`,
      )
    }
  }

  // The send already happened, so a failed write is logged, not thrown. A
  // second attempt stores the compact form, in case size was the problem.
  private async complete(id: Types.ObjectId, status: number, body: unknown) {
    const store = (responseBody: unknown) =>
      this.idempotencyKeyModel.updateOne(
        { _id: id, state: 'in_progress' },
        {
          $set: { state: 'completed', responseStatus: status, responseBody },
        },
      )
    try {
      let result: { matchedCount?: number }
      try {
        result = await store(storableBody(body))
      } catch (error) {
        this.logger.warn(
          `Storing an idempotent response failed, storing it compact: ${error?.message}`,
        )
        result = await store(compactBody(body))
      }
      if (result?.matchedCount === 0) {
        this.logger.error(
          'An idempotent request finished after its key was freed. A retry may have sent it again.',
        )
      }
    } catch (error) {
      this.logger.error(
        `Could not store an idempotent response: ${error?.message}`,
      )
    }
  }

  private async release(id: Types.ObjectId) {
    try {
      await this.idempotencyKeyModel.deleteOne({ _id: id })
    } catch (error) {
      this.logger.error(`Could not free an idempotency key: ${error?.message}`)
    }
  }
}
