import {
  ExecutionContext,
  HttpException,
  INestApplication,
  Logger,
} from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { createHash } from 'crypto'
import { Types } from 'mongoose'
import request from 'supertest'
import { InMemoryModel, Row } from '../../test/in-memory-model'
import { AuthService } from '../auth/auth.service'
import { AuthGuard } from '../auth/guards/auth.guard'
import { LoginSessionGuard } from '../auth/guards/login-session.guard'
import { ServiceSecretGuard } from '../auth/guards/service-secret.guard'
import { applyApiConventions } from '../openapi/swagger-config'
import { AppConnectionsController } from './app-connections.controller'
import {
  APP_ABILITIES,
  AppConnectionsService,
  CLEANUP_BATCH_SIZE,
  CONNECT_WINDOW_MS,
  SHEETS_ABILITIES,
} from './app-connections.service'
import { SHEETS_CLIENT_KEY } from './sheets-app'
import { AppConnectionCleanupTask } from './tasks/app-connection-cleanup.task'

// The six routes through the real router, guards and error filter, on
// in-memory collections with the real AuthService key methods. Only the
// dashboard login is a stand-in: a Bearer token names the user.

const SECRET = 'test-service-secret-at-least-32-chars-long'
const RETURN_URL = 'https://mcp.textbee.dev/oauth/return'
const DAY_MS = 24 * 60 * 60 * 1000
const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('hex')

const validBody = (fields: Row = {}): Row => ({
  appName: 'Claude',
  nameConfirmed: true,
  claimedName: null,
  kind: 'known',
  identityHost: null,
  returnHost: 'claude.ai',
  returnUrl: RETURN_URL,
  clientKey: '5b1f0c2e9a7d4c3b8e6f1a2d',
  ...fields,
})

describe('app connections', () => {
  let app: INestApplication
  let connections: InMemoryModel
  let devices: InMemoryModel
  let apiKeys: InMemoryModel
  let webhooks: InMemoryModel
  let service: AppConnectionsService
  let sendTemplated: jest.Mock
  const users: Record<string, Row> = {}
  const userA = {
    _id: new Types.ObjectId(),
    email: 'sam@example.com',
    emailVerifiedAt: new Date(),
  }
  const userB = { _id: new Types.ObjectId(), email: 'kim@example.com' }
  const banned = {
    _id: new Types.ObjectId(),
    email: 'ban@example.com',
    isBanned: true,
  }
  users.a = userA
  users.b = userB
  users.banned = banned
  const env = { ...process.env }

  beforeAll(async () => {
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined)
    connections = new InMemoryModel(['publicId'])
    devices = new InMemoryModel()
    apiKeys = new InMemoryModel()
    webhooks = new InMemoryModel()
    sendTemplated = jest.fn().mockResolvedValue('sent')
    const none = {} as any
    const auth = new AuthService(
      none,
      { refreshQuietly: jest.fn() } as any,
      none,
      apiKeys as any,
      none,
      none,
      none,
      none,
      none,
      none,
      none,
      none,
      devices as any,
      connections as any,
    )
    service = new AppConnectionsService(
      connections as any,
      devices as any,
      apiKeys as any,
      auth,
      { sendTemplated } as any,
      {
        findOne: jest.fn(async ({ _id }) => {
          const user = Object.values(users).find(
            (entry) => String(entry._id) === String(_id),
          )
          return user ? { ...user } : null
        }),
      } as any,
      webhooks as any,
    )
    const moduleRef = await Test.createTestingModule({
      controllers: [AppConnectionsController],
      providers: [
        { provide: AppConnectionsService, useValue: service },
        ServiceSecretGuard,
        LoginSessionGuard,
      ],
    })
      .overrideGuard(AuthGuard)
      .useValue({
        canActivate: (context: ExecutionContext) => {
          const req = context.switchToHttp().getRequest()
          const presented = req.headers['x-api-key']
          const key = apiKeys.rows.find(
            (row) => row.hashedApiKeySha256 === sha256(String(presented)),
          )
          if (key && !key.revokedAt) req.apiKey = key
          req.user = presented
            ? Object.values(users).find(
                (user) => String(user._id) === String(req.apiKey?.user),
              )
            : users[String(req.headers.authorization).replace('Bearer ', '')]
          if (!req.user)
            throw new HttpException(
              { error: 'Unauthorized', code: 'AUTH_INVALID' },
              401,
            )
          return true
        },
      })
      .compile()
    app = moduleRef.createNestApplication({ logger: false })
    applyApiConventions(app)
    await app.init()
  })

  afterAll(async () => {
    await app?.close()
    jest.restoreAllMocks()
  })

  beforeEach(() => {
    process.env = {
      ...env,
      APP_CONNECTIONS_SERVICE_SECRET: SECRET,
      APP_PUBLIC_URL: 'https://app.textbee.dev',
    }
    delete process.env.APP_CONNECTIONS_RETURN_URLS
    delete process.env.TRUSTED_PROXY
    delete process.env.APP_CONNECTION_IDLE_DAYS
    connections.rows = []
    devices.rows = []
    apiKeys.rows = []
    webhooks.rows = []
    sendTemplated.mockReset().mockResolvedValue('sent')
  })

  afterEach(() => {
    process.env = { ...env }
  })

  const http = () => request(app.getHttpServer())
  const create = (body: Row = validBody(), secret: string | null = SECRET) => {
    const call = http().post('/api/v1/auth/app-connections')
    return (
      secret === null ? call : call.set('x-textbee-service-secret', secret)
    ).send(body)
  }
  const view = (id: string, user = 'a') =>
    http()
      .get(`/api/v1/auth/app-connections/${id}`)
      .set('authorization', `Bearer ${user}`)
  const decide = (
    id: string,
    decision: 'approve' | 'deny',
    user = 'a',
    headers: Row = {},
  ) =>
    http()
      .post(`/api/v1/auth/app-connections/${id}/${decision}`)
      .set({ authorization: `Bearer ${user}`, ...headers })
      .send({})
  const collect = (
    id: string,
    collectToken: string,
    approvalSecret: string,
    secret = SECRET,
  ) =>
    http()
      .post(`/api/v1/auth/app-connections/${id}/collect`)
      .set('x-textbee-service-secret', secret)
      .send({ collectToken, approvalSecret })
  const approvalOf = (returnUrl: string) =>
    new URL(returnUrl).searchParams.get('approval')
  const rowOf = (id: string) =>
    connections.rows.find((row) => row.publicId === id)

  // A request the user allowed, ready to collect
  const allowed = async (body: Row = validBody(), user = 'a') => {
    const created = (await create(body)).body
    const decided = await decide(created.id, 'approve', user)
    return { ...created, approval: approvalOf(decided.body.returnUrl) }
  }
  const unusedSecret = 'x'.repeat(43)

  describe('revoke older keys', () => {
    const revokeOlder = (headers: Row) =>
      http()
        .post('/api/v1/auth/app-connections/revoke-older')
        .set({ 'x-textbee-service-secret': SECRET, ...headers })
    const connect = async (clientKey: string, user = 'a') => {
      const request = await allowed(validBody({ clientKey }), user)
      const res = await collect(
        request.id,
        request.collectToken,
        request.approval,
      )
      const row = apiKeys.rows.find(
        (entry) => String(entry._id) === res.body.keyId,
      )
      // In order, whatever the clock says
      row.createdAt = new Date(1_700_000_000_000 + apiKeys.rows.length * 1000)
      return { key: res.body.apiKey as string, row }
    }
    const CRM = 'c'.repeat(24)
    const OTHER = 'd'.repeat(24)

    it('ends the older keys of the same app and account, and no other key', async () => {
      const first = await connect(CRM)
      const second = await connect(CRM)
      const otherApp = await connect(OTHER)
      const otherUser = await connect(CRM, 'b')
      const own = {
        _id: new Types.ObjectId(),
        user: userA._id,
        createdAt: new Date(0),
      }
      apiKeys.rows.push(own)
      const current = await connect(CRM)
      const newer = await connect(CRM)

      const res = await revokeOlder({ 'x-api-key': current.key })
      expect(res.status).toBe(200)
      expect(res.body).toEqual({ revoked: 2 })
      expect(res.headers['cache-control']).toBe('no-store')
      expect(first.row.revokedAt).toBeInstanceOf(Date)
      expect(second.row.revokedAt).toBeInstanceOf(Date)
      for (const kept of [otherApp.row, otherUser.row, own, current.row]) {
        expect((kept as Row).revokedAt).toBeUndefined()
      }
      // A later connect does its own clean-up
      expect(newer.row.revokedAt).toBeUndefined()

      const again = await revokeOlder({ 'x-api-key': current.key })
      expect(again.body).toEqual({ revoked: 0 })
      expect((await revokeOlder({ 'x-api-key': first.key })).status).toBe(401)
    })

    it('refuses a key without the service secret', async () => {
      const first = await connect(CRM)
      const current = await connect(CRM)
      const withKey = () =>
        http()
          .post('/api/v1/auth/app-connections/revoke-older')
          .set('x-api-key', current.key)
      for (const res of [
        await withKey(),
        await withKey().set('x-textbee-service-secret', 'wrong'),
      ]) {
        expect(res.status).toBe(401)
        expect(res.body).toEqual({ error: 'unauthorized' })
      }
      expect(first.row.revokedAt).toBeUndefined()
    })

    it('refuses a caller that is not a connected app', async () => {
      const res = await revokeOlder({ authorization: 'Bearer a' })
      expect(res.status).toBe(403)
      expect(res.body).toEqual({ error: 'app_key_required' })
    })
  })

  describe('create', () => {
    it('answers 503 app_connections_off while the secret is not set', async () => {
      process.env.APP_CONNECTIONS_SERVICE_SECRET = ''
      const res = await create()
      expect(res.status).toBe(503)
      expect(res.body).toEqual({ error: 'app_connections_off' })
      expect(res.headers['cache-control']).toBe('no-store')
      delete process.env.APP_CONNECTIONS_SERVICE_SECRET
      expect((await create()).status).toBe(503)
      expect(connections.rows).toHaveLength(0)
    })

    it('counts a secret shorter than 32 characters as off, and warns once at boot', async () => {
      const warn = jest
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined)
      process.env.APP_CONNECTIONS_SERVICE_SECRET = 'a'.repeat(31)
      service.onModuleInit()
      expect(warn).toHaveBeenCalledTimes(1)
      expect(String(warn.mock.calls[0][0])).toContain(
        'shorter than 32 characters',
      )
      expect(String(warn.mock.calls[0][0])).not.toContain('a'.repeat(31))
      const res = await create(validBody(), 'a'.repeat(31))
      expect(res.status).toBe(503)
      expect(res.body).toEqual({ error: 'app_connections_off' })

      warn.mockClear()
      process.env.APP_CONNECTIONS_SERVICE_SECRET = SECRET
      service.onModuleInit()
      process.env.APP_CONNECTIONS_SERVICE_SECRET = ''
      service.onModuleInit()
      expect(warn).not.toHaveBeenCalled()
      warn.mockRestore()
    })

    it('answers 401 for a wrong or missing secret', async () => {
      for (const secret of ['wrong', `${SECRET}x`, '', null]) {
        const res = await create(validBody(), secret)
        expect([secret, res.status, res.body]).toEqual([
          secret,
          401,
          { error: 'unauthorized' },
        ])
        expect(res.headers['cache-control']).toBe('no-store')
      }
      expect(connections.rows).toHaveLength(0)
    })

    it.each([
      ['appName', { appName: '' }],
      ['appName', { appName: '   ' }],
      ['appName', { appName: 'x'.repeat(61) }],
      ['appName', { appName: 'Bad\nName' }],
      ['appName', { appName: 42 }],
      ['nameConfirmed', { nameConfirmed: 'true' }],
      ['claimedName', { claimedName: 'y'.repeat(61) }],
      ['claimedName', { claimedName: 'Tab\tName' }],
      ['kind', { kind: 'other' }],
      ['identityHost', { identityHost: 'not a host' }],
      ['identityHost', { identityHost: 'https://n8n.example.com' }],
      ['returnHost', { returnHost: '' }],
      ['returnHost', { returnHost: 'has space.example.com' }],
      ['returnHost', { returnHost: 'a'.repeat(254) }],
      ['returnUrl', { returnUrl: 'https://evil.example.com/oauth/return' }],
      ['returnUrl', { returnUrl: undefined }],
      ['clientKey', { clientKey: 'XYZ' }],
      ['clientKey', { clientKey: '5B1F0C2E9A7D4C3B8E6F1A2D' }],
    ])('answers 400 for a bad %s', async (field, change) => {
      const res = await create(validBody(change))
      expect(res.status).toBe(400)
      expect(res.body).toEqual({ error: 'invalid_request', field })
      expect(connections.rows).toHaveLength(0)
    })

    it('answers 400 body for a body that is not an object', async () => {
      const res = await http()
        .post('/api/v1/auth/app-connections')
        .set('x-textbee-service-secret', SECRET)
        .set('content-type', 'application/json')
        .send('[1]')
      expect(res.status).toBe(400)
      expect(res.body).toEqual({ error: 'invalid_request', field: 'body' })
    })

    it('takes the allowed return pages from the env', async () => {
      process.env.APP_CONNECTIONS_RETURN_URLS =
        'https://mcp.textbee.dev/oauth/return, https://mcp-next.textbee.dev/oauth/return'
      const next = 'https://mcp-next.textbee.dev/oauth/return'
      expect((await create(validBody({ returnUrl: next }))).status).toBe(201)
      process.env.APP_CONNECTIONS_RETURN_URLS = RETURN_URL
      const res = await create(validBody({ returnUrl: next }))
      expect(res.body).toEqual({ error: 'invalid_request', field: 'returnUrl' })
    })

    it('stores a pending request with hashes only and answers the shape of the plan', async () => {
      const before = Date.now()
      const res = await create(
        validBody({
          appName: '  Cursor  ',
          nameConfirmed: false,
          kind: 'app',
          returnHost: 'anysphere.cursor-mcp',
          claimedName: '',
        }),
      )
      expect(res.status).toBe(201)
      expect(res.headers['cache-control']).toBe('no-store')
      expect(res.body.appScope).toBeNull()
      expect(Object.keys(res.body).sort()).toEqual([
        'appScope',
        'approveUrl',
        'collectToken',
        'expiresAt',
        'id',
      ])
      expect(res.body.id).toMatch(/^[A-Za-z0-9_-]{22}$/)
      expect(res.body.collectToken).toMatch(/^[A-Za-z0-9_-]{43}$/)
      expect(res.body.approveUrl).toBe(
        `https://app.textbee.dev/connect-app?id=${res.body.id}&ref=connect-cursor`,
      )
      const expiresAt = new Date(res.body.expiresAt).getTime()
      expect(expiresAt - before).toBeGreaterThanOrEqual(CONNECT_WINDOW_MS)
      expect(expiresAt - Date.now()).toBeLessThanOrEqual(CONNECT_WINDOW_MS)

      const row = rowOf(res.body.id)
      expect(row).toMatchObject({
        status: 'pending',
        appName: 'Cursor',
        nameConfirmed: false,
        kind: 'app',
        returnHost: 'anysphere.cursor-mcp',
        returnUrl: RETURN_URL,
        clientKey: '5b1f0c2e9a7d4c3b8e6f1a2d',
        collectTokenSha256: sha256(res.body.collectToken),
      })
      expect(row).not.toHaveProperty('claimedName')
      expect(row).not.toHaveProperty('identityHost')
      expect(
        row.deleteAt.getTime() - row.createdAt.getTime(),
      ).toBeGreaterThanOrEqual(DAY_MS - 1000)
      expect(JSON.stringify(row)).not.toContain(res.body.collectToken)
    })

    it('makes a new id for every request', async () => {
      const ids = new Set<string>()
      for (let i = 0; i < 5; i++) ids.add((await create()).body.id)
      expect(ids.size).toBe(5)
    })
  })

  describe('get', () => {
    it('shows a pending request with the account facts', async () => {
      devices.seed({ user: userA._id }, { user: userB._id })
      const { id, expiresAt } = (
        await create(
          validBody({
            appName: 'n8n.example.com',
            nameConfirmed: false,
            claimedName: 'n8n',
            kind: 'web',
            identityHost: 'N8N.example.com',
            returnHost: 'n8n.example.com',
          }),
        )
      ).body
      const res = await view(id)
      expect(res.status).toBe(200)
      expect(res.headers['cache-control']).toBe('no-store')
      expect(res.body).toEqual({
        status: 'pending',
        appName: 'n8n.example.com',
        nameConfirmed: false,
        claimedName: 'n8n',
        kind: 'web',
        identityHost: 'n8n.example.com',
        returnHost: 'n8n.example.com',
        appScope: null,
        expiresAt,
        account: {
          email: 'sam@example.com',
          emailVerified: true,
          deviceCount: 1,
        },
      })
      const other = await view(id, 'b')
      expect(other.body.account).toEqual({
        email: 'kim@example.com',
        emailVerified: false,
        deviceCount: 1,
      })
    })

    it('gives null for missing optional names', async () => {
      const { id } = (await create()).body
      const res = await view(id)
      expect(res.body).toMatchObject({
        claimedName: null,
        identityHost: null,
        nameConfirmed: true,
      })
    })

    it('names the scope of textbee for Google Sheets by its client key only', async () => {
      const scopeOf = async (fields: Row) =>
        (await view((await create(validBody(fields))).body.id)).body.appScope
      expect(await scopeOf({ clientKey: SHEETS_CLIENT_KEY })).toBe('sheets')
      expect(
        await scopeOf({ appName: 'Google Sheets', appScope: 'sheets' }),
      ).toBeNull()
    })

    it('shows the decision of the same account again', async () => {
      const { id } = (await create()).body
      await decide(id, 'deny')
      expect((await view(id)).body.status).toBe('denied')
      await decide(id, 'approve')
      expect((await view(id)).body.status).toBe('approved')
    })

    it('answers 409 other_account when another account decided', async () => {
      const { id } = (await create()).body
      await decide(id, 'approve', 'b')
      const res = await view(id)
      expect(res.status).toBe(409)
      expect(res.body).toEqual({ error: 'other_account' })
      expect(res.headers['cache-control']).toBe('no-store')
    })

    it('answers 410 expired after the window, and stores the expiry', async () => {
      const { id } = (await create()).body
      rowOf(id).expiresAt = new Date(Date.now() - 1000)
      const res = await view(id)
      expect(res.status).toBe(410)
      expect(res.body).toEqual({ error: 'expired' })
      expect(rowOf(id).status).toBe('expired')
      expect((await view(id)).body).toEqual({ error: 'expired' })
    })

    it('answers 410 used after the collect', async () => {
      const { id, collectToken, approval } = await allowed()
      expect((await collect(id, collectToken, approval)).status).toBe(200)
      const res = await view(id)
      expect(res.status).toBe(410)
      expect(res.body).toEqual({ error: 'used' })
    })

    it('answers 404 not_found for an unknown or malformed id', async () => {
      for (const id of ['AAAAAAAAAAAAAAAAAAAAAA', 'short', 'a'.repeat(23)]) {
        const res = await view(id)
        expect([id, res.status, res.body]).toEqual([
          id,
          404,
          { error: 'not_found' },
        ])
      }
    })

    it('refuses an API key and a request without a login', async () => {
      const { id } = (await create()).body
      const withKey = await http()
        .get(`/api/v1/auth/app-connections/${id}`)
        .set('authorization', 'Bearer a')
        .set('x-api-key', 'txb_x')
      expect(withKey.status).toBe(401)
      expect(withKey.headers['cache-control']).toBe('no-store')
      expect(
        (await http().get(`/api/v1/auth/app-connections/${id}`)).status,
      ).toBe(401)
    })
  })

  describe('approve and deny', () => {
    it('answers approved with the return page, the id and a new approval secret', async () => {
      const { id } = (await create()).body
      const res = await decide(id, 'approve')
      expect(res.status).toBe(200)
      expect(res.headers['cache-control']).toBe('no-store')
      expect(res.body.status).toBe('approved')
      const url = new URL(res.body.returnUrl)
      expect(`${url.origin}${url.pathname}`).toBe(RETURN_URL)
      expect(url.searchParams.get('id')).toBe(id)
      expect(url.searchParams.get('approval')).toMatch(/^[A-Za-z0-9_-]{43}$/)
      const row = rowOf(id)
      expect(row).toMatchObject({
        status: 'approved',
        approvalSecretSha256: sha256(approvalOf(res.body.returnUrl)),
      })
      expect(String(row.user)).toBe(String(userA._id))
      expect(row.decidedAt).toBeInstanceOf(Date)
      expect(JSON.stringify(row)).not.toContain(approvalOf(res.body.returnUrl))
    })

    it('answers denied with the same return page shape', async () => {
      const { id } = (await create()).body
      const res = await decide(id, 'deny')
      expect(res.status).toBe(200)
      expect(res.body.status).toBe('denied')
      expect(new URL(res.body.returnUrl).searchParams.get('approval')).toMatch(
        /^[A-Za-z0-9_-]{43}$/,
      )
      expect(rowOf(id).status).toBe('denied')
    })

    it('gives a new secret on a repeat click by the same user, and the earlier one stops working', async () => {
      const { id, collectToken } = (await create()).body
      const first = approvalOf((await decide(id, 'approve')).body.returnUrl)
      const second = (await decide(id, 'approve')).body
      expect(second.status).toBe('approved')
      const secondSecret = approvalOf(second.returnUrl)
      expect(secondSecret).not.toBe(first)
      expect((await collect(id, collectToken, first)).status).toBe(404)
      const res = await collect(id, collectToken, secondSecret)
      expect(res.status).toBe(200)
      expect(res.body.status).toBe('approved')
    })

    it('lets the same user change the decision before the collect', async () => {
      const { id, collectToken } = (await create()).body
      await decide(id, 'approve')
      const denied = await decide(id, 'deny')
      expect(denied.body.status).toBe('denied')
      const res = await collect(
        id,
        collectToken,
        approvalOf(denied.body.returnUrl),
      )
      expect(res.body).toEqual({ status: 'denied' })
      expect(apiKeys.rows).toHaveLength(0)
    })

    it('answers 409 other_account to a second account, for approve and deny', async () => {
      const { id } = (await create()).body
      await decide(id, 'approve', 'a')
      for (const decision of ['approve', 'deny'] as const) {
        const res = await decide(id, decision, 'b')
        expect(res.status).toBe(409)
        expect(res.body).toEqual({ error: 'other_account' })
      }
      expect(String(rowOf(id).user)).toBe(String(userA._id))
      expect(rowOf(id).status).toBe('approved')
    })

    it('answers 410 expired after the window', async () => {
      const { id } = (await create()).body
      rowOf(id).expiresAt = new Date(Date.now() - 1)
      for (const decision of ['approve', 'deny'] as const) {
        const res = await decide(id, decision)
        expect(res.status).toBe(410)
        expect(res.body).toEqual({ error: 'expired' })
      }
      expect(rowOf(id)).not.toHaveProperty('user')
    })

    it('answers 410 used after the collect and 404 for an unknown id', async () => {
      const { id, collectToken, approval } = await allowed()
      await collect(id, collectToken, approval)
      expect((await decide(id, 'approve')).body).toEqual({ error: 'used' })
      expect((await decide(id, 'deny')).status).toBe(410)
      expect((await decide('AAAAAAAAAAAAAAAAAAAAAA', 'approve')).status).toBe(
        404,
      )
    })

    it('records the country of the browser that allowed, behind the edge only', async () => {
      process.env.TRUSTED_PROXY = 'cloudflare'
      const { id } = (await create()).body
      await decide(id, 'approve', 'a', { 'cf-ipcountry': 'CA' })
      expect(rowOf(id).approvedFromCountry).toBe('CA')
      await decide(id, 'deny', 'a', { 'cf-ipcountry': 'CA' })
      expect(rowOf(id)).not.toHaveProperty('approvedFromCountry')
    })

    it('refuses Allow for a banned account', async () => {
      const { id } = (await create()).body
      const res = await decide(id, 'approve', 'banned')
      expect(res.status).toBe(403)
      expect(res.body).toEqual({ error: 'account_blocked' })
      expect(rowOf(id).status).toBe('pending')
    })
  })

  describe('collect', () => {
    it('answers 409 pending before any decision', async () => {
      const { id, collectToken } = (await create()).body
      const res = await collect(id, collectToken, unusedSecret)
      expect(res.status).toBe(409)
      expect(res.body).toEqual({ error: 'pending' })
      expect(res.headers['cache-control']).toBe('no-store')
    })

    it('answers denied once and marks the request completed', async () => {
      const { id, collectToken } = (await create()).body
      const approval = approvalOf((await decide(id, 'deny')).body.returnUrl)
      const res = await collect(id, collectToken, approval)
      expect(res.status).toBe(200)
      expect(res.body).toEqual({ status: 'denied' })
      expect(rowOf(id).status).toBe('completed')
      expect((await collect(id, collectToken, approval)).body).toEqual({
        error: 'used',
      })
      expect(apiKeys.rows).toHaveLength(0)
      expect(sendTemplated).not.toHaveBeenCalled()
    })

    it('gives the key once, for the approving account, and stores the connection', async () => {
      const { id, collectToken, approval } = await allowed()
      const res = await collect(id, collectToken, approval)
      expect(res.status).toBe(200)
      expect(res.headers['cache-control']).toBe('no-store')
      expect(Object.keys(res.body).sort()).toEqual([
        'account',
        'apiKey',
        'keyId',
        'status',
      ])
      expect(res.body.status).toBe('approved')
      expect(res.body.account).toEqual({
        id: String(userA._id),
        email: userA.email,
      })
      expect(res.body.apiKey).toMatch(/^txb_[A-Za-z0-9]{32}$/)

      expect(apiKeys.rows).toHaveLength(1)
      const key = apiKeys.rows[0]
      const row = rowOf(id)
      expect(String(key._id)).toBe(res.body.keyId)
      expect(key).toMatchObject({
        source: 'app-connection',
        name: 'Claude',
        hashedApiKeySha256: sha256(res.body.apiKey),
      })
      expect(String(key.user)).toBe(String(userA._id))
      expect(String(key.appConnection)).toBe(String(row._id))
      expect(row.status).toBe('collected')
      expect(String(row.apiKey)).toBe(res.body.keyId)
      expect(row.collectedAt).toBeInstanceOf(Date)
      expect(row).not.toHaveProperty('deleteAt')
    })

    it('gives a scoped key to textbee for Google Sheets only', async () => {
      const collected = async (fields: Row, extra: Row = {}) => {
        const { id, collectToken, approval } = await allowed(validBody(fields))
        const res = await http()
          .post(`/api/v1/auth/app-connections/${id}/collect`)
          .set('x-textbee-service-secret', SECRET)
          .send({ collectToken, approvalSecret: approval, ...extra })
        return apiKeys.rows.find((row) => String(row._id) === res.body.keyId)
      }
      const sheets = await collected({ clientKey: SHEETS_CLIENT_KEY })
      expect(sheets).toMatchObject({
        source: 'app-connection',
        appScope: 'sheets',
      })
      // Neither the name nor a field of the request sets it
      const other = await collected(
        { appName: 'Google Sheets', appScope: 'sheets' },
        { appScope: 'sheets' },
      )
      expect(other).toMatchObject({ source: 'app-connection' })
      expect(other).not.toHaveProperty('appScope')
    })

    it('sends the app connected email without waiting for it', async () => {
      let finish: () => void = () => undefined
      sendTemplated.mockReturnValue(
        new Promise<void>((resolve) => (finish = resolve)),
      )
      const { id, collectToken, approval } = await allowed(
        validBody({
          appName: 'Gemini CLI',
          nameConfirmed: false,
          claimedName: 'Gemini CLI',
          kind: 'local',
        }),
      )
      const res = await collect(id, collectToken, approval)
      expect(res.status).toBe(200)
      expect(sendTemplated).toHaveBeenCalledTimes(1)
      const [mail] = sendTemplated.mock.calls[0]
      expect(mail).toMatchObject({
        key: 'T5',
        vars: {
          keyName: 'Gemini CLI (unconfirmed)',
          abilities: APP_ABILITIES,
          apiKeysUrl: 'https://app.textbee.dev/dashboard',
          changePasswordUrl:
            'https://app.textbee.dev/dashboard/account/change-password',
        },
        meta: { appConnectionId: String(rowOf(id)._id) },
      })
      expect(String(mail.userId)).toBe(String(userA._id))
      expect(mail.vars.connectedAt).toMatch(/UTC$/)
      finish()
    })

    it('says in the email what the key of Google Sheets can do', async () => {
      const { id, collectToken, approval } = await allowed(
        validBody({ appName: 'Google Sheets', clientKey: SHEETS_CLIENT_KEY }),
      )
      await collect(id, collectToken, approval)
      const { abilities } = sendTemplated.mock.calls[0][0].vars
      expect(abilities).toBe(SHEETS_ABILITIES)
      expect(abilities).not.toMatch(/webhook|conversation/)
    })

    it('names an unknown app in the email without dots or slashes', async () => {
      const { id, collectToken, approval } = await allowed(
        validBody({
          appName: 'librechat.example.com',
          nameConfirmed: false,
          claimedName: 'login.example.com/reset',
          kind: 'web',
          returnHost: 'librechat.example.com',
        }),
      )
      await collect(id, collectToken, approval)
      expect(apiKeys.rows[0].name).toBe('login.example.com/reset (unconfirmed)')
      expect(sendTemplated.mock.calls[0][0].vars.keyName).toBe(
        'login example com reset (unconfirmed)',
      )
    })

    it('still hands out the key when the email fails', async () => {
      sendTemplated.mockRejectedValue(new Error('mail down'))
      const { id, collectToken, approval } = await allowed()
      const res = await collect(id, collectToken, approval)
      expect(res.status).toBe(200)
      expect(res.body.status).toBe('approved')
    })

    it.each([
      ['was removed', { removed: true }],
      ['was banned', { isBanned: true }],
      ['asked for deletion', { accountDeletionRequestedAt: new Date() }],
    ])(
      'answers 410 used and makes no key when the account %s after Allow',
      async (_case, change) => {
        const user = { _id: new Types.ObjectId(), email: 'late@example.com' }
        users.late = user
        const { id, collectToken, approval } = await allowed(
          validBody(),
          'late',
        )
        if ('removed' in change) delete users.late
        else Object.assign(users.late, change)
        const res = await collect(id, collectToken, approval)
        delete users.late
        expect(res.status).toBe(410)
        expect(res.body).toEqual({ error: 'used' })
        expect(apiKeys.rows).toHaveLength(0)
        expect(rowOf(id).status).toBe('approved')
        expect(sendTemplated).not.toHaveBeenCalled()
      },
    )

    it('answers 410 used to a repeat and keeps the first key live', async () => {
      const { id, collectToken, approval } = await allowed()
      const first = await collect(id, collectToken, approval)
      const repeat = await collect(id, collectToken, approval)
      expect(repeat.status).toBe(410)
      expect(repeat.body).toEqual({ error: 'used' })
      expect(apiKeys.rows).toHaveLength(1)
      expect(apiKeys.rows[0].revokedAt).toBeUndefined()
      expect(String(apiKeys.rows[0]._id)).toBe(first.body.keyId)
      expect(sendTemplated).toHaveBeenCalledTimes(1)
    })

    it('answers 404 to a wrong collect token, a wrong approval secret or an unknown id', async () => {
      const { id, collectToken, approval } = await allowed()
      const other = (await create()).body
      for (const [target, token, secret] of [
        [id, unusedSecret, approval],
        [id, other.collectToken, approval],
        [id, collectToken, unusedSecret],
        [id, collectToken, 'short'],
        ['AAAAAAAAAAAAAAAAAAAAAA', collectToken, approval],
        [other.id, collectToken, approval],
      ]) {
        const res = await collect(target, token, secret)
        expect(res.status).toBe(404)
        expect(res.body).toEqual({ error: 'not_found' })
      }
      expect(apiKeys.rows).toHaveLength(0)
      expect(rowOf(id).status).toBe('approved')
    })

    it('answers 410 expired after the window, even while pending', async () => {
      const pending = (await create()).body
      rowOf(pending.id).expiresAt = new Date(Date.now() - 1)
      const res = await collect(pending.id, pending.collectToken, unusedSecret)
      expect(res.status).toBe(410)
      expect(res.body).toEqual({ error: 'expired' })
      expect(rowOf(pending.id).status).toBe('expired')

      const approved = await allowed()
      rowOf(approved.id).expiresAt = new Date(Date.now() - 1)
      const late = await collect(
        approved.id,
        approved.collectToken,
        approved.approval,
      )
      expect(late.body).toEqual({ error: 'expired' })
      expect(apiKeys.rows).toHaveLength(0)
    })

    it('keeps a collected request collected after the window', async () => {
      const { id, collectToken, approval } = await allowed()
      await collect(id, collectToken, approval)
      rowOf(id).expiresAt = new Date(Date.now() - 1)
      expect((await collect(id, collectToken, approval)).body).toEqual({
        error: 'used',
      })
      expect(rowOf(id).status).toBe('collected')
    })

    it('gives one live key to two collects at once', async () => {
      const { id, collectToken, approval } = await allowed()
      const results = await Promise.all([
        collect(id, collectToken, approval),
        collect(id, collectToken, approval),
        collect(id, collectToken, approval),
      ])
      const statuses = results.map((res) => res.status).sort()
      expect(statuses).toEqual([200, 410, 410])
      // The claim lets one collect make a key; the others make none
      expect(apiKeys.rows).toHaveLength(1)
      const live = apiKeys.rows.filter((key) => !key.revokedAt)
      expect(live).toHaveLength(1)
      expect(String(live[0]._id)).toBe(
        results.find((res) => res.status === 200).body.keyId,
      )
    })

    it('lets one of several collects started together claim the request', async () => {
      const { id, collectToken, approval } = await allowed()
      const body = { collectToken, approvalSecret: approval }
      // Straight to the service, so every collect reads before any claims
      const results = await Promise.allSettled([
        service.collect(id, body),
        service.collect(id, body),
        service.collect(id, body),
      ])
      const won = results.filter((result) => result.status === 'fulfilled')
      expect(won).toHaveLength(1)
      for (const result of results) {
        if (result.status === 'rejected')
          expect(result.reason.getResponse()).toEqual({ error: 'used' })
      }
      expect(apiKeys.rows).toHaveLength(1)
      expect(apiKeys.rows[0].revokedAt).toBeUndefined()
    })

    it('revokes its key and answers used when the request changed during key creation', async () => {
      const { id, collectToken, approval } = await allowed()
      const auth = (service as any).authService as AuthService
      const real = auth.createAppConnectionKey.bind(auth)
      const spy = jest
        .spyOn(auth, 'createAppConnectionKey')
        .mockImplementation(async (...args) => {
          const key = await real(...args)
          rowOf(id).status = 'expired'
          return key
        })
      const res = await collect(id, collectToken, approval)
      spy.mockRestore()
      expect(res.body).toEqual({ error: 'used' })
      expect(apiKeys.rows).toHaveLength(1)
      expect(apiKeys.rows[0].revokedAt).toBeInstanceOf(Date)
    })

    it('lets a retry collect after key creation failed', async () => {
      const { id, collectToken, approval } = await allowed()
      const auth = (service as any).authService as AuthService
      const spy = jest
        .spyOn(auth, 'createAppConnectionKey')
        .mockRejectedValueOnce(new Error('database down'))
      const failed = await collect(id, collectToken, approval)
      expect(failed.status).toBe(500)
      expect(failed.body).toEqual({ error: 'server_error' })
      expect(rowOf(id).status).toBe('approved')
      spy.mockRestore()
      const retry = await collect(id, collectToken, approval)
      expect(retry.status).toBe(200)
      expect(apiKeys.rows).toHaveLength(1)
    })

    it('makes no key when the window closes between the read and the claim', async () => {
      const { id, collectToken, approval } = await allowed()
      // The window closes while the account is read
      const findOne = (service as any).usersService.findOne as jest.Mock
      const real = findOne.getMockImplementation()
      findOne.mockImplementationOnce(async (...args: unknown[]) => {
        rowOf(id).expiresAt = new Date(Date.now() - 1)
        return real(...args)
      })
      const res = await collect(id, collectToken, approval)
      expect(res.status).toBe(410)
      expect(res.body).toEqual({ error: 'expired' })
      expect(rowOf(id).status).toBe('expired')
      expect(apiKeys.rows).toHaveLength(0)
    })

    it('does not complete a denial after the window closed', async () => {
      const { id, collectToken } = (await create()).body
      const denied = await decide(id, 'deny')
      const approval = approvalOf(denied.body.returnUrl)
      const model = (service as any).appConnectionModel
      const real = model.updateOne.bind(model)
      const spy = jest
        .spyOn(model, 'updateOne')
        .mockImplementationOnce((...args: unknown[]) => {
          rowOf(id).expiresAt = new Date(Date.now() - 1)
          return real(...args)
        })
      const res = await collect(id, collectToken, approval)
      spy.mockRestore()
      expect(res.body).toEqual({ error: 'expired' })
      expect(rowOf(id).status).toBe('expired')
    })

    it('revokes a key stored before key creation failed, and the retry gets the only live key', async () => {
      const { id, collectToken, approval } = await allowed()
      const auth = (service as any).authService as AuthService
      const real = auth.createAppConnectionKey.bind(auth)
      const spy = jest
        .spyOn(auth, 'createAppConnectionKey')
        .mockImplementationOnce(async (...args) => {
          await real(...args)
          throw new Error('connection lost after the write')
        })
      expect((await collect(id, collectToken, approval)).status).toBe(500)
      expect(rowOf(id).status).toBe('approved')
      spy.mockRestore()
      const retry = await collect(id, collectToken, approval)
      expect(retry.status).toBe(200)
      expect(apiKeys.rows).toHaveLength(2)
      const live = apiKeys.rows.filter((key) => !key.revokedAt)
      expect(live).toHaveLength(1)
      expect(String(live[0]._id)).toBe(retry.body.keyId)
    })

    it('revokes the new key when storing the collected request fails', async () => {
      const { id, collectToken, approval } = await allowed()
      const model = (service as any).appConnectionModel
      const real = model.updateOne.bind(model)
      const spy = jest
        .spyOn(model, 'updateOne')
        .mockImplementation((filter: Row, update: Row) => {
          if ((update as any).$set?.status === 'collected') {
            return Promise.reject(new Error('database down'))
          }
          return real(filter, update)
        })
      const res = await collect(id, collectToken, approval)
      spy.mockRestore()
      expect(res.status).toBe(500)
      expect(apiKeys.rows).toHaveLength(1)
      expect(apiKeys.rows[0].revokedAt).toBeInstanceOf(Date)
      // Not reopened: a retry hands out no key
      expect((await collect(id, collectToken, approval)).body).toEqual({
        error: 'used',
      })
    })

    it('answers 401 and 503 by the service secret', async () => {
      const { id, collectToken, approval } = await allowed()
      expect((await collect(id, collectToken, approval, 'wrong')).body).toEqual(
        { error: 'unauthorized' },
      )
      const browser = await http()
        .post(`/api/v1/auth/app-connections/${id}/collect`)
        .set('authorization', 'Bearer a')
        .send({ collectToken, approvalSecret: approval })
      expect(browser.status).toBe(401)
      process.env.APP_CONNECTIONS_SERVICE_SECRET = ''
      const off = await collect(id, collectToken, approval)
      expect(off.status).toBe(503)
      expect(off.body).toEqual({ error: 'app_connections_off' })
      expect(apiKeys.rows).toHaveLength(0)
    })

    it.each([
      [
        'a known app',
        { appName: 'ChatGPT', nameConfirmed: true, kind: 'known' },
        'ChatGPT',
      ],
      [
        'a known scheme',
        { appName: 'Cursor', nameConfirmed: false, kind: 'app' },
        'Cursor',
      ],
      [
        'an unknown web app',
        {
          appName: 'librechat.example.com',
          nameConfirmed: false,
          kind: 'web',
          claimedName: 'LibreChat MCP Client',
        },
        'LibreChat MCP Client (unconfirmed)',
      ],
      [
        'a local app without a name',
        {
          appName: 'an app on your computer',
          nameConfirmed: false,
          kind: 'local',
        },
        'an app on your computer (unconfirmed)',
      ],
    ])('names the key for %s', async (_case, fields, name) => {
      const { id, collectToken, approval } = await allowed(validBody(fields))
      await collect(id, collectToken, approval)
      expect(apiKeys.rows[0].name).toBe(name)
    })
  })

  describe('clean-up of idle keys', () => {
    const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS)
    const appKey = (fields: Row) =>
      apiKeys.seed({ source: 'app-connection', user: userA._id, ...fields })

    it('revokes only live app connection keys idle past the limit', async () => {
      const usedLongAgo = appKey({
        createdAt: daysAgo(200),
        lastUsedAt: daysAgo(91),
      })
      const neverUsed = appKey({ createdAt: daysAgo(91) })
      const usedRecently = appKey({
        createdAt: daysAgo(200),
        lastUsedAt: daysAgo(10),
      })
      const newAndUnused = appKey({ createdAt: daysAgo(5) })
      const oldRevoke = daysAgo(120)
      const alreadyRevoked = appKey({
        createdAt: daysAgo(300),
        lastUsedAt: daysAgo(200),
        revokedAt: oldRevoke,
      })
      const dashboardKey = apiKeys.seed({
        user: userA._id,
        createdAt: daysAgo(400),
        lastUsedAt: daysAgo(300),
      })
      const phoneKey = apiKeys.seed({
        source: 'device-link',
        user: userA._id,
        createdAt: daysAgo(400),
      })

      const now = new Date()
      await expect(service.revokeIdleKeys(now)).resolves.toBe(2)

      expect(usedLongAgo.revokedAt).toBe(now)
      expect(neverUsed.revokedAt).toBe(now)
      for (const key of [usedRecently, newAndUnused, dashboardKey, phoneKey]) {
        expect(key.revokedAt).toBeUndefined()
      }
      expect(alreadyRevoked.revokedAt).toBe(oldRevoke)
    })

    it('reads the limit from APP_CONNECTION_IDLE_DAYS, with 90 as the default', async () => {
      const key = appKey({ createdAt: daysAgo(40), lastUsedAt: daysAgo(40) })
      process.env.APP_CONNECTION_IDLE_DAYS = 'not a number'
      await expect(service.revokeIdleKeys()).resolves.toBe(0)
      process.env.APP_CONNECTION_IDLE_DAYS = '30'
      await expect(service.revokeIdleKeys()).resolves.toBe(1)
      expect(key.revokedAt).toBeInstanceOf(Date)
    })

    it('works in batches of 500', async () => {
      for (let i = 0; i < CLEANUP_BATCH_SIZE * 2 + 3; i++)
        appKey({ createdAt: daysAgo(100) })
      const find = jest.spyOn(apiKeys, 'find')
      const updateMany = jest.spyOn(apiKeys, 'updateMany')
      await expect(service.revokeIdleKeys()).resolves.toBe(
        CLEANUP_BATCH_SIZE * 2 + 3,
      )
      expect(find).toHaveBeenCalledTimes(3)
      for (const call of find.mock.calls)
        expect(call[2]).toEqual({ sort: { _id: 1 }, limit: CLEANUP_BATCH_SIZE })
      for (const call of updateMany.mock.calls) {
        expect((call[0] as Row)._id.$in.length).toBeLessThanOrEqual(
          CLEANUP_BATCH_SIZE,
        )
        expect((call[0] as Row).source).toBe('app-connection')
      }
      find.mockRestore()
      updateMany.mockRestore()
    })

    describe('an app with a live webhook', () => {
      const connect = (clientKey: string, fields: Row = {}) => {
        const connection = connections.seed({
          publicId: `p${Math.random()}`,
          status: 'collected',
          user: userA._id,
          clientKey,
          ...fields,
        })
        return appKey({
          createdAt: daysAgo(100),
          appConnection: connection._id,
          user: connection.user,
        })
      }
      const hook = (fields: Row) =>
        webhooks.seed({ user: userA._id, isActive: true, deletedAt: null, ...fields })

      it('keeps every key of the same app, and no other key', async () => {
        const creator = connect('ck-a')
        const reconnected = connect('ck-a')
        const otherApp = connect('ck-b')
        const otherAccount = connect('ck-a', { user: userB._id })
        hook({ createdByApiKey: creator._id, createdByClientKey: 'ck-a' })

        await expect(service.revokeIdleKeys()).resolves.toBe(2)
        expect(creator.revokedAt).toBeUndefined()
        expect(reconnected.revokedAt).toBeUndefined()
        expect(otherApp.revokedAt).toBeInstanceOf(Date)
        expect(otherAccount.revokedAt).toBeInstanceOf(Date)
      })

      it('keeps the key when the key that added the webhook was deleted', async () => {
        const current = connect('ck-a')
        hook({ createdByApiKey: new Types.ObjectId(), createdByClientKey: 'ck-a' })
        await expect(service.revokeIdleKeys()).resolves.toBe(0)
        expect(current.revokedAt).toBeUndefined()
      })

      it('finds the app of a webhook without a stored clientKey by its creator key', async () => {
        const creator = connect('ck-a')
        creator.revokedAt = daysAgo(50)
        const reconnected = connect('ck-a')
        const otherApp = connect('ck-b')
        hook({ createdByApiKey: creator._id })

        await expect(service.revokeIdleKeys()).resolves.toBe(1)
        expect(reconnected.revokedAt).toBeUndefined()
        expect(otherApp.revokedAt).toBeInstanceOf(Date)
      })

      it.each([
        ['paused', { isActive: false }],
        ['deleted', { isActive: false, deletedAt: new Date() }],
      ])('ends the key when the webhook is %s', async (_name, state) => {
        const key = connect('ck-a')
        hook({ createdByApiKey: key._id, createdByClientKey: 'ck-a', ...state })
        await expect(service.revokeIdleKeys()).resolves.toBe(1)
        expect(key.revokedAt).toBeInstanceOf(Date)
      })

      it('ends the key when the only webhooks are the user\'s own', async () => {
        const key = connect('ck-a')
        hook({})
        hook({ createdByApiKey: apiKeys.seed({ user: userA._id })._id })
        await expect(service.revokeIdleKeys()).resolves.toBe(1)
        expect(key.revokedAt).toBeInstanceOf(Date)
      })

      it('goes past a full batch of kept keys', async () => {
        for (let i = 0; i < CLEANUP_BATCH_SIZE; i++) connect('ck-a')
        hook({ createdByApiKey: new Types.ObjectId(), createdByClientKey: 'ck-a' })
        const last = connect('ck-b')
        await expect(service.revokeIdleKeys()).resolves.toBe(1)
        expect(last.revokedAt).toBeInstanceOf(Date)
      })
    })

    it('revokes live app keys older than a day whose request was never stored as collected', async () => {
      const row = (status: string) =>
        connections.seed({ publicId: `p${Math.random()}`, status })
      const collectedRow = row('collected')
      const collectingRow = row('collecting')
      const approvedRow = row('approved')
      const kept = appKey({
        createdAt: daysAgo(2),
        appConnection: collectedRow._id,
        lastUsedAt: new Date(),
      })
      collectedRow.apiKey = kept._id
      // A second key of the same request, never handed out
      const notHandedOut = appKey({
        createdAt: daysAgo(2),
        appConnection: collectedRow._id,
      })
      const youngNotHandedOut = appKey({
        createdAt: new Date(Date.now() - 60 * 60 * 1000),
        appConnection: collectedRow._id,
      })
      const stuck = appKey({
        createdAt: daysAgo(2),
        appConnection: collectingRow._id,
        lastUsedAt: new Date(),
      })
      const notCollected = appKey({
        createdAt: daysAgo(3),
        appConnection: approvedRow._id,
      })
      const rowGone = appKey({
        createdAt: daysAgo(2),
        appConnection: new Types.ObjectId(),
      })
      const noRow = appKey({ createdAt: daysAgo(2) })
      const young = appKey({ createdAt: new Date(Date.now() - 60 * 60 * 1000) })
      const oldRevoke = daysAgo(5)
      const revokedOrphan = appKey({
        createdAt: daysAgo(10),
        revokedAt: oldRevoke,
      })
      const dashboardKey = apiKeys.seed({
        user: userA._id,
        createdAt: daysAgo(10),
      })
      const phoneKey = apiKeys.seed({
        source: 'device-link',
        user: userA._id,
        createdAt: daysAgo(10),
      })

      const now = new Date()
      await expect(service.revokeOrphanKeys(now)).resolves.toBe(5)

      for (const key of [stuck, notCollected, rowGone, noRow, notHandedOut])
        expect(key.revokedAt).toBe(now)
      for (const key of [
        kept,
        young,
        youngNotHandedOut,
        dashboardKey,
        phoneKey,
      ])
        expect(key.revokedAt).toBeUndefined()
      expect(revokedOrphan.revokedAt).toBe(oldRevoke)
    })

    it('walks every live app key in batches, past batches with nothing to revoke', async () => {
      for (let i = 0; i < CLEANUP_BATCH_SIZE + 10; i++) {
        const collectedRow = connections.seed({
          publicId: `kept${i}`,
          status: 'collected',
        })
        const key = appKey({
          createdAt: daysAgo(2),
          appConnection: collectedRow._id,
        })
        collectedRow.apiKey = key._id
      }
      for (let i = 0; i < 3; i++) appKey({ createdAt: daysAgo(2) })
      const find = jest.spyOn(apiKeys, 'find')
      await expect(service.revokeOrphanKeys()).resolves.toBe(3)
      expect(find).toHaveBeenCalledTimes(2)
      for (const call of find.mock.calls) {
        expect(call[2]).toEqual({ sort: { _id: 1 }, limit: CLEANUP_BATCH_SIZE })
      }
      find.mockRestore()
      expect(apiKeys.rows.filter((key) => key.revokedAt)).toHaveLength(3)
    })

    it('logs the count from the daily task and never throws', async () => {
      appKey({ createdAt: daysAgo(100) })
      const log = jest
        .spyOn(Logger.prototype, 'log')
        .mockImplementation(() => undefined)
      const task = new AppConnectionCleanupTask(service)
      await task.revokeIdleKeys()
      expect(log).toHaveBeenCalledWith(
        'Revoked 1 idle and 0 orphaned app connection keys',
      )
      const failing = new AppConnectionCleanupTask({
        revokeIdleKeys: jest.fn().mockRejectedValue(new Error('down')),
        revokeOrphanKeys: jest.fn().mockResolvedValue(0),
      } as any)
      await expect(failing.revokeIdleKeys()).resolves.toBeUndefined()
      log.mockRestore()
    })
  })
})
