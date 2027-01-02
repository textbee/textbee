import { INestApplication, RequestMethod } from '@nestjs/common'
import { GUARDS_METADATA, METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants'
import { JwtService } from '@nestjs/jwt'
import { getModelToken } from '@nestjs/mongoose'
import { Test } from '@nestjs/testing'
import { ThrottlerModule } from '@nestjs/throttler'
import { Types } from 'mongoose'
import request from 'supertest'
import { BillingController } from '../billing/billing.controller'
import { BulkJobsController } from '../gateway/bulk-jobs/bulk-jobs.controller'
import { ConversationsController } from '../gateway/conversations.controller'
import { DeviceLinksController } from '../device-links/device-links.controller'
import { GatewayController } from '../gateway/gateway.controller'
import { GatewayService } from '../gateway/gateway.service'
import { MessageTemplatesService } from '../gateway/templates/message-templates.service'
import { MessageTemplatesController } from '../gateway/templates/message-templates.controller'
import { IdempotencyKey } from '../gateway/schemas/idempotency-key.schema'
import { NotificationsController } from '../notifications/notifications.controller'
import { applyApiConventions } from '../openapi/swagger-config'
import { SupportController } from '../support/support.controller'
import { UsersService } from '../users/users.service'
import { WebhookController } from '../webhook/webhook.controller'
import { WebhookService } from '../webhook/webhook.service'
import { AuthController } from './auth.controller'
import { AuthService } from './auth.service'
import { AuthGuard } from './guards/auth.guard'
import { LoginSessionGuard } from './guards/login-session.guard'
import { AppConnectionsController } from '../app-connections/app-connections.controller'
import {
  APP_CONNECTION_ROUTES,
  APP_CONNECTION_SCOPE_ERROR,
  KEY_SCOPE_ERROR,
  REPLACED_KEY_SEND_ERROR,
  SHEETS_ROUTES,
  SHEETS_SCOPE_ERROR,
  appConnectionKeyAllows,
  assertKeyScope,
  signInKeyAllows,
} from './key-scope'

const LINKED = '665f1c2ab3d4e5f6a7b8c9d0'
const OTHER = '665f1c2ab3d4e5f6a7b8c9d1'

describe('signInKeyAllows', () => {
  const req = (method: string, path: string, id?: string) => ({
    method,
    route: { path },
    params: id ? { id } : {},
  })

  it('allows the account routes the app calls', () => {
    expect(signInKeyAllows(req('GET', '/api/v1/auth/who-am-i'), LINKED)).toBe(true)
    expect(signInKeyAllows(req('GET', '/api/v1/gateway/stats'), LINKED)).toBe(true)
    expect(signInKeyAllows(req('GET', '/api/v1/billing/current-subscription'), LINKED)).toBe(true)
  })

  it('allows read and update of its own device and every route under it', () => {
    const device = '/api/v1/gateway/devices/:id'
    expect(signInKeyAllows(req('GET', device, LINKED), LINKED)).toBe(true)
    expect(signInKeyAllows(req('PATCH', device, LINKED.toUpperCase()), LINKED)).toBe(true)
    expect(signInKeyAllows(req('POST', `${device}/heartbeat`, LINKED), LINKED)).toBe(true)
    expect(signInKeyAllows(req('GET', `${device}/sms/:smsId`, LINKED), LINKED)).toBe(true)
  })

  it('refuses deleting the device, other devices and every other route', () => {
    const device = '/api/v1/gateway/devices/:id'
    expect(signInKeyAllows(req('DELETE', device, LINKED), LINKED)).toBe(false)
    expect(signInKeyAllows(req('POST', `${device}/set-default`, LINKED), LINKED)).toBe(false)
    expect(signInKeyAllows(req('GET', device, OTHER), LINKED)).toBe(false)
    expect(signInKeyAllows(req('POST', `${device}/heartbeat`, OTHER), LINKED)).toBe(false)
    expect(signInKeyAllows(req('POST', '/api/v1/gateway/devices'), LINKED)).toBe(false)
    expect(signInKeyAllows(req('POST', '/api/v1/auth/api-keys'), LINKED)).toBe(false)
    expect(signInKeyAllows(req('POST', '/api/v1/auth/who-am-i'), LINKED)).toBe(false)
    expect(signInKeyAllows(req('GET', device, LINKED), undefined)).toBe(false)
  })

  it('refuses a request whose matched route is unknown', () => {
    expect(signInKeyAllows({ method: 'GET', params: { id: LINKED } }, LINKED)).toBe(false)
  })

  it('leaves a key without a source alone', () => {
    expect(() => assertKeyScope({ method: 'DELETE' }, {})).not.toThrow()
    expect(() => assertKeyScope({ method: 'DELETE' }, { source: 'device-link' })).toThrow()
  })
})

describe('appConnectionKeyAllows', () => {
  const req = (method: string, path: string) => ({ method, route: { path: `/api/v1${path}` } })
  const appKey = { source: 'app-connection' }
  const refusal = (method: string, path: string) => {
    try {
      assertKeyScope(req(method, path), appKey)
    } catch (error) {
      return { status: error.getStatus(), body: error.getResponse() }
    }
    return null
  }

  it('holds the route list of the hosted MCP tools', () => {
    expect([...APP_CONNECTION_ROUTES].sort()).toEqual(
      [
        'POST /gateway/send-sms',
        'GET /gateway/messages',
        'GET /gateway/devices',
        'GET /billing/usage',
        'GET /gateway/templates',
        'POST /gateway/templates',
        'PATCH /gateway/templates/:id',
        'DELETE /gateway/templates/:id',
        'GET /gateway/conversations',
        'GET /gateway/conversations/unread-count',
        'POST /gateway/conversations/read',
        'GET /gateway/bulk-jobs',
        'GET /gateway/bulk-jobs/:id',
        'POST /gateway/bulk-jobs/:id/pause',
        'POST /gateway/bulk-jobs/:id/cancel',
        'GET /gateway/stats',
        'GET /webhooks',
        'GET /webhooks/:webhookId',
        'POST /webhooks',
        'PATCH /webhooks/:webhookId',
        'DELETE /webhooks/:webhookId',
        'POST /auth/app-connections/revoke-older',
      ].sort(),
    )
  })

  it.each([
    ['POST', '/gateway/send-sms'],
    ['GET', '/gateway/messages'],
    ['GET', '/gateway/devices'],
    ['GET', '/billing/usage'],
    ['GET', '/gateway/templates'],
    ['POST', '/gateway/templates'],
    ['PATCH', '/gateway/templates/:id'],
    ['DELETE', '/gateway/templates/:id'],
    ['GET', '/gateway/conversations'],
    ['GET', '/gateway/conversations/unread-count'],
    ['POST', '/gateway/conversations/read'],
    ['GET', '/gateway/bulk-jobs'],
    ['GET', '/gateway/bulk-jobs/:id'],
    ['POST', '/gateway/bulk-jobs/:id/pause'],
    ['POST', '/gateway/bulk-jobs/:id/cancel'],
    ['GET', '/gateway/stats'],
    ['GET', '/webhooks'],
    ['GET', '/webhooks/:webhookId'],
    ['POST', '/webhooks'],
    ['PATCH', '/webhooks/:webhookId'],
    ['DELETE', '/webhooks/:webhookId'],
  ])('lets %s %s through', (method, path) => {
    expect(appConnectionKeyAllows(req(method, path))).toBe(true)
    expect(appConnectionKeyAllows(req(method.toLowerCase(), path))).toBe(true)
    expect(refusal(method, path)).toBeNull()
  })

  it.each([
    ['POST', '/auth/api-keys'],
    ['GET', '/auth/api-keys'],
    ['POST', '/auth/api-keys/:id/revoke'],
    ['GET', '/billing/current-subscription'],
    ['GET', '/auth/who-am-i'],
    ['GET', '/webhooks/notifications'],
    ['GET', '/gateway/devices/:id'],
    ['PATCH', '/gateway/devices/:id'],
    ['DELETE', '/gateway/devices/:id'],
    ['POST', '/gateway/devices/:id/send-sms'],
    ['POST', '/gateway/devices'],
    ['POST', '/gateway/bulk-jobs'],
    ['POST', '/gateway/bulk-jobs/:id/rows'],
    ['POST', '/gateway/bulk-jobs/:id/start'],
    ['POST', '/gateway/bulk-jobs/:id/resume'],
    ['PUT', '/gateway/send-sms'],
    ['PUT', '/gateway/templates/:id'],
    ['GET', '/gateway/templates/:id'],
  ])('refuses %s %s with the app text', (method, path) => {
    expect(appConnectionKeyAllows(req(method, path))).toBe(false)
    expect(refusal(method, path)).toEqual({ status: 403, body: APP_CONNECTION_SCOPE_ERROR })
  })

  it.each([
    ['GET', '/gateway/templates'],
    ['POST', '/gateway/templates'],
    ['PATCH', '/gateway/templates/:id'],
    ['DELETE', '/gateway/templates/:id'],
  ])('lets %s %s through, with or without a version', (method, path) => {
    for (const prefix of ['', '/api/v1', '/api/v2']) {
      const route = { path: `${prefix}${path}` }
      expect(appConnectionKeyAllows({ method, route })).toBe(true)
    }
  })

  it('refuses a request whose matched route is unknown', () => {
    expect(appConnectionKeyAllows({ method: 'POST' })).toBe(false)
    expect(appConnectionKeyAllows({ route: { path: '/api/v1/gateway/send-sms' } })).toBe(false)
  })

  it('says what the key is for, not the phone text', () => {
    expect(APP_CONNECTION_SCOPE_ERROR).toEqual({
      error: 'This key works only for SMS, messages, conversations, bulk send control, devices, account totals, templates, plan usage and webhooks.',
      code: 'KEY_SCOPE',
    })
  })

  it('holds the route list of textbee for Google Sheets', () => {
    expect([...SHEETS_ROUTES].sort()).toEqual(
      [
        'POST /gateway/bulk-jobs',
        'POST /gateway/bulk-jobs/:id/rows',
        'POST /gateway/bulk-jobs/:id/start',
        'GET /gateway/bulk-jobs',
        'GET /gateway/bulk-jobs/:id',
        'POST /gateway/bulk-jobs/:id/pause',
        'POST /gateway/bulk-jobs/:id/resume',
        'POST /gateway/bulk-jobs/:id/cancel',
        'GET /gateway/messages',
        'GET /gateway/devices',
        'GET /gateway/templates',
        'GET /billing/usage',
      ].sort(),
    )
  })

  it('gives a sheets key its own list in place of the usual one', () => {
    const sheets = (method: string, path: string) => appConnectionKeyAllows(req(method, path), 'sheets')
    expect(sheets('POST', '/gateway/bulk-jobs/:id/start')).toBe(true)
    expect(sheets('GET', '/gateway/messages')).toBe(true)
    expect(sheets('POST', '/gateway/send-sms')).toBe(false)
    expect(sheets('POST', '/gateway/templates')).toBe(false)
    expect(sheets('GET', '/webhooks')).toBe(false)
    expect(sheets('GET', '/gateway/conversations')).toBe(false)
  })

  it('lets a key with an unknown scope call nothing', () => {
    for (const appScope of ['other', 'Sheets', 'constructor']) {
      for (const route of [...APP_CONNECTION_ROUTES, ...SHEETS_ROUTES]) {
        const [method, path] = route.split(' ')
        expect(appConnectionKeyAllows(req(method, path), appScope)).toBe(false)
        expect(() => assertKeyScope(req(method, path), { ...appKey, appScope })).toThrow()
      }
    }
  })

  it('says what a sheets key is for', () => {
    expect(SHEETS_SCOPE_ERROR).toEqual({
      error: 'This key works only for bulk sends, messages, devices, templates and plan usage.',
      code: 'KEY_SCOPE',
    })
  })

  it('keeps a phone key on its own list', () => {
    expect(() =>
      assertKeyScope(req('POST', '/gateway/send-sms'), { source: 'device-link', linkedDevice: LINKED }),
    ).toThrow()
  })
})

// Every route of every controller that takes an API key, called with a sign-in
// key and with a hand-made key through the real router and the real AuthGuard.
describe('sign-in key scope on every route', () => {
  const CONTROLLERS = [
    AppConnectionsController,
    AuthController,
    BillingController,
    BulkJobsController,
    ConversationsController,
    DeviceLinksController,
    GatewayController,
    MessageTemplatesController,
    NotificationsController,
    SupportController,
    WebhookController,
  ]
  const ALLOWED = new Set([
    'GET /auth/who-am-i',
    'GET /gateway/stats',
    'GET /billing/current-subscription',
    'GET /gateway/devices/:id',
    'PATCH /gateway/devices/:id',
  ])
  const userId = new Types.ObjectId()
  const keys: Record<string, Record<string, unknown>> = {
    'txb_signin': {
      _id: new Types.ObjectId(),
      user: userId,
      source: 'device-link',
      linkedDevice: new Types.ObjectId(LINKED),
    },
    'txb_handmade': { _id: new Types.ObjectId(), user: userId },
    // Revoked when another install took its device over
    'txb_replaced': {
      _id: new Types.ObjectId(),
      user: userId,
      source: 'device-link',
      linkedDevice: new Types.ObjectId(LINKED),
      revokedAt: new Date('2026-12-01T00:00:00Z'),
      revokedFor: 'replaced-install',
    },
    'txb_app': { _id: new Types.ObjectId(), user: userId, source: 'app-connection' },
    'txb_sheets': {
      _id: new Types.ObjectId(),
      user: userId,
      source: 'app-connection',
      appScope: 'sheets',
    },
    'txb_unknown_scope': {
      _id: new Types.ObjectId(),
      user: userId,
      source: 'app-connection',
      appScope: 'other',
    },
  }
  // Any service call answers with an empty object, so a handler runs past the guards
  const anyService = () =>
    new Proxy(
      {},
      {
        get: (target, name) =>
          name in target
            ? target[name]
            : name === 'then'
              ? undefined
              : jest.fn().mockResolvedValue({}),
      },
    )

  type Route = { method: string; path: string; session: boolean }
  const routes: Route[] = []
  for (const controller of CONTROLLERS) {
    const base = Reflect.getMetadata(PATH_METADATA, controller)
    const classGuards: unknown[] =
      Reflect.getMetadata(GUARDS_METADATA, controller) ?? []
    for (const name of Object.getOwnPropertyNames(controller.prototype)) {
      const handler = controller.prototype[name]
      if (name === 'constructor' || typeof handler !== 'function') continue
      const guards: unknown[] = [
        ...classGuards,
        ...(Reflect.getMetadata(GUARDS_METADATA, handler) ?? []),
      ]
      if (!guards.includes(AuthGuard)) continue
      const paths = Reflect.getMetadata(PATH_METADATA, handler)
      const method = RequestMethod[Reflect.getMetadata(METHOD_METADATA, handler)]
      for (const path of [paths].flat()) {
        const joined = `/${base}/${path}`.replace(/\/+/g, '/').replace(/\/$/, '')
        routes.push({ method, path: joined, session: guards.includes(LoginSessionGuard) })
      }
    }
  }

  // One route needs the key of an app and the service secret
  const SECRET = 's'.repeat(40)
  const secretBefore = process.env.APP_CONNECTIONS_SERVICE_SECRET
  let app: INestApplication

  beforeAll(async () => {
    process.env.APP_CONNECTIONS_SERVICE_SECRET = SECRET
    const providers = new Map<unknown, unknown>()
    for (const controller of CONTROLLERS) {
      for (const type of Reflect.getMetadata('design:paramtypes', controller) ?? []) {
        providers.set(type, anyService())
      }
    }
    // Every other service call answers like the rest of the doubles
    const withDefaults = (overrides: Record<string, unknown>) =>
      new Proxy(overrides, {
        get: (target, name) =>
          name in target
            ? target[name as string]
            : name === 'then'
              ? undefined
              : jest.fn().mockResolvedValue({}),
      })
    providers.set(AuthService, withDefaults({
      findApiKeyById: jest.fn(async () => ({ user: userId })),
      verifyApiKey: jest.fn(async (key: string) => keys[key] ?? null),
      trackAccessLog: jest.fn(),
      replacedKeyServes: jest.fn(async () => true),
      getUserApiKeysWithDevices: jest.fn().mockResolvedValue([]),
      generateApiKey: jest.fn().mockResolvedValue({ apiKey: 'x', message: '' }),
    }))
    providers.set(UsersService, withDefaults({
      findOne: jest.fn(async () => ({ _id: userId, id: String(userId) })),
      updateOnboarding: jest.fn().mockResolvedValue({}),
    }))
    const moduleRef = await Test.createTestingModule({
      imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: 100_000 }])],
      controllers: CONTROLLERS,
      providers: [
        ...[...providers].map(([provide, useValue]) => ({ provide: provide as any, useValue })),
        { provide: JwtService, useValue: { verify: jest.fn(() => { throw new Error('no') }) } },
        { provide: getModelToken(IdempotencyKey.name), useValue: {} },
      ],
    })
      .overrideGuard(AuthGuard)
      .useFactory({
        factory: (jwt, users, auth) => new AuthGuard(jwt, users, auth),
        inject: [JwtService, UsersService, AuthService],
      })
      .compile()
    // CanModifyDevice asks the gateway service whether the device is the user's
    const gatewayService = moduleRef.get(GatewayService)
    gatewayService.getDeviceById = jest.fn(async () => ({ _id: LINKED }))
    // The routes a hand-made key reaches read these answers further
    gatewayService.resolveSenderDevice = jest.fn(async () => ({ _id: LINKED }))
    moduleRef.get(WebhookService).findWebhooksForUser = jest.fn(async () => [])
    // A send without templateId keeps its body
    moduleRef.get(MessageTemplatesService).resolveSend = jest.fn(
      async (_user, body) => ({ body }),
    )

    app = moduleRef.createNestApplication({ logger: false })
    applyApiConventions(app)
    await app.init()
  })

  afterAll(async () => {
    if (secretBefore === undefined) delete process.env.APP_CONNECTIONS_SERVICE_SECRET
    else process.env.APP_CONNECTIONS_SERVICE_SECRET = secretBefore
    await app?.close()
  })

  const fill = (path: string, id: string) =>
    path
      .replace(':id', id)
      .replace(/:(smsId|smsBatchId|webhookId)/g, '665f1c2ab3d4e5f6a7b8c9ff')
      .replace(':code', 'K7QX2M9P')

  const call = (method: string, path: string, key: string) =>
    (request(app.getHttpServer()) as any)
      [method.toLowerCase()](`/api/v1${path}`)
      .set('x-api-key', key)
      .set('x-textbee-service-secret', SECRET)
      .send({})

  it('finds the routes of the app contract', () => {
    const keysOf = new Set(routes.map((route) => `${route.method} ${route.path}`))
    for (const allowed of ALLOWED) expect(keysOf).toContain(allowed)
    expect(routes.length).toBeGreaterThan(40)
  })

  it('answers 403 KEY_SCOPE outside the list and lets the list through', async () => {
    const results: string[] = []
    for (const route of routes) {
      const own = route.path.startsWith('/gateway/devices/:id')
      const allowed =
        ALLOWED.has(`${route.method} ${route.path}`) ||
        (own &&
          route.path !== '/gateway/devices/:id' &&
          route.path !== '/gateway/devices/:id/set-default')
      const res = await call(route.method, fill(route.path, LINKED), 'txb_signin')
      const scoped = res.status === 403 && res.body?.code === 'KEY_SCOPE'
      // A server error on an allowed route would hide a handler that fails for this key
      const outcome =
        res.status === 401 ? 'session' : scoped ? 'scope' : res.status >= 500 ? 'error' : 'pass'
      const expected = route.session ? 'session' : allowed ? 'pass' : 'scope'
      if (outcome !== expected) results.push(`${route.method} ${route.path}: ${res.status}`)
      if (scoped) expect(res.body).toEqual(KEY_SCOPE_ERROR)
    }
    expect(results).toEqual([])
  })

  it('refuses every device route for another device', async () => {
    const results: string[] = []
    for (const route of routes.filter((r) => r.path.startsWith('/gateway/devices/:id'))) {
      const res = await call(route.method, fill(route.path, OTHER), 'txb_signin')
      if (!(res.status === 403 && res.body?.code === 'KEY_SCOPE')) {
        results.push(`${route.method} ${route.path}: ${res.status}`)
      }
    }
    expect(results).toEqual([])
  })

  it('refuses another device id in another spelling of the path', async () => {
    for (const path of [
      `/API/V1/GATEWAY/DEVICES/${OTHER}`,
      `/api/v1/gateway/devices/${OTHER}/`,
      `/api/v1/gateway/devices/${OTHER.toUpperCase()}/heartbeat`,
    ]) {
      const res = await (request(app.getHttpServer()) as any)
        .get(path)
        .set('x-api-key', 'txb_signin')
      expect(res.status === 404 || res.body?.code === 'KEY_SCOPE').toBe(true)
    }
  })

  it.each([
    ['an app connection key', 'txb_app', APP_CONNECTION_ROUTES, APP_CONNECTION_SCOPE_ERROR],
    ['a sheets key', 'txb_sheets', SHEETS_ROUTES, SHEETS_SCOPE_ERROR],
    ['a key with an unknown scope', 'txb_unknown_scope', new Set<string>(), SHEETS_SCOPE_ERROR],
  ])('lets %s through its list only', async (_name, key, list, scopeError) => {
    const results: string[] = []
    let passed = 0
    for (const route of routes) {
      const res = await call(route.method, fill(route.path, LINKED), key)
      const scoped = res.status === 403 && res.body?.code === 'KEY_SCOPE'
      const outcome =
        res.status === 401 ? 'session' : scoped ? 'scope' : res.status >= 500 ? 'error' : 'pass'
      const expected = route.session
        ? 'session'
        : list.has(`${route.method} ${route.path}`)
          ? 'pass'
          : 'scope'
      if (outcome !== expected) results.push(`${route.method} ${route.path}: ${res.status}`)
      if (scoped) expect(res.body).toEqual(scopeError)
      if (outcome === 'pass') passed++
    }
    expect(results).toEqual([])
    // Every route of the list exists and answered
    const existing = [...list].filter((key) =>
      routes.some((route) => `${route.method} ${route.path}` === key),
    )
    expect(existing).toEqual([...list])
    expect(passed).toBe(existing.length)
  })

  it.each([
    ['GET', '/webhooks'],
    ['GET', '/webhooks/665f1c2ab3d4e5f6a7b8c9ff'],
    ['POST', '/webhooks'],
    ['PATCH', '/webhooks/665f1c2ab3d4e5f6a7b8c9ff'],
    ['DELETE', '/webhooks/665f1c2ab3d4e5f6a7b8c9ff'],
  ])('lets an app connection key call %s %s', async (method, path) => {
    const res = await call(method, path, 'txb_app')
    expect(res.status).toBeLessThan(400)
    expect(res.body?.code).not.toBe('KEY_SCOPE')
  })

  it.each([
    ['GET', '/gateway/templates'],
    ['POST', '/gateway/templates'],
    ['PATCH', '/gateway/templates/665f1c2ab3d4e5f6a7b8c9ff'],
    ['DELETE', '/gateway/templates/665f1c2ab3d4e5f6a7b8c9ff'],
  ])('lets an app key manage templates: %s %s', async (method, path) => {
    const res = await call(method, path, 'txb_app')
    expect(res.status).toBeLessThan(400)
    expect(res.body?.code).not.toBe('KEY_SCOPE')
  })

  it.each([
    ['GET', '/gateway/conversations'],
    ['GET', '/gateway/conversations/unread-count'],
    ['POST', '/gateway/conversations/read'],
    ['GET', '/gateway/bulk-jobs'],
    ['GET', '/gateway/bulk-jobs/665f1c2ab3d4e5f6a7b8c9ff'],
    ['POST', '/gateway/bulk-jobs/665f1c2ab3d4e5f6a7b8c9ff/pause'],
    ['POST', '/gateway/bulk-jobs/665f1c2ab3d4e5f6a7b8c9ff/cancel'],
    ['GET', '/gateway/stats'],
  ])('lets an app key call %s %s', async (method, path) => {
    const res = await call(method, path, 'txb_app')
    expect(res.body?.code).not.toBe('KEY_SCOPE')
    expect(res.status).not.toBe(403)
  })

  it.each([
    ['POST', '/gateway/bulk-jobs'],
    ['POST', '/gateway/bulk-jobs/665f1c2ab3d4e5f6a7b8c9ff/rows'],
    ['POST', '/gateway/bulk-jobs/665f1c2ab3d4e5f6a7b8c9ff/start'],
    ['POST', '/gateway/bulk-jobs/665f1c2ab3d4e5f6a7b8c9ff/resume'],
    ['GET', '/webhooks/notifications'],
  ])('refuses an app key on %s %s', async (method, path) => {
    const res = await call(method, path, 'txb_app')
    expect([res.status, res.body]).toEqual([403, APP_CONNECTION_SCOPE_ERROR])
  })

  it('refuses an app connection key on the account, key, billing and device routes', async () => {
    for (const [method, path] of [
      ['POST', '/auth/api-keys'],
      ['GET', '/billing/current-subscription'],
      ['GET', '/auth/who-am-i'],
      ['GET', '/webhooks/notifications'],
      ['GET', `/gateway/devices/${LINKED}`],
      ['POST', `/gateway/devices/${LINKED}/send-sms`],
    ]) {
      const res = await call(method, path, 'txb_app')
      expect([method, path, res.status, res.body]).toEqual([method, path, 403, APP_CONNECTION_SCOPE_ERROR])
    }
  })

  it('serves a sign-in key revoked by a takeover on its allowlist only', async () => {
    const SENDS = new Set([
      'POST /gateway/devices/:id/send-sms',
      'POST /gateway/devices/:id/sendSMS',
      'POST /gateway/devices/:id/send-bulk-sms',
    ])
    const SERVED = new Set([
      'GET /auth/who-am-i',
      'GET /gateway/stats',
      'GET /billing/current-subscription',
      'POST /gateway/devices/:id/heartbeat',
      'PATCH /gateway/devices/:id',
      'POST /gateway/devices/:id/receive-sms',
      'PATCH /gateway/devices/:id/sms-status',
      'GET /gateway/devices/:id/messages/pending',
      'POST /gateway/devices/:id/messages/claim',
      'POST /gateway/devices/:id/disconnect',
      'GET /gateway/devices/:id/messages',
    ])
    const results: string[] = []
    for (const route of routes) {
      const key = `${route.method} ${route.path}`
      const res = await call(route.method, fill(route.path, LINKED), 'txb_replaced')
      const moved = res.status === 403 && res.body?.code === 'DEVICE_MOVED'
      const outcome =
        res.status === 401 ? 'unauthorized' : moved ? 'moved' : res.status >= 400 ? `${res.status}` : 'pass'
      const expected =
        route.session ? 'unauthorized' : SENDS.has(key) ? 'moved' : SERVED.has(key) ? 'pass' : 'unauthorized'
      if (outcome !== expected) results.push(`${route.method} ${route.path}: ${res.status}`)
      if (moved) expect(res.body).toEqual(REPLACED_KEY_SEND_ERROR)
    }
    expect(results).toEqual([])
  })

  it('answers 401 to a sign-in key revoked by a takeover on another device', async () => {
    const results: string[] = []
    for (const route of routes.filter((r) => r.path.startsWith('/gateway/devices/:id'))) {
      const res = await call(route.method, fill(route.path, OTHER), 'txb_replaced')
      if (res.status !== 401) results.push(`${route.method} ${route.path}: ${res.status}`)
    }
    expect(results).toEqual([])
  })

  it('lets a hand-made key through every route as before', async () => {
    const results: string[] = []
    for (const route of routes) {
      const res = await call(route.method, fill(route.path, LINKED), 'txb_handmade')
      // A server error would hide a route that fails for this key
      const outcome =
        res.status === 401
          ? 'session'
          : res.body?.code === 'KEY_SCOPE'
            ? 'scope'
            : res.status >= 500
              ? 'error'
              : 'pass'
      // Only the new login-session routes refuse a key
      if (outcome !== (route.session ? 'session' : 'pass')) {
        results.push(`${route.method} ${route.path}: ${res.status}`)
      }
    }
    expect(results).toEqual([])
  })
})
