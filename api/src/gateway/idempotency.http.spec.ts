import { HttpException, HttpStatus, INestApplication } from '@nestjs/common'
import { getModelToken } from '@nestjs/mongoose'
import { Test } from '@nestjs/testing'
import { Types } from 'mongoose'
import request from 'supertest'
import { AuthGuard } from '../auth/guards/auth.guard'
import { applyApiConventions } from '../openapi/swagger-config'
import { GatewayController } from './gateway.controller'
import { MessageTemplatesService } from './templates/message-templates.service'
import { RatingRequestService } from './rating-request'
import { GatewayService } from './gateway.service'
import { CanModifyDevice } from './guards/can-modify-device.guard'
import { DeviceRouteThrottleGuard } from './guards/device-route-throttle.guard'
import { IdempotencyInterceptor } from './idempotency.interceptor'
import { PartiallySentError } from './partially-sent.error'
import { EnqueueFailedError } from './queue/sms-queue.service'
import { IdempotencyKey } from './schemas/idempotency-key.schema'

// The send routes through the real Nest pipeline, so the status and headers
// a client sees are the ones checked.
describe('Idempotency-Key on the send routes', () => {
  const deviceId = new Types.ObjectId().toString()
  const user = { _id: new Types.ObjectId() }
  let app: INestApplication
  let rows: Map<string, Record<string, any>>
  let gatewayService: Record<string, jest.Mock>

  const rowKey = (filter: Record<string, any>) => `${filter.user}|${filter.key}`

  // Enough of a collection for the interceptor: a unique (user, key) insert
  // and lookups by that pair or by id.
  const model = {
    create: jest.fn(async (doc: Record<string, any>) => {
      if (rows.has(rowKey(doc))) {
        throw Object.assign(new Error('E11000 duplicate key'), { code: 11000 })
      }
      const row = { ...doc, _id: new Types.ObjectId() }
      rows.set(rowKey(doc), row)
      return row
    }),
    findOne: jest.fn((filter: Record<string, any>) => ({
      lean: async () => rows.get(rowKey(filter)) ?? null,
    })),
    updateOne: jest.fn(async (filter: Record<string, any>, update: any) => {
      for (const row of rows.values()) {
        if (String(row._id) === String(filter._id))
          Object.assign(row, update.$set)
      }
    }),
    deleteOne: jest.fn(async (filter: Record<string, any>) => {
      for (const [key, row] of rows) {
        if (String(row._id) === String(filter._id)) rows.delete(key)
      }
    }),
  }

  beforeEach(async () => {
    rows = new Map()
    gatewayService = {
      resolveSenderDevice: jest.fn().mockResolvedValue({ _id: deviceId }),
      sendSMS: jest.fn().mockResolvedValue({ success: true, smsBatchId: 'b1' }),
      sendBulkSMS: jest
        .fn()
        .mockResolvedValue({ success: true, smsBatchId: 'b2' }),
    }
    const signedIn = {
      canActivate: (context: any) => {
        context.switchToHttp().getRequest().user = user
        return true
      },
    }
    const moduleRef = await Test.createTestingModule({
      controllers: [GatewayController],
      providers: [
        { provide: GatewayService, useValue: gatewayService },
        // A send without templateId keeps its body
        { provide: RatingRequestService, useValue: {} },
        {
          provide: MessageTemplatesService,
          useValue: {
            resolveSend: async (_user: unknown, body: unknown) => ({ body }),
            markUsed: async () => undefined,
          },
        },
        { provide: getModelToken(IdempotencyKey.name), useValue: model },
        IdempotencyInterceptor,
      ],
    })
      .overrideGuard(AuthGuard)
      .useValue(signedIn)
      .overrideGuard(CanModifyDevice)
      .useValue({ canActivate: () => true })
      .overrideGuard(DeviceRouteThrottleGuard)
      .useValue({ canActivate: () => true })
      .compile()
    app = moduleRef.createNestApplication({ logger: false })
    applyApiConventions(app)
    await app.init()
  })

  afterEach(async () => {
    await app.close()
  })

  const send = (path: string, body: object, key?: string) => {
    const call = request(app.getHttpServer()).post(path).send(body)
    return key === undefined ? call : call.set('Idempotency-Key', key)
  }

  const sms = { message: 'hi', recipients: ['+15555550100'] }

  it('sends every time without the header', async () => {
    await send('/api/v1/gateway/send-sms', sms).expect(200)
    const res = await send('/api/v1/gateway/send-sms', sms).expect(200)

    expect(res.headers['idempotent-replayed']).toBeUndefined()
    expect(gatewayService.sendSMS).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['/api/v1/gateway/send-sms', 'sendSMS', 200],
    ['/api/v1/gateway/send-bulk-sms', 'sendBulkSMS', 200],
    [`/api/v1/gateway/devices/${'d'.repeat(24)}/send-sms`, 'sendSMS', 201],
    [`/api/v1/gateway/devices/${'d'.repeat(24)}/sendSMS`, 'sendSMS', 201],
    [
      `/api/v1/gateway/devices/${'d'.repeat(24)}/send-bulk-sms`,
      'sendBulkSMS',
      201,
    ],
  ])(
    '%s sends once and replays the first answer',
    async (path, method, status) => {
      const body = method === 'sendSMS' ? sms : { messages: [sms] }
      const first = await send(path, body, 'k1').expect(status)
      const retry = await send(path, body, 'k1').expect(status)

      expect(gatewayService[method]).toHaveBeenCalledTimes(1)
      expect(first.headers['idempotent-replayed']).toBeUndefined()
      expect(retry.headers['idempotent-replayed']).toBe('true')
      expect(retry.body).toEqual(first.body)
    },
  )

  it('refuses an invalid key with 400 and sends nothing', async () => {
    const res = await send('/api/v1/gateway/send-sms', sms, 'x'.repeat(256))

    expect(res.status).toBe(400)
    expect(res.body).toEqual({ success: false, error: expect.any(String) })
    expect(gatewayService.sendSMS).not.toHaveBeenCalled()
  })

  it('answers 422 for the same key with another body', async () => {
    await send('/api/v1/gateway/send-sms', sms, 'k1').expect(200)
    const res = await send(
      '/api/v1/gateway/send-sms',
      { ...sms, message: 'other' },
      'k1',
    )

    expect(res.status).toBe(422)
    expect(res.body).toEqual({
      success: false,
      error: 'This Idempotency-Key was already used with a different request.',
    })
    expect(gatewayService.sendSMS).toHaveBeenCalledTimes(1)
  })

  it('answers 409 while the first request is still running', async () => {
    let finish: (value: unknown) => void = () => undefined
    gatewayService.sendSMS.mockReturnValueOnce(
      new Promise((resolve) => (finish = resolve)),
    )
    const first = send('/api/v1/gateway/send-sms', sms, 'k1').then((r) => r)
    while (gatewayService.sendSMS.mock.calls.length === 0) {
      await new Promise((resolve) => setImmediate(resolve))
    }

    const retry = await send('/api/v1/gateway/send-sms', sms, 'k1')
    finish({ success: true, smsBatchId: 'b1' })

    expect(retry.status).toBe(409)
    expect((await first).status).toBe(200)
    expect(gatewayService.sendSMS).toHaveBeenCalledTimes(1)
  })

  it('processes a retry normally after the first request failed', async () => {
    gatewayService.sendSMS.mockRejectedValueOnce(
      new HttpException(
        { message: 'Daily limit reached', hasReachedLimit: true },
        HttpStatus.TOO_MANY_REQUESTS,
      ),
    )
    await send('/api/v1/gateway/send-sms', sms, 'k1').expect(429)
    const retry = await send('/api/v1/gateway/send-sms', sms, 'k1').expect(200)

    expect(retry.headers['idempotent-replayed']).toBeUndefined()
    expect(gatewayService.sendSMS).toHaveBeenCalledTimes(2)
  })

  it('treats an empty header as no header', async () => {
    await send('/api/v1/gateway/send-sms', sms, '').expect(200)
    await send('/api/v1/gateway/send-sms', sms, '').expect(200)

    expect(gatewayService.sendSMS).toHaveBeenCalledTimes(2)
    expect(rows.size).toBe(0)
  })

  it('replays a failure after messages were queued, without their data', async () => {
    // The shape the service throws when queued jobs could not be rolled back
    const keptJob = {
      data: {
        fcmMessages: [
          { token: 'fcm-token', data: { smsData: '{"message":"hi"}' } },
        ],
      },
    }
    gatewayService.sendSMS.mockRejectedValueOnce(
      new PartiallySentError(
        {
          success: false,
          error: 'Failed to add SMS to queue',
          additionalInfo: new EnqueueFailedError(new Error('redis down'), [
            keptJob as any,
          ]),
        },
        HttpStatus.INTERNAL_SERVER_ERROR,
      ),
    )
    const first = await send('/api/v1/gateway/send-sms', sms, 'k1').expect(500)
    const retry = await send('/api/v1/gateway/send-sms', sms, 'k1').expect(500)

    // The live answer is unchanged; the stored copy keeps no message data
    expect(first.body.additionalInfo.keptJobs).toEqual([keptJob])
    expect(retry.headers['idempotent-replayed']).toBe('true')
    expect(retry.body).toEqual({
      success: false,
      error: 'Failed to add SMS to queue',
    })
    expect(JSON.stringify([...rows.values()])).not.toContain('fcm-token')
    expect(gatewayService.sendSMS).toHaveBeenCalledTimes(1)
  })

  it('processes a retry after a bulk send where no push went out', async () => {
    gatewayService.sendBulkSMS.mockResolvedValueOnce({
      success: false,
      successCount: 0,
      failureCount: 1,
    })
    const body = { messages: [sms] }
    await send('/api/v1/gateway/send-bulk-sms', body, 'k1').expect(200)
    const retry = await send(
      '/api/v1/gateway/send-bulk-sms',
      body,
      'k1',
    ).expect(200)

    expect(retry.headers['idempotent-replayed']).toBeUndefined()
    expect(retry.body.data.success).toBe(true)
    expect(gatewayService.sendBulkSMS).toHaveBeenCalledTimes(2)
  })
})
