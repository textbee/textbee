import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
// Next's own matcher compiler, the one the build uses for config.matcher
import * as staticInfo from 'next/dist/build/analysis/get-page-static-info'
import { config, proxy } from './proxy'

const getToken = vi.hoisted(() => vi.fn())
vi.mock('next-auth/jwt', () => ({ getToken }))

const { getMiddlewareMatchers } = staticInfo as unknown as {
  getMiddlewareMatchers: (
    matcher: string | string[],
    nextConfig: Record<string, unknown>
  ) => Array<{ regexp: string }>
}

const matchers = getMiddlewareMatchers(config.matcher, {}).map(
  ({ regexp }) => new RegExp(regexp)
)
const runsProxy = (pathname: string) => matchers.some((re) => re.test(pathname))

describe('proxy matcher', () => {
  it('skips /version, so the build id answer stays public and cheap', () => {
    expect(runsProxy('/version')).toBe(false)
  })

  it.each([
    '/version/',
    '/versions',
    '/version/x',
    '/versionx',
    '/version.json',
    '/dashboard/version',
    '/api/version',
    '/dashboard',
    '/',
  ])('still runs for %s', (pathname) => {
    expect(runsProxy(pathname)).toBe(true)
  })
})

describe('signed-in visit to login or register', () => {
  const ORIGIN = 'https://app.textbee.dev'
  const target = async (path: string) => {
    const response = await proxy(new NextRequest(`${ORIGIN}${path}`))
    return response.headers.get('location')
  }

  beforeEach(() => {
    getToken.mockResolvedValue({ sub: 'user-1' })
  })

  it.each(['/login', '/register'])('returns %s to the link page it came from, code kept', async (page) => {
    expect(
      await target(`${page}?redirect=${encodeURIComponent('/link-device?code=K7QX-2M9P&from=app')}`)
    ).toBe(`${ORIGIN}/link-device?code=K7QX-2M9P&from=app`)
  })

  it.each(['/login', '/register'])('returns %s to the app connect page it came from, id kept', async (page) => {
    expect(
      await target(`${page}?redirect=${encodeURIComponent('/connect-app?id=q3Jx0sV8n2LwYbE5aT7cKw')}`)
    ).toBe(`${ORIGIN}/connect-app?id=q3Jx0sV8n2LwYbE5aT7cKw`)
  })

  it.each([
    ['no redirect', '/login'],
    ['another page of the site', `/login?redirect=${encodeURIComponent('/dashboard/account')}`],
    ['another site', `/login?redirect=${encodeURIComponent('https://example.com/link-device')}`],
    ['a path that leaves the site', `/login?redirect=${encodeURIComponent('//example.com/link-device')}`],
    ['a look-alike path', `/register?redirect=${encodeURIComponent('/link-devices')}`],
    ['a look-alike connect path', `/login?redirect=${encodeURIComponent('/connect-apps?id=x')}`],
    ['another site with the connect path', `/login?redirect=${encodeURIComponent('https://example.com/connect-app?id=x')}`],
  ])('goes to the dashboard for %s', async (_name, path) => {
    expect(await target(path)).toBe(`${ORIGIN}/dashboard`)
  })

  it('leaves a signed-out visit on the login page', async () => {
    getToken.mockResolvedValue(null)
    expect(
      await target(`/login?redirect=${encodeURIComponent('/link-device?code=K7QX-2M9P')}`)
    ).toBeNull()
  })
})
