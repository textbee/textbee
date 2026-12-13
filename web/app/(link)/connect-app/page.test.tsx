import { Plug } from 'lucide-react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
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
