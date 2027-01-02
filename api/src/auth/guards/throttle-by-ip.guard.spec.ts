import { Controller, Get, INestApplication } from '@nestjs/common'
import { APP_GUARD } from '@nestjs/core'
import { Test } from '@nestjs/testing'
import { ThrottlerModule, ThrottlerStorage } from '@nestjs/throttler'
import { createHash } from 'crypto'
import request from 'supertest'
import { SERVICE_THROTTLER, THROTTLERS, ThrottlerByIpGuard } from './throttle-by-ip.guard'

/*
 * The limiter keyed on the raw forwarded header, which any hop can append to,
 * and behind an edge network that made every caller look like the edge. It
 * now keys on the caller the edge names, reduced to one value per network so
 * a client cannot shed its count by rotating inside its IPv6 allocation.
 */
describe('ThrottlerByIpGuard', () => {
  const guard = new (ThrottlerByIpGuard as any)({}, {}, {}) as any
  const key = (req: any) => guard.extractIP(req)

  const ORIGINAL = process.env.TRUSTED_PROXY
  afterEach(() => {
    if (ORIGINAL === undefined) delete process.env.TRUSTED_PROXY
    else process.env.TRUSTED_PROXY = ORIGINAL
  })

  it('keys on the caller the edge names, not the proxy hop', () => {
    process.env.TRUSTED_PROXY = 'cloudflare'
    expect(
      key({ ip: '10.0.0.1', headers: { 'cf-connecting-ip': '203.0.113.9' } }),
    ).toBe('203.0.113.9')
  })

  it('gives one key to a whole IPv6 network', () => {
    process.env.TRUSTED_PROXY = 'cloudflare'
    const first = key({
      ip: '10.0.0.1',
      headers: { 'cf-connecting-ip': '2001:db8:1:2:3:4:5:6' },
    })
    const second = key({
      ip: '10.0.0.1',
      headers: { 'cf-connecting-ip': '2001:db8:1:2:ffff::9' },
    })

    expect(first).toBe('2001:db8:1:2::/64')
    expect(second).toBe(first)
  })

  it('separates different IPv6 networks', () => {
    process.env.TRUSTED_PROXY = 'cloudflare'
    expect(
      key({
        ip: '10.0.0.1',
        headers: { 'cf-connecting-ip': '2001:db8:1:3::1' },
      }),
    ).not.toBe(
      key({
        ip: '10.0.0.1',
        headers: { 'cf-connecting-ip': '2001:db8:1:2::1' },
      }),
    )
  })

  it('ignores the forwarded chain, which the caller controls', () => {
    expect(
      key({
        ip: '203.0.113.9',
        headers: { 'x-forwarded-for': '1.2.3.4, 5.6.7.8' },
      }),
    ).toBe('203.0.113.9')
  })

  it('still produces a key when the address does not parse', () => {
    expect(key({ ip: 'unix:/tmp/sock', headers: {} })).toBe('unix:/tmp/sock')
  })
})

describe('ThrottlerByIpGuard tracker for the hosted MCP server', () => {
  const guard = new (ThrottlerByIpGuard as any)({}, {}, {}) as any
  const tracker = (headers: Record<string, string>) =>
    guard.getTracker({ ip: '203.0.113.9', headers })
  const keyTracker = (key: string) =>
    `key:${createHash('sha256').update(key).digest('hex')}`

  const ORIGINAL = process.env.APP_CONNECTIONS_SERVICE_SECRET
  beforeEach(() => {
    process.env.APP_CONNECTIONS_SERVICE_SECRET = 'service-secret-of-at-least-32-characters'
  })
  afterEach(() => {
    if (ORIGINAL === undefined) delete process.env.APP_CONNECTIONS_SERVICE_SECRET
    else process.env.APP_CONNECTIONS_SERVICE_SECRET = ORIGINAL
  })

  it('counts per API key when the right secret and a key come together', async () => {
    await expect(
      tracker({ 'x-textbee-service-secret': 'service-secret-of-at-least-32-characters', 'x-api-key': 'txb_one' }),
    ).resolves.toBe(keyTracker('txb_one'))
    await expect(
      tracker({ 'x-textbee-service-secret': 'service-secret-of-at-least-32-characters', 'x-api-key': 'txb_two' }),
    ).resolves.not.toBe(keyTracker('txb_one'))
  })

  it('never puts the key itself in the tracker', async () => {
    const value = await tracker({
      'x-textbee-service-secret': 'service-secret-of-at-least-32-characters',
      'x-api-key': 'txb_one',
    })
    expect(value).not.toContain('txb_one')
  })

  it('counts per address with a wrong secret', async () => {
    await expect(
      tracker({ 'x-textbee-service-secret': 'wrong', 'x-api-key': 'txb_one' }),
    ).resolves.toBe('203.0.113.9')
  })

  it('counts per address without an API key', async () => {
    await expect(tracker({ 'x-textbee-service-secret': 'service-secret-of-at-least-32-characters' })).resolves.toBe(
      '203.0.113.9',
    )
  })

  it('counts per address with a key but no secret', async () => {
    await expect(tracker({ 'x-api-key': 'txb_one' })).resolves.toBe('203.0.113.9')
  })

  it('counts per address when the secret is not set, whatever the header says', async () => {
    process.env.APP_CONNECTIONS_SERVICE_SECRET = ''
    await expect(tracker({ 'x-textbee-service-secret': '', 'x-api-key': 'txb_one' })).resolves.toBe(
      '203.0.113.9',
    )
    delete process.env.APP_CONNECTIONS_SERVICE_SECRET
    await expect(
      tracker({ 'x-textbee-service-secret': 'undefined', 'x-api-key': 'txb_one' }),
    ).resolves.toBe('203.0.113.9')
  })
})

describe('throttlers of the app', () => {
  it('has the per-address count and the server cap', () => {
    expect(THROTTLERS).toEqual([
      { name: 'service', ttl: 60_000, limit: 20_000 },
      { ttl: 60_000, limit: 500 },
    ])
  })
})

describe('ThrottlerByIpGuard counts through the router', () => {
  const SECRET = 'service-secret-of-at-least-32-characters'
  const ORIGINAL = process.env.APP_CONNECTIONS_SERVICE_SECRET
  let app: INestApplication

  @Controller('probe')
  class ProbeController {
    @Get()
    probe() {
      return { ok: true }
    }
  }

  // Small limits: 2 a minute per address or key, 4 a minute for the server
  const build = async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        // Same order as THROTTLERS: the server cap first
        ThrottlerModule.forRoot([
          { name: SERVICE_THROTTLER, ttl: 60_000, limit: 4 },
          { ttl: 60_000, limit: 2 },
        ]),
      ],
      controllers: [ProbeController],
      providers: [{ provide: APP_GUARD, useClass: ThrottlerByIpGuard }],
    }).compile()
    app = moduleRef.createNestApplication({ logger: false })
    await app.init()
  }

  beforeEach(async () => {
    process.env.APP_CONNECTIONS_SERVICE_SECRET = SECRET
    await build()
  })
  afterEach(async () => {
    await app?.close()
    if (ORIGINAL === undefined) delete process.env.APP_CONNECTIONS_SERVICE_SECRET
    else process.env.APP_CONNECTIONS_SERVICE_SECRET = ORIGINAL
  })

  const probe = (headers: Record<string, string> = {}) =>
    request(app.getHttpServer()).get('/probe').set(headers)
  const server = (key: string) => probe({ 'x-textbee-service-secret': SECRET, 'x-api-key': key })

  it('caps all server calls together, so fresh key values cannot add counters without end', async () => {
    const statuses: number[] = []
    for (let i = 0; i < 6; i++) statuses.push((await server(`txb_random_${i}`)).status)
    expect(statuses).toEqual([200, 200, 200, 200, 429, 429])
    // One server counter and four per-key counters: refused calls add none
    const storage = app.get(ThrottlerStorage) as unknown as { storage: Map<string, unknown> }
    expect(storage.storage.size).toBe(5)
  })

  it('keeps the per-key count for server calls', async () => {
    const statuses = [
      (await server('txb_one')).status,
      (await server('txb_one')).status,
      (await server('txb_one')).status,
      (await server('txb_two')).status,
    ]
    expect(statuses).toEqual([200, 200, 429, 200])
  })

  it('never applies the server cap to other calls', async () => {
    const res = await probe({ 'x-textbee-service-secret': 'wrong', 'x-api-key': 'txb_one' })
    expect(res.status).toBe(200)
    expect(res.headers).not.toHaveProperty('x-ratelimit-limit-service')
    expect((await probe()).status).toBe(200)
    // Third call from the same address within the minute
    expect((await probe()).status).toBe(429)
  })

  it('counts server calls in the server cap only with the right secret', async () => {
    const res = await server('txb_one')
    expect(res.headers['x-ratelimit-limit-service']).toBe('4')
  })
})
