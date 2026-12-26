import { Plug } from 'lucide-react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
import SignedOutPanel from '../(components)/signed-out-panel'
import ConnectAppPanel from './connect-app-panel'

const getServerSession = vi.hoisted(() => vi.fn())
vi.mock('next-auth', () => ({ getServerSession }))
vi.mock('@/lib/auth', () => ({ authOptions: {} }))

const ID = 'q3Jx0sV8n2LwYbE5aT7cKw'

async function renderPage(params: Record<string, string | string[]>) {
  const { default: ConnectAppPage } = await import('./page')
  return (await ConnectAppPage({
    searchParams: Promise.resolve(params),
  })) as ReactElement<Record<string, unknown>>
}

beforeEach(() => getServerSession.mockReset())
afterEach(() => vi.unstubAllEnvs())

describe('connect page on the server', () => {
  it('asks a signed-out visitor to sign in and come back with the id only', async () => {
    getServerSession.mockResolvedValue(null)
    const page = await renderPage({ id: ID, utm: 'x' })
    expect(page.type).toBe(SignedOutPanel)
    expect(page.props).toEqual({
      title: 'Log in or create a free account to connect your app',
      returnTo: `/connect-app?id=${ID}`,
      framedText: 'Open this page in its own browser tab to connect your app.',
      icon: expect.objectContaining({ type: Plug }),
    })
  })

  it('hands the id and the session email to the panel', async () => {
    getServerSession.mockResolvedValue({ user: { email: 'sam@example.com' } })
    const page = await renderPage({ id: [ID, 'other'] })
    expect(page.type).toBe(ConnectAppPanel)
    expect(page.props).toEqual({ id: ID, sessionEmail: 'sam@example.com' })
    // Keyed by the id, so another request never reuses the shown one
    expect(page.key).toBe(ID)
  })

  it('links to the self-hosted page with the id, signed in or not', async () => {
    vi.stubEnv('SELF_HOSTED_CONNECT_URL', 'https://mcp.example.com/oauth/self-hosted')
    const href = `https://mcp.example.com/oauth/self-hosted?id=${ID}`
    getServerSession.mockResolvedValue(null)
    expect((await renderPage({ id: ID })).props.other).toEqual({
      href,
      label: 'Use a self-hosted server',
    })
    getServerSession.mockResolvedValue({ user: { email: 'sam@example.com' } })
    expect((await renderPage({ id: ID })).props.selfHostedUrl).toBe(href)
  })

  it.each([
    ['Zapier', 'connect-zapier'],
    ['Google Sheets', 'connect-google-sheets'],
  ])('shows a signed-out %s user no self-hosted link and keeps the ref', async (_app, ref) => {
    vi.stubEnv('SELF_HOSTED_CONNECT_URL', 'https://mcp.example.com/oauth/self-hosted')
    getServerSession.mockResolvedValue(null)
    const page = await renderPage({ id: ID, ref })
    expect(page.props.other).toBeUndefined()
    expect(page.props.returnTo).toBe(`/connect-app?id=${ID}&ref=${ref}`)

    const claude = await renderPage({ id: ID, ref: 'connect-claude' })
    expect(claude.props.other).toBeDefined()
    expect(claude.props.returnTo).toBe(`/connect-app?id=${ID}`)
  })

  it.each(['', 'not a url', 'http://mcp.example.com/x', 'javascript:alert(1)', 'ftp://localhost/x'])(
    'shows no self-hosted link for the value "%s"',
    async (value) => {
      vi.stubEnv('SELF_HOSTED_CONNECT_URL', value)
      getServerSession.mockResolvedValue(null)
      expect((await renderPage({ id: ID })).props.other).toBeUndefined()
    }
  )

  it.each([
    ['no id', {}],
    ['a short id', { id: 'abc' }],
    ['an id with other characters', { id: 'q3Jx0sV8n2LwYbE5aT7c/w' }],
  ])('says the link is not valid for %s, signed in or not', async (_name, params) => {
    getServerSession.mockResolvedValue(null)
    const page = await renderPage(params)
    expect(page.type).toBe(ConnectAppPanel)
    expect(page.props).toEqual({ id: null, sessionEmail: '' })
    expect(getServerSession).not.toHaveBeenCalled()
  })
})
