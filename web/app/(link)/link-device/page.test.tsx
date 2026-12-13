import { Smartphone } from 'lucide-react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import LinkDevicePanel from './link-device-panel'
import SignedOutPanel from '../(components)/signed-out-panel'

const getServerSession = vi.hoisted(() => vi.fn())
vi.mock('next-auth', () => ({ getServerSession }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))

async function renderPage(params: Record<string, string | string[]>) {
  const { default: LinkDevicePage } = await import('./page')
  return (await LinkDevicePage({
    searchParams: Promise.resolve(params),
  })) as ReactElement<Record<string, unknown>>
}

beforeEach(() => getServerSession.mockReset())

describe('link page on the server', () => {
  it('shows the signed-out state with the way back to this page', async () => {
    getServerSession.mockResolvedValue(null)
    const page = await renderPage({ code: 'K7QX-2M9P' })
    expect(page.type).toBe(SignedOutPanel)
    expect(page.props.icon).toMatchObject({ type: Smartphone })
    expect(page.props.returnTo).toBe('/link-device?code=K7QX-2M9P')
  })

  it('keeps every query value in the way back', async () => {
    getServerSession.mockResolvedValue(null)
    const page = await renderPage({ code: 'K7QX-2M9P', utm: ['a', 'b'] })
    expect(page.props.returnTo).toBe('/link-device?code=K7QX-2M9P&utm=a&utm=b')
  })

  it('hands the address code and the session email to the panel', async () => {
    getServerSession.mockResolvedValue({ user: { email: 'jane@example.com' } })
    const page = await renderPage({ code: 'K7QX-2M9P' })
    expect(page.type).toBe(LinkDevicePanel)
    expect(page.props).toEqual({
      addressCode: 'K7QX-2M9P',
      preferredDevice: undefined,
      returnUrl: null,
      sessionEmail: 'jane@example.com',
      sessionName: '',
    })
  })

  it('hands a valid device id and the way back to a known app to the panel', async () => {
    getServerSession.mockResolvedValue({ user: { email: 'jane@example.com' } })
    const page = await renderPage({
      code: 'K7QX-2M9P',
      device: '665F1C2AB3D4E5F6A7B8C9D0',
      from: 'app',
      app: 'com.vernu.sms.dev',
    })
    expect(page.props.preferredDevice).toBe('665f1c2ab3d4e5f6a7b8c9d0')
    expect(page.props.returnUrl).toMatch(
      /^intent:\/\/device-link\/done#Intent;scheme=textbee;package=com\.vernu\.sms\.dev;S\.browser_fallback_url=[^;]+%2Fdashboard;end$/
    )
  })

  it.each([
    [{ from: 'app', app: 'com.example.other' }],
    [{ from: 'web', app: 'com.vernu.sms' }],
    [{ app: 'com.vernu.sms' }],
    [{ from: 'app' }],
  ])('ignores %p as a way back to the app', async (params) => {
    getServerSession.mockResolvedValue({ user: { email: 'jane@example.com' } })
    const page = await renderPage({ code: 'K7QX-2M9P', ...params })
    expect(page.props.returnUrl).toBeNull()
  })

  it('ignores a device value that is not a device id', async () => {
    getServerSession.mockResolvedValue({ user: { email: 'jane@example.com' } })
    const page = await renderPage({ code: 'K7QX-2M9P', device: 'x"><script>' })
    expect(page.props.preferredDevice).toBeUndefined()
  })

  it('keeps the app markers in the way back through login', async () => {
    getServerSession.mockResolvedValue(null)
    const page = await renderPage({ code: 'K7QX-2M9P', from: 'app', app: 'com.vernu.sms' })
    expect(page.props.returnTo).toBe('/link-device?code=K7QX-2M9P&from=app&app=com.vernu.sms')
  })

  it('passes no code when the address has none', async () => {
    getServerSession.mockResolvedValue({ user: { email: 'jane@example.com' } })
    const page = await renderPage({})
    expect(page.props.addressCode).toBeUndefined()
    // The panel builds the way back from the address when it is needed
    expect(page.props.returnTo).toBeUndefined()
  })
})

describe('link page headers', () => {
  it('refuses frames on every page and sends no referrer from the link and connect pages', async () => {
    const loadConfig = (await import('../../../next.config.js')).default as (
      phase: string
    ) => { headers: () => Promise<Array<{ source: string; headers: unknown[] }>> }
    const config = loadConfig('phase-development-server')
    const rules = await config.headers()
    expect(rules).toEqual([
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
        ],
      },
      {
        source: '/link-device',
        headers: [
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
        ],
      },
      {
        source: '/connect-app',
        headers: [
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
        ],
      },
    ])
  })
})
