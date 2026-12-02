import { HttpException, HttpStatus } from '@nestjs/common'
import { Types } from 'mongoose'
import { lastValueFrom, of, throwError } from 'rxjs'
import {
  ABANDONED_AFTER_MS,
  IdempotencyInterceptor,
  canonicalJson,
  readIdempotencyKey,
  requestFingerprint,
} from './idempotency.interceptor'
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
  it('treats a missing header as no key', () => {
    expect(readIdempotencyKey(undefined)).toBeUndefined()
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
    ['an empty value', ''],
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
      }),
    )
    expect(handler).toHaveBeenCalledTimes(1)
    expect(model.updateOne).toHaveBeenCalledWith(
      { _id: claimedId },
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

  it('frees a key whose request was abandoned and processes the retry', async () => {
    const abandoned = storedRecord({
      state: 'in_progress',
      createdAt: new Date(Date.now() - ABANDONED_AFTER_MS - 1000),
    })
    model.create
      .mockRejectedValueOnce(duplicateKey())
      .mockResolvedValueOnce({ _id: claimedId })
    existing = abandoned

    await expect(run(makeRequest('k1'))).resolves.toEqual(sentBody)

    expect(model.deleteOne).toHaveBeenCalledWith({
      _id: abandoned._id,
      state: 'in_progress',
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

  it('does not hide an unexpected insert error', async () => {
    model.create.mockRejectedValue(new Error('mongo down'))

    await expect(run(makeRequest('k1'))).rejects.toThrow('mongo down')
    expect(handler).not.toHaveBeenCalled()
  })
})
