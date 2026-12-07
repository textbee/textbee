import { createHash } from 'crypto'
import { ThrottlerByIpGuard } from './throttle-by-ip.guard'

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
