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
import { Observable, catchError, from, mergeMap, of, throwError } from 'rxjs'
import {
  IdempotencyKey,
  IdempotencyKeyDocument,
} from './schemas/idempotency-key.schema'

export const IDEMPOTENCY_KEY_HEADER = 'Idempotency-Key'
export const IDEMPOTENT_REPLAYED_HEADER = 'Idempotent-Replayed'

// A request still in progress after this long died with its process, so its
// key is freed instead of answering 409 until the record expires.
export const ABANDONED_AFTER_MS = 2 * 60 * 1000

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
  if (value === undefined) return undefined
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

type Claim =
  { kind: 'claimed'; id: Types.ObjectId } | { kind: 'replay'; body: unknown }

/**
 * Makes a send safe to retry. The first request with a key claims it and runs;
 * a retry of a finished request gets the stored response without sending again.
 * A failed request frees its key, so a retry after an error is processed anew.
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
      // Only successes are stored, and a route answers every success with its
      // one fixed status, so the stored status is the one Nest sends.
      response.setHeader(IDEMPOTENT_REPLAYED_HEADER, 'true')
      return of(claim.body)
    }

    return next.handle().pipe(
      mergeMap(async (body) => {
        await this.complete(claim.id, response.statusCode, body)
        return body
      }),
      catchError((error) =>
        from(this.release(claim.id)).pipe(
          mergeMap(() => throwError(() => error)),
        ),
      ),
    )
  }

  private async claim(
    user: Types.ObjectId,
    key: string,
    requestHash: string,
  ): Promise<Claim> {
    for (let attempt = 0; attempt < MAX_CLAIM_ATTEMPTS; attempt++) {
      try {
        const created = await this.idempotencyKeyModel.create({
          user,
          key,
          requestHash,
          state: 'in_progress',
          createdAt: new Date(),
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

      const age = Date.now() - new Date(existing.createdAt).getTime()
      if (existing.state === 'in_progress' && age > ABANDONED_AFTER_MS) {
        await this.idempotencyKeyModel.deleteOne({
          _id: existing._id,
          state: 'in_progress',
        })
        continue
      }

      if (existing.requestHash !== requestHash) {
        fail(KEY_REUSED_ERROR, HttpStatus.UNPROCESSABLE_ENTITY)
      }
      if (existing.state !== 'completed') {
        fail(IN_PROGRESS_ERROR, HttpStatus.CONFLICT)
      }
      return { kind: 'replay', body: existing.responseBody }
    }
    fail(IN_PROGRESS_ERROR, HttpStatus.CONFLICT)
  }

  // The send already happened, so a failed write is logged, not thrown. The
  // record then counts as abandoned after ABANDONED_AFTER_MS.
  private async complete(id: Types.ObjectId, status: number, body: unknown) {
    try {
      await this.idempotencyKeyModel.updateOne(
        { _id: id },
        {
          $set: {
            state: 'completed',
            responseStatus: status,
            // Plain JSON, the form the client received, not live documents.
            responseBody:
              body === undefined ? null : JSON.parse(JSON.stringify(body)),
          },
        },
      )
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
