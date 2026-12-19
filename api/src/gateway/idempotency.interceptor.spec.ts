import { HttpException, HttpStatus } from '@nestjs/common'
import { Types } from 'mongoose'
import { Subject, lastValueFrom, of, throwError } from 'rxjs'
import { InMemoryModel } from '../../test/in-memory-model'
import {
  INDEX_RETRY_MS,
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

  beforeEach(async () => {
    existing = null
    model = {
      create: jest.fn().mockResolvedValue({ _id: claimedId }),
      findOne: jest.fn(() => ({ lean: () => Promise.resolve(existing) })),
      updateOne: jest.fn().mockResolvedValue({}),
      deleteOne: jest.fn().mockResolvedValue({}),
    }
    interceptor = new IdempotencyInterceptor(model as any)
    await interceptor.onModuleInit()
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
        'A request with this Idempotency-Key is still in progress, or stopped before it answered. Its messages may have been sent. Wait and retry with the same key within 24 hours of the first request. A retry after that, or a send with a new key, can send the messages twice.',
    })
    expect(handler).not.toHaveBeenCalled()
    expect(model.deleteOne).not.toHaveBeenCalled()
  })

  it.each([
    ['a second', 1000],
    ['ten minutes', 10 * 60 * 1000],
    ['23 hours', 23 * 60 * 60 * 1000],
  ])(
    'never takes over a request in progress for %s, since it may have sent',
    async (_age, ageMs) => {
      model.create.mockRejectedValue(duplicateKey())
      existing = storedRecord({
        state: 'in_progress',
        createdAt: new Date(Date.now() - ageMs),
        responseStatus: undefined,
        responseBody: undefined,
      })

      const error = await rejection(run(makeRequest('k1')))

      expect(error.getStatus()).toBe(409)
      expect(handler).not.toHaveBeenCalled()
      expect(model.deleteOne).not.toHaveBeenCalled()
      expect(model.create).toHaveBeenCalledTimes(1)
    },
  )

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

  it('frees the key and leaves no timer when the handler throws at once', async () => {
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
    await interceptor.onModuleInit()
    const slowSend = new Subject<unknown>()
    const handler = jest.fn(() => slowSend)

    const first = lastValueFrom(
      await interceptor.intercept(context, { handle: handler }),
    )
    expect(jest.getTimerCount()).toBe(0)
    // Hours later the first request has still not answered
    await jest.advanceTimersByTimeAsync(5 * 60 * 60 * 1000)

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
})

describe('IdempotencyInterceptor indexes', () => {
  const sent = { data: { success: true, smsBatchId: 'b1' } }
  const keyed = (key?: string) =>
    ({
      switchToHttp: () => ({
        getRequest: () => ({
          method: 'POST',
          route: { path: '/api/v:version/gateway/send-sms' },
          params: {},
          body: { message: 'hi' },
          headers: key === undefined ? {} : { 'idempotency-key': key },
          user: { _id: new Types.ObjectId() },
        }),
        getResponse: () => ({ statusCode: 200, setHeader: jest.fn() }),
      }),
    }) as any

  let model: {
    createIndexes: jest.Mock
    create: jest.Mock
    updateOne: jest.Mock
  }
  let handler: jest.Mock

  beforeEach(() => {
    jest.useFakeTimers({ now: new Date('2026-12-01T10:00:00Z') })
    model = {
      createIndexes: jest.fn().mockRejectedValue(new Error('no primary')),
      create: jest.fn().mockResolvedValue({ _id: new Types.ObjectId() }),
      updateOne: jest.fn().mockResolvedValue({ matchedCount: 1 }),
    }
    handler = jest.fn(() => of(sent))
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  const run = async (interceptor: IdempotencyInterceptor, key?: string) =>
    lastValueFrom(await interceptor.intercept(keyed(key), { handle: handler }))

  it('builds the indexes before it takes requests', async () => {
    model.createIndexes.mockResolvedValue(undefined)
    const interceptor = new IdempotencyInterceptor(model as any)
    await interceptor.onModuleInit()

    await expect(run(interceptor, 'k1')).resolves.toEqual(sent)
    expect(model.createIndexes).toHaveBeenCalledTimes(1)
  })

  it('refuses a request with a key with 503 while the index is missing', async () => {
    const interceptor = new IdempotencyInterceptor(model as any)
    await expect(interceptor.onModuleInit()).resolves.toBeUndefined()

    const error = await rejection(run(interceptor, 'k1'))

    expect(error.getStatus()).toBe(503)
    expect(error.getResponse()).toEqual({
      success: false,
      error:
        'Idempotency-Key is not available right now. Retry shortly with the same key. Send without the header only if you know the first request did not send.',
    })
    expect(handler).not.toHaveBeenCalled()
    expect(model.create).not.toHaveBeenCalled()
  })

  it('lets a request without a key through while the index is missing', async () => {
    const interceptor = new IdempotencyInterceptor(model as any)
    await interceptor.onModuleInit()

    await expect(run(interceptor)).resolves.toEqual(sent)
    expect(model.create).not.toHaveBeenCalled()
  })

  it('builds the index on the first keyed request when startup did not', async () => {
    const interceptor = new IdempotencyInterceptor(model as any)
    model.createIndexes.mockResolvedValue(undefined)

    // No onModuleInit yet: the first keyed request builds the index itself
    await expect(run(interceptor, 'k1')).resolves.toEqual(sent)
    expect(model.createIndexes).toHaveBeenCalledTimes(1)
  })

  it('retries a failed build at most once a minute, then accepts keys', async () => {
    const interceptor = new IdempotencyInterceptor(model as any)
    await interceptor.onModuleInit()

    await jest.advanceTimersByTimeAsync(INDEX_RETRY_MS - 1)
    expect((await rejection(run(interceptor, 'k1'))).getStatus()).toBe(503)
    expect(model.createIndexes).toHaveBeenCalledTimes(1)

    model.createIndexes.mockResolvedValue(undefined)
    await jest.advanceTimersByTimeAsync(1)
    await expect(run(interceptor, 'k1')).resolves.toEqual(sent)
    expect(model.createIndexes).toHaveBeenCalledTimes(2)

    await run(interceptor, 'k2')
    expect(model.createIndexes).toHaveBeenCalledTimes(2)
  })

  it('treats a model without createIndexes as ready, as in tests', async () => {
    const interceptor = new IdempotencyInterceptor({
      create: model.create,
      updateOne: model.updateOne,
    } as any)
    await interceptor.onModuleInit()

    await expect(run(interceptor, 'k1')).resolves.toEqual(sent)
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
