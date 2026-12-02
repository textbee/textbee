import { HttpException, HttpStatus } from '@nestjs/common'
import { Types } from 'mongoose'
import { Subject, lastValueFrom, of, throwError } from 'rxjs'
import { InMemoryModel } from '../../test/in-memory-model'
import {
  ABANDONED_AFTER_MS,
  HEARTBEAT_INTERVAL_MS,
  IdempotencyInterceptor,
  MAX_STORED_BODY_BYTES,
  canonicalJson,
  compactBody,
  readIdempotencyKey,
  requestFingerprint,
  storableBody,
} from './idempotency.interceptor'
import { PartiallySentError } from './partially-sent.error'
import {
  IDEMPOTENCY_KEY_TTL_SECONDS,
  IdempotencyKeySchema,
} from './schemas/idempotency-key.schema'

const duplicateKey = () =>
  Object.assign(new Error('E11000 duplicate key'), { code: 11000 })

function httpError(fn: () => unknown): HttpException {
  try {
    fn()
  } catch (error) {
    return error as HttpException
  }
  throw new Error('expected an error')
}

async function rejection(promise: Promise<unknown>): Promise<HttpException> {
  try {
    await promise
  } catch (error) {
    return error as HttpException
  }
  throw new Error('expected an error')
}

describe('readIdempotencyKey', () => {
  it('treats a missing or empty header as no key', () => {
    expect(readIdempotencyKey(undefined)).toBeUndefined()
    expect(readIdempotencyKey('')).toBeUndefined()
  })

  it.each([
    'a',
    '3f6c2a9e-1b7d-4c55-9e0a-2d8f1c7b6e41',
    '!~order#42',
    'x'.repeat(255),
  ])('accepts %s', (key) => {
    expect(readIdempotencyKey(key)).toBe(key)
  })

  it.each([
    ['a space', 'two words'],
    ['a value over 255 characters', 'x'.repeat(256)],
    ['a character outside printable ASCII', 'café'],
    ['a control character', 'a\tb'],
    ['a repeated header', ['a', 'b']],
  ])('refuses %s with 400', (_name, value) => {
    const error = httpError(() => readIdempotencyKey(value))
    expect(error.getStatus()).toBe(HttpStatus.BAD_REQUEST)
    expect(error.getResponse()).toEqual({
      success: false,
      error: expect.stringContaining('Idempotency-Key'),
    })
  })
})

describe('canonicalJson', () => {
  it('gives the same text for the same body in any key order', () => {
    expect(canonicalJson({ b: 1, a: { d: [1, 2], c: 'x' } })).toBe(
      canonicalJson({ a: { c: 'x', d: [1, 2] }, b: 1 }),
    )
  })

  it('keeps array order, which changes the request', () => {
    expect(canonicalJson([1, 2])).not.toBe(canonicalJson([2, 1]))
  })

  it('drops undefined fields as JSON does', () => {
    expect(canonicalJson({ a: 1, b: undefined })).toBe('{"a":1}')
  })
})

describe('requestFingerprint', () => {
  const request = (overrides: Record<string, unknown> = {}) => ({
    method: 'POST',
    route: { path: '/api/v:version/gateway/devices/:id/send-sms' },
    params: { id: '652f1a' },
    body: { message: 'hi', recipients: ['+15555550100'] },
    ...overrides,
  })

  it('is stable for the same request', () => {
    expect(requestFingerprint(request())).toBe(
      requestFingerprint(
        request({ body: { recipients: ['+15555550100'], message: 'hi' } }),
      ),
    )
    expect(requestFingerprint(request())).toMatch(/^[0-9a-f]{64}$/)
  })

  it('changes with the body', () => {
    expect(requestFingerprint(request())).not.toBe(
      requestFingerprint(request({ body: { message: 'hello' } })),
    )
  })

  it('changes with the device in the path', () => {
    expect(requestFingerprint(request())).not.toBe(
      requestFingerprint(request({ params: { id: '652f1b' } })),
    )
  })

  it('changes with the route', () => {
    expect(requestFingerprint(request())).not.toBe(
      requestFingerprint(
        request({ route: { path: '/api/v:version/gateway/send-sms' } }),
      ),
    )
  })
})

describe('IdempotencyKeySchema', () => {
  it('allows one record per account and key', () => {
    expect(IdempotencyKeySchema.indexes()).toContainEqual([
      { user: 1, key: 1 },
      expect.objectContaining({ unique: true }),
    ])
  })

  it('deletes a record 24 hours after it was created', () => {
    expect(IDEMPOTENCY_KEY_TTL_SECONDS).toBe(24 * 60 * 60)
    expect(IdempotencyKeySchema.indexes()).toContainEqual([
      { createdAt: 1 },
      expect.objectContaining({
        expireAfterSeconds: IDEMPOTENCY_KEY_TTL_SECONDS,
      }),
    ])
  })
})

describe('IdempotencyInterceptor', () => {
  const user = { _id: new Types.ObjectId() }
  const claimedId = new Types.ObjectId()
  const sentBody = { data: { success: true, smsBatchId: 'b1' } }

  let model: {
    create: jest.Mock
    findOne: jest.Mock
    updateOne: jest.Mock
    deleteOne: jest.Mock
  }
  let existing: Record<string, unknown> | null
  let interceptor: IdempotencyInterceptor
  let response: { statusCode: number; setHeader: jest.Mock }
  let handler: jest.Mock

  const makeRequest = (
    key: string | undefined,
    body: unknown = { message: 'hi' },
  ) => ({
    method: 'POST',
    route: { path: '/api/v:version/gateway/send-sms' },
    params: {},
    body,
    headers: key === undefined ? {} : { 'idempotency-key': key },
    user,
  })

  const context = (request: unknown) =>
    ({
      switchToHttp: () => ({
        getRequest: () => request,
        getResponse: () => response,
      }),
    }) as any

  const run = async (request: unknown) => {
    const observable = await interceptor.intercept(context(request), {
      handle: handler,
    })
    return lastValueFrom(observable)
  }

  const storedRecord = (overrides: Record<string, unknown> = {}) => ({
    _id: new Types.ObjectId(),
    user: user._id,
    key: 'k1',
    requestHash: requestFingerprint(makeRequest('k1')),
    state: 'completed',
    responseStatus: 200,
    responseBody: sentBody,
    createdAt: new Date(),
    ...overrides,
  })

  beforeEach(() => {
    existing = null
    model = {
      create: jest.fn().mockResolvedValue({ _id: claimedId }),
      findOne: jest.fn(() => ({ lean: () => Promise.resolve(existing) })),
      updateOne: jest.fn().mockResolvedValue({}),
      deleteOne: jest.fn().mockResolvedValue({}),
    }
    interceptor = new IdempotencyInterceptor(model as any)
    response = { statusCode: 200, setHeader: jest.fn() }
    handler = jest.fn(() => of(sentBody))
  })

  it('passes a request without the header straight through', async () => {
    await expect(run(makeRequest(undefined))).resolves.toEqual(sentBody)

    expect(handler).toHaveBeenCalledTimes(1)
    expect(model.create).not.toHaveBeenCalled()
    expect(response.setHeader).not.toHaveBeenCalled()
  })

  it('refuses an invalid key before anything is sent', async () => {
    const error = await rejection(run(makeRequest('has space')))

    expect(error.getStatus()).toBe(400)
    expect(handler).not.toHaveBeenCalled()
    expect(model.create).not.toHaveBeenCalled()
  })

  it('claims the key for the account, sends, and stores the response', async () => {
    await expect(run(makeRequest('k1'))).resolves.toEqual(sentBody)

    expect(model.create).toHaveBeenCalledWith(
      expect.objectContaining({
        user: user._id,
        key: 'k1',
        requestHash: requestFingerprint(makeRequest('k1')),
        state: 'in_progress',
        createdAt: expect.any(Date),
        heartbeatAt: expect.any(Date),
      }),
    )
    expect(handler).toHaveBeenCalledTimes(1)
    expect(model.updateOne).toHaveBeenCalledWith(
      { _id: claimedId, state: 'in_progress' },
      {
        $set: {
          state: 'completed',
          responseStatus: 200,
          responseBody: sentBody,
        },
      },
    )
  })

  it('stores the status the route answered with', async () => {
    response.statusCode = 201
    await run(makeRequest('k1'))

    expect(model.updateOne.mock.calls[0][1].$set.responseStatus).toBe(201)
  })

  it('stores live values as the JSON the client received', async () => {
    const batchId = new Types.ObjectId()
    handler.mockReturnValue(of({ data: { smsBatchId: batchId } }))
    await run(makeRequest('k1'))

    expect(model.updateOne.mock.calls[0][1].$set.responseBody).toEqual({
      data: { smsBatchId: batchId.toString() },
    })
  })

  it('scopes a key to the account that sent it', async () => {
    const other = { _id: new Types.ObjectId() }
    await run(makeRequest('k1'))
    await run({ ...makeRequest('k1'), user: other })

    expect(model.create.mock.calls.map(([doc]) => [doc.user, doc.key])).toEqual(
      [
        [user._id, 'k1'],
        [other._id, 'k1'],
      ],
    )
    expect(handler).toHaveBeenCalledTimes(2)
  })

  it('replays a completed request without sending again', async () => {
    model.create.mockRejectedValue(duplicateKey())
    existing = storedRecord()

    await expect(run(makeRequest('k1'))).resolves.toEqual(sentBody)

    expect(model.findOne).toHaveBeenCalledWith({ user: user._id, key: 'k1' })
    expect(handler).not.toHaveBeenCalled()
    expect(response.setHeader).toHaveBeenCalledWith(
      'Idempotent-Replayed',
      'true',
    )
    expect(model.updateOne).not.toHaveBeenCalled()
  })

  it('refuses the same key with a different request with 422', async () => {
    model.create.mockRejectedValue(duplicateKey())
    existing = storedRecord()

    const error = await rejection(run(makeRequest('k1', { message: 'other' })))

    expect(error.getStatus()).toBe(422)
    expect(error.getResponse()).toEqual({
      success: false,
      error: 'This Idempotency-Key was already used with a different request.',
    })
    expect(handler).not.toHaveBeenCalled()
    expect(model.deleteOne).not.toHaveBeenCalled()
  })

  it('answers 409 while the first request is still running', async () => {
    model.create.mockRejectedValue(duplicateKey())
    existing = storedRecord({
      state: 'in_progress',
      responseStatus: undefined,
      responseBody: undefined,
    })

    const error = await rejection(run(makeRequest('k1')))

    expect(error.getStatus()).toBe(409)
    expect(error.getResponse()).toEqual({
      success: false,
      error:
        'A request with this Idempotency-Key is still in progress. Retry shortly.',
    })
    expect(handler).not.toHaveBeenCalled()
    expect(model.deleteOne).not.toHaveBeenCalled()
  })

  it('keeps a key whose request is old but still sends heartbeats', async () => {
    model.create.mockRejectedValue(duplicateKey())
    existing = storedRecord({
      state: 'in_progress',
      createdAt: new Date(Date.now() - 10 * ABANDONED_AFTER_MS),
      heartbeatAt: new Date(Date.now() - HEARTBEAT_INTERVAL_MS),
    })

    const error = await rejection(run(makeRequest('k1')))

    expect(error.getStatus()).toBe(409)
    expect(handler).not.toHaveBeenCalled()
    expect(model.deleteOne).not.toHaveBeenCalled()
  })

  it('frees a key whose request was abandoned and processes the retry', async () => {
    const stale = new Date(Date.now() - ABANDONED_AFTER_MS - 1000)
    const abandoned = storedRecord({
      state: 'in_progress',
      createdAt: stale,
      heartbeatAt: stale,
    })
    model.create
      .mockRejectedValueOnce(duplicateKey())
      .mockResolvedValueOnce({ _id: claimedId })
    existing = abandoned

    await expect(run(makeRequest('k1'))).resolves.toEqual(sentBody)

    expect(model.deleteOne).toHaveBeenCalledWith({
      _id: abandoned._id,
      state: 'in_progress',
      $or: [
        { heartbeatAt: { $lt: expect.any(Date) } },
        {
          heartbeatAt: { $exists: false },
          createdAt: { $lt: expect.any(Date) },
        },
      ],
    })
    expect(model.create).toHaveBeenCalledTimes(2)
    expect(handler).toHaveBeenCalledTimes(1)
  })

  it('claims again when the record vanished after the conflict', async () => {
    model.create
      .mockRejectedValueOnce(duplicateKey())
      .mockResolvedValueOnce({ _id: claimedId })
    existing = null

    await expect(run(makeRequest('k1'))).resolves.toEqual(sentBody)
    expect(handler).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['a validation error', HttpStatus.BAD_REQUEST],
    ['a plan limit', HttpStatus.TOO_MANY_REQUESTS],
    ['a server error', HttpStatus.INTERNAL_SERVER_ERROR],
  ])(
    'frees the key after %s so a retry is processed',
    async (_name, status) => {
      const failure = new HttpException({ success: false, error: 'no' }, status)
      handler.mockReturnValue(throwError(() => failure))

      await expect(run(makeRequest('k1'))).rejects.toBe(failure)

      expect(model.deleteOne).toHaveBeenCalledWith({ _id: claimedId })
      expect(model.updateOne).not.toHaveBeenCalled()
    },
  )

  it('still returns the original error when freeing the key fails', async () => {
    const failure = new Error('boom')
    handler.mockReturnValue(throwError(() => failure))
    model.deleteOne.mockRejectedValue(new Error('mongo down'))

    await expect(run(makeRequest('k1'))).rejects.toBe(failure)
  })

  it('returns the response when storing it fails, since the send happened', async () => {
    model.updateOne.mockRejectedValue(new Error('mongo down'))

    await expect(run(makeRequest('k1'))).resolves.toEqual(sentBody)
  })

  it('stores the compact form when the full response cannot be written', async () => {
    model.updateOne
      .mockRejectedValueOnce(new Error('document too large'))
      .mockResolvedValueOnce({ matchedCount: 1 })

    await expect(run(makeRequest('k1'))).resolves.toEqual(sentBody)

    expect(model.updateOne).toHaveBeenCalledTimes(2)
    expect(model.updateOne.mock.calls[1][1].$set).toEqual({
      state: 'completed',
      responseStatus: 200,
      responseBody: { data: { success: true, smsBatchId: 'b1' } },
    })
  })

  it('stores a large response in compact form', async () => {
    const fcmResponses = Array.from({ length: 2000 }, (_, i) => ({
      successCount: 1,
      responses: [{ success: true, messageId: `projects/x/messages/${i}` }],
    }))
    handler.mockReturnValue(
      of({
        data: {
          success: true,
          successCount: 2000,
          failureCount: 0,
          fcmResponses,
        },
      }),
    )

    await run(makeRequest('k1'))

    expect(model.updateOne.mock.calls[0][1].$set.responseBody).toEqual({
      data: { success: true, successCount: 2000, failureCount: 0 },
    })
  })

  it('frees the key when the send answers that nothing went out', async () => {
    const nothingSent = {
      data: { success: false, successCount: 0, failureCount: 2 },
    }
    handler.mockReturnValue(of(nothingSent))

    await expect(run(makeRequest('k1'))).resolves.toEqual(nothingSent)

    expect(model.deleteOne).toHaveBeenCalledWith({ _id: claimedId })
    expect(model.updateOne).not.toHaveBeenCalled()
  })

  it('keeps the answer of a send that failed after messages went out', async () => {
    const failure = new PartiallySentError(
      {
        success: false,
        error: 'Failed to add SMS to queue',
        additionalInfo: { keptJobs: [{ data: { fcmMessages: ['token'] } }] },
      },
      HttpStatus.INTERNAL_SERVER_ERROR,
    )
    handler.mockReturnValue(throwError(() => failure))

    await expect(run(makeRequest('k1'))).rejects.toBe(failure)

    expect(model.deleteOne).not.toHaveBeenCalled()
    expect(model.updateOne).toHaveBeenCalledWith(
      { _id: claimedId, state: 'in_progress' },
      {
        $set: {
          state: 'completed',
          responseStatus: 500,
          responseBody: { success: false, error: 'Failed to add SMS to queue' },
        },
      },
    )
  })

  it('replays a stored error answer with its status', async () => {
    model.create.mockRejectedValue(duplicateKey())
    existing = storedRecord({
      responseStatus: 500,
      responseBody: { success: false, error: 'Failed to add SMS to queue' },
    })

    const error = await rejection(run(makeRequest('k1')))

    expect(error.getStatus()).toBe(500)
    expect(error.getResponse()).toEqual({
      success: false,
      error: 'Failed to add SMS to queue',
    })
    expect(response.setHeader).toHaveBeenCalledWith(
      'Idempotent-Replayed',
      'true',
    )
    expect(handler).not.toHaveBeenCalled()
  })

  it('frees the key and stops the heartbeat when the handler throws at once', async () => {
    jest.useFakeTimers()
    try {
      const failure = new Error('thrown before an observable')
      handler.mockImplementation(() => {
        throw failure
      })

      await expect(run(makeRequest('k1'))).rejects.toBe(failure)

      expect(model.deleteOne).toHaveBeenCalledWith({ _id: claimedId })
      expect(jest.getTimerCount()).toBe(0)
    } finally {
      jest.useRealTimers()
    }
  })

  it('does not hide an unexpected insert error', async () => {
    model.create.mockRejectedValue(new Error('mongo down'))

    await expect(run(makeRequest('k1'))).rejects.toThrow('mongo down')
    expect(handler).not.toHaveBeenCalled()
  })
})

describe('IdempotencyInterceptor with a slow send', () => {
  const user = { _id: new Types.ObjectId() }
  const request = () => ({
    method: 'POST',
    route: { path: '/api/v:version/gateway/send-bulk-sms' },
    params: {},
    body: { messages: [{ message: 'hi', recipients: ['+15555550100'] }] },
    headers: { 'idempotency-key': 'k1' },
    user,
  })
  const response = { statusCode: 200, setHeader: jest.fn() }
  const context = {
    switchToHttp: () => ({
      getRequest: () => request(),
      getResponse: () => response,
    }),
  } as any

  // The in-memory collection knows single-field unique indexes only, so the
  // (user, key) pair is checked here.
  function collection() {
    const rows = new InMemoryModel()
    return Object.assign(rows, {
      create: async (doc: Record<string, any>) => {
        if (
          rows.rows.some(
            (row) =>
              String(row.user) === String(doc.user) && row.key === doc.key,
          )
        ) {
          throw Object.assign(new Error('E11000 duplicate key'), {
            code: 11000,
          })
        }
        return InMemoryModel.prototype.create.call(rows, doc)
      },
      deleteOne: async (filter: Record<string, any>) => {
        const row = await rows.findOne(filter).lean()
        rows.rows = rows.rows.filter(
          (entry) => String(entry._id) !== String(row?._id),
        )
      },
    })
  }

  afterEach(() => {
    jest.useRealTimers()
  })

  it('answers 409 to a retry while a long send still runs, and sends once', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-01T10:00:00Z') })
    const model = collection()
    const interceptor = new IdempotencyInterceptor(model as any)
    const slowSend = new Subject<unknown>()
    const handler = jest.fn(() => slowSend)

    const first = lastValueFrom(
      await interceptor.intercept(context, { handle: handler }),
    )
    // Well past the abandon window, with heartbeats along the way
    await jest.advanceTimersByTimeAsync(3 * ABANDONED_AFTER_MS)

    const retry = await interceptor
      .intercept(context, { handle: handler })
      .then(
        () => null,
        (error) => error,
      )

    expect(retry).toBeInstanceOf(HttpException)
    expect(retry.getStatus()).toBe(409)
    expect(handler).toHaveBeenCalledTimes(1)

    slowSend.next({ data: { success: true, smsBatchId: 'b1' } })
    slowSend.complete()
    await first

    expect(model.rows).toEqual([
      expect.objectContaining({
        state: 'completed',
        responseBody: { data: { success: true, smsBatchId: 'b1' } },
      }),
    ])
    expect(jest.getTimerCount()).toBe(0)
  })

  it('frees the key of a send whose heartbeat stopped', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-01T10:00:00Z') })
    const model = collection()
    model.seed({
      user: user._id,
      key: 'k1',
      requestHash: requestFingerprint(request()),
      state: 'in_progress',
      createdAt: new Date('2026-12-01T09:57:00Z'),
      heartbeatAt: new Date('2026-12-01T09:57:30Z'),
    })
    const interceptor = new IdempotencyInterceptor(model as any)
    const handler = jest.fn(() => of({ data: { success: true } }))

    await lastValueFrom(
      await interceptor.intercept(context, { handle: handler }),
    )

    expect(handler).toHaveBeenCalledTimes(1)
    expect(model.rows).toHaveLength(1)
    expect(model.rows[0].state).toBe('completed')
  })
})

describe('storableBody', () => {
  it('keeps a small response whole, as plain JSON', () => {
    const id = new Types.ObjectId()
    expect(storableBody({ data: { smsBatchId: id, extra: [1] } })).toEqual({
      data: { smsBatchId: id.toString(), extra: [1] },
    })
    expect(storableBody(undefined)).toBeNull()
  })

  it('keeps the follow-up fields of a response over the size cap', () => {
    const body = {
      data: {
        success: true,
        smsBatchId: 'b1',
        recipientCount: 3,
        fcmResponses: ['x'.repeat(MAX_STORED_BODY_BYTES)],
      },
    }
    expect(storableBody(body)).toEqual({
      data: { success: true, smsBatchId: 'b1', recipientCount: 3 },
    })
  })

  it('compacts an error answer by its top-level fields', () => {
    expect(
      compactBody({
        success: false,
        error: 'Failed',
        additionalInfo: { big: 1 },
      }),
    ).toEqual({ success: false, error: 'Failed' })
  })
})
