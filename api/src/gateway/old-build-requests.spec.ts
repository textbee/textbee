import { INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { getModelToken } from '@nestjs/mongoose'
import { ThrottlerModule } from '@nestjs/throttler'
import { JwtService } from '@nestjs/jwt'
import request from 'supertest'
import { Types } from 'mongoose'
import { AuthService } from '../auth/auth.service'
import { BillingService } from '../billing/billing.service'
import { applyApiConventions } from '../openapi/swagger-config'
import { UserRollupService } from '../users/user-rollup.service'
import { UsersService } from '../users/users.service'
import { WebhookService } from '../webhook/webhook.service'
import { APP_SETTINGS, SETTING_KEYS, setPlatformValues } from './app-settings'
import { GatewayController } from './gateway.controller'
import { MessageTemplatesService } from './templates/message-templates.service'
import { RatingRequestService } from './rating-request'
import { GatewayService } from './gateway.service'
import { SmsQueueService } from './queue/sms-queue.service'
import { Device } from './schemas/device.schema'
import { IdempotencyKey } from './schemas/idempotency-key.schema'
import { DeviceTombstone } from './schemas/device-tombstone.schema'
import { SMS } from './schemas/sms.schema'
import { SMSBatch } from './schemas/sms-batch.schema'
import { SMSPartReport } from './schemas/sms-part-report.schema'
import { SmsBatchStatusService } from './sms-batch-status.service'
import { DeviceLink } from '../device-links/schemas/device-link.schema'
import { MOVED_NOTICE } from './replaced-install'

jest.mock('firebase-admin', () => ({
  messaging: jest.fn().mockReturnValue({ sendEach: jest.fn() }),
}))

// What an app build before phone sign-in sends with a hand-made key, and what
// the server writes and answers for it. The snapshots were taken before phone
// sign-in changed these routes; they must stay as they are.

const NOW = new Date('2026-11-20T10:00:00.000Z')
const USER_ID = '665f1c2ab3d4e5f6a7b8c9a1'
const DEVICE_ID = '665f1c2ab3d4e5f6a7b8c9d0'
const KEY_ID = '665f1c2ab3d4e5f6a7b8c9e1'
const WRITES = new Set([
  'create',
  'updateOne',
  'updateMany',
  'findByIdAndUpdate',
  'findOneAndUpdate',
  'findByIdAndDelete',
  'deleteOne',
  'deleteMany',
  'bulkWrite',
])

type Handler = (...args: any[]) => unknown

class Query implements PromiseLike<unknown> {
  constructor(private readonly value: () => unknown) {}
  lean() {
    return this
  }
  select() {
    return this
  }
  sort() {
    return this
  }
  limit() {
    return this
  }
  populate() {
    return this
  }
  setOptions() {
    return this
  }
  exec() {
    return Promise.resolve(this.value())
  }
  then<A, B>(ok?: (value: unknown) => A | PromiseLike<A>, ko?: (reason: any) => B | PromiseLike<B>) {
    return Promise.resolve(this.value()).then(ok, ko)
  }
}

// A model that answers from handlers and records every write it is asked for
function recordingModel(name: string, writes: unknown[], handlers: Record<string, Handler> = {}) {
  return new Proxy(
    {},
    {
      get: (_target, method: string) => {
        if (method === 'then') return undefined
        return (...args: unknown[]) => {
          if (WRITES.has(method)) writes.push(JSON.parse(JSON.stringify([name, method, ...args])))
          const value = () => (handlers[method] ? handlers[method](...args) : null)
          return new Query(value)
        }
      },
    },
  )
}

// Extra stored fields for one test; empty for the snapshots
let deviceExtra: Record<string, unknown> = {}

const storedDevice = () => ({
  _id: new Types.ObjectId(DEVICE_ID),
  user: new Types.ObjectId(USER_ID),
  enabled: true,
  isDefault: true,
  name: 'Office phone',
  brand: 'Google',
  manufacturer: 'Google',
  model: 'Pixel 7',
  fcmToken: 'push-token-old',
  buildId: 'TQ3A.230805.001',
  appVersionCode: 22,
  appVersionName: '2.10.0',
  heartbeatEnabled: true,
  heartbeatIntervalMinutes: 30,
  receiveSMSEnabled: true,
  smsSendDelaySeconds: 5,
  installId: 'install-1',
  pushInstallId: 'install-1',
  createdAt: new Date('2026-10-01T00:00:00.000Z'),
  apiKey: new Types.ObjectId(KEY_ID),
  ...deviceExtra,
})

describe('requests of app builds before phone sign-in, with a hand-made key', () => {
  let app: INestApplication
  let writes: unknown[]
  const env = { ...process.env }

  beforeAll(() => {
    jest.useFakeTimers({
      now: NOW,
      doNotFake: [
        'nextTick',
        'setImmediate',
        'clearImmediate',
        'setTimeout',
        'clearTimeout',
        'setInterval',
        'clearInterval',
        'queueMicrotask',
        'hrtime',
        'performance',
      ],
    })
  })

  afterAll(() => {
    jest.useRealTimers()
  })

  beforeEach(async () => {
    for (const key of SETTING_KEYS) delete process.env[APP_SETTINGS[key].env]
    delete process.env.USE_SMS_QUEUE
    setPlatformValues({})
    writes = []
    const device = recordingModel('devices', writes, {
      findOne: (filter) => (filter?.model ? null : storedDevice()),
      findById: () => storedDevice(),
      findByIdAndUpdate: () => storedDevice(),
      findOneAndUpdate: () => storedDevice(),
      countDocuments: () => 1,
      create: (doc) => ({ _id: new Types.ObjectId(DEVICE_ID), ...doc }),
      updateOne: () => ({ matchedCount: 1, modifiedCount: 1 }),
      exists: () => null,
    })
    const moduleRef = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: 10_000 }])],
      controllers: [GatewayController],
      providers: [
        GatewayService,
        { provide: getModelToken(Device.name), useValue: device },
        // A send without templateId keeps its body
        { provide: RatingRequestService, useValue: {} },
        {
          provide: MessageTemplatesService,
          useValue: {
            resolveSend: async (_user: unknown, body: unknown) => ({ body }),
            markUsed: async () => undefined,
          },
        },
        { provide: getModelToken(IdempotencyKey.name), useValue: {} },
        {
          provide: getModelToken(DeviceTombstone.name),
          useValue: recordingModel('devicetombstones', writes, {
            updateOne: () => ({ upsertedCount: 1 }),
          }),
        },
        {
          provide: getModelToken(SMS.name),
          useValue: recordingModel('sms', writes, { countDocuments: () => 0 }),
        },
        { provide: getModelToken(SMSBatch.name), useValue: recordingModel('smsbatches', writes) },
        {
          provide: getModelToken(SMSPartReport.name),
          useValue: recordingModel('smspartreports', writes),
        },
        {
          provide: AuthService,
          useValue: {
            verifyApiKey: jest.fn(async () => ({
              _id: new Types.ObjectId(KEY_ID),
              user: new Types.ObjectId(USER_ID),
            })),
            trackAccessLog: jest.fn(),
            replacedKeyServes: jest.fn(async () => true),
            clearReplacedMark: jest.fn(async () => undefined),
            findActiveApiKeyIds: jest.fn(async () => new Set([KEY_ID])),
            revokeSignInKeysOfDevice: jest.fn(),
          },
        },
        {
          provide: UsersService,
          useValue: {
            findOne: jest.fn(async () => ({ _id: new Types.ObjectId(USER_ID), id: USER_ID })),
            markMilestone: jest.fn().mockResolvedValue(false),
          },
        },
        { provide: JwtService, useValue: { verify: jest.fn() } },
        { provide: WebhookService, useValue: {} },
        {
          provide: BillingService,
          useValue: { getUserLimits: jest.fn(async () => ({ deviceLimit: -1 })) },
        },
        { provide: SmsQueueService, useValue: { isQueueEnabled: () => false } },
        { provide: UserRollupService, useValue: { refreshQuietly: jest.fn() } },
        { provide: SmsBatchStatusService, useValue: { refresh: jest.fn() } },
        { provide: getModelToken(DeviceLink.name), useValue: recordingModel('devicelinks', writes) },
      ],
    }).compile()
    app = moduleRef.createNestApplication({ logger: false })
    applyApiConventions(app)
    await app.init()
  })

  afterEach(async () => {
    await app.close()
    process.env = { ...env }
    setPlatformValues({})
    deviceExtra = {}
  })

  const send = (method: 'post' | 'patch' | 'delete', path: string, body?: object) =>
    request(app.getHttpServer())
      [method](`/api/v1${path}`)
      .set('x-api-key', 'txb_handmade')
      .send(body)

  const appBody = {
    fcmToken: 'push-token-new',
    brand: 'Google',
    manufacturer: 'Google',
    model: 'Pixel 7',
    buildId: 'TQ3A.230805.001',
    os: 'Android',
    osVersion: '14',
    osApiLevel: 34,
    appVersionName: '2.10.0',
    appVersionCode: 22,
    installId: 'install-1',
    installerPackage: '',
    simInfo: { lastUpdated: NOW.getTime(), sims: [{ subscriptionId: 1, simSlotIndex: 0 }] },
  }

  it('update', async () => {
    const res = await send('patch', `/gateway/devices/${DEVICE_ID}`, appBody)
    expect({ status: res.status, body: res.body, writes }).toMatchSnapshot()
  })

  it('heartbeat', async () => {
    const res = await send('post', `/gateway/devices/${DEVICE_ID}/heartbeat`, {
      fcmToken: 'push-token-new',
      batteryPercentage: 80,
      isCharging: false,
      networkType: 'wifi',
      appVersionName: '2.10.0',
      appVersionCode: 22,
      installId: 'install-1',
      receiveSMSEnabled: true,
      pullCapable: true,
    })
    expect({ status: res.status, body: res.body, writes }).toMatchSnapshot()
  })

  it('register', async () => {
    const res = await send('post', '/gateway/devices', { ...appBody, model: 'Pixel 8' })
    expect({ status: res.status, body: res.body, writes }).toMatchSnapshot()
  })

  it('delete', async () => {
    const res = await send('delete', `/gateway/devices/${DEVICE_ID}`)
    expect({ status: res.status, body: res.body, writes }).toMatchSnapshot()
  })

  // App 2.11 connected by sign-in. Another install then took the device over
  // and the takeover revoked this key. It must never see a 401 on its own
  // device, never send, and never change the device.
  describe('app 2.11 with a sign-in key a takeover revoked', () => {
    const OTHER_DEVICE = '665f1c2ab3d4e5f6a7b8c9d1'
    // The header names the newer install: the key alone decides
    const call = (method: 'get' | 'post' | 'patch', path: string, body?: object) =>
      (request(app.getHttpServer()) as any)
        [method](`/api/v1${path}`)
        .set('x-api-key', 'txb_signin_old')
        .set('x-install-id', 'install-new')
        .send(body)
    const deviceWrites = () => writes.filter((write: any) => write[0] === 'devices')

    beforeEach(() => {
      deviceExtra = {
        replacedInstallAt: new Date('2026-11-19T10:00:00.000Z'),
        replacingInstallId: 'install-new',
        ownerInstallId: 'install-new',
      }
      ;(app.get(AuthService) as any).verifyApiKey = jest.fn(async () => ({
        _id: new Types.ObjectId(KEY_ID),
        user: new Types.ObjectId(USER_ID),
        source: 'device-link',
        linkedDevice: new Types.ObjectId(DEVICE_ID),
        revokedAt: new Date('2026-11-19T10:00:00.000Z'),
        revokedFor: 'replaced-install',
      }))
    })

    it('heartbeat: 200 with the moved notice, only the time of the call stored', async () => {
      const res = await call('post', `/gateway/devices/${DEVICE_ID}/heartbeat`, {
        fcmToken: 'push-token-2-11',
        appVersionName: '2.11.0',
        appVersionCode: 23,
        installId: 'install-old',
        receiveSMSEnabled: true,
      })
      expect(res.status).toBe(200)
      expect(res.body.config.notices).toEqual([MOVED_NOTICE])
      expect(res.body.pendingCount).toBe(0)
      expect(deviceWrites()).toEqual([
        [
          'devices',
          'updateOne',
          { _id: DEVICE_ID },
          {
            $set: {
              replacedInstallLastSeenAt: NOW.toISOString(),
              replacedInstallPackage: null,
            },
          },
          { timestamps: false },
        ],
      ])
    })

    it('update: 200 with the device, nothing stored', async () => {
      const res = await call('patch', `/gateway/devices/${DEVICE_ID}`, {
        ...appBody,
        enabled: false,
        appVersionCode: 23,
      })
      expect(res.status).toBe(200)
      expect(res.body.data._id).toBe(DEVICE_ID)
      expect(writes).toEqual([])
    })

    it('message claims: 200 with nothing to send', async () => {
      const pending = await call('get', `/gateway/devices/${DEVICE_ID}/messages/pending`)
      const claim = await call('post', `/gateway/devices/${DEVICE_ID}/messages/claim`, {
        installId: 'install-old',
      })
      expect([pending.status, pending.body]).toEqual([200, { data: [] }])
      expect(claim.status).toBe(200)
      expect(claim.body).toMatchObject({ data: [], more: false })
      expect(writes).toEqual([])
    })

    it('send from the app: 403 DEVICE_MOVED, nothing stored', async () => {
      const res = await call('post', `/gateway/devices/${DEVICE_ID}/send-sms`, {
        message: 'Hi',
        recipients: ['+15555550123'],
      })
      expect(res.status).toBe(403)
      expect(res.body.code).toBe('DEVICE_MOVED')
      expect(writes).toEqual([])
    })

    it('disconnect: 200, the device and the newer key stay as they are, its own mark ends', async () => {
      const res = await call('post', `/gateway/devices/${DEVICE_ID}/disconnect`)
      expect([res.status, res.body]).toEqual([200, { data: { disconnected: true } }])
      expect(writes).toEqual([])
      expect(app.get(AuthService).clearReplacedMark).toHaveBeenCalledWith(new Types.ObjectId(KEY_ID))
    })

    it('message list: 200 with an empty page', async () => {
      const res = await call('get', `/gateway/devices/${DEVICE_ID}/messages?page=1&limit=20&type=all`)
      expect([res.status, res.body]).toEqual([
        200,
        { meta: { page: 1, limit: 20, total: 0, totalPages: 0 }, data: [] },
      ])
      expect(writes).toEqual([])
    })

    it('device read and other device reads: 401', async () => {
      for (const path of [
        `/gateway/devices/${DEVICE_ID}`,
        `/gateway/devices/${DEVICE_ID}/get-received-sms`,
        `/gateway/devices/${DEVICE_ID}/sms/665f1c2ab3d4e5f6a7b8c9ff`,
      ]) {
        const res = await call('get', path)
        expect([path, res.status]).toEqual([path, 401])
      }
    })

    it('another device or an account-wide route: 401', async () => {
      for (const [method, path] of [
        ['post', `/gateway/devices/${OTHER_DEVICE}/heartbeat`],
        ['get', '/gateway/devices'],
        ['post', '/gateway/send-sms'],
        ['post', '/gateway/devices'],
      ] as const) {
        const res = await call(method, path, {})
        expect([method, path, res.status]).toEqual([method, path, 401])
      }
      expect(writes).toEqual([])
    })

    it('a device gone, or the serving time over: 401', async () => {
      ;(app.get(AuthService) as any).replacedKeyServes = jest.fn(async () => false)
      const res = await call('post', `/gateway/devices/${DEVICE_ID}/heartbeat`, {})
      expect(res.status).toBe(401)
    })
  })
})
