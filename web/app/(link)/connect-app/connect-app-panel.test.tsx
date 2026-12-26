import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { http, HttpResponse } from 'msw'
import { server } from '@/test/msw/server'
import { API_BASE_URL } from '@/test/fixtures'
import { act, renderWithProviders, screen, userEvent, waitFor } from '@/test/render'
import type { AppConnectionView } from '@/lib/app-connection'
import ConnectAppPanel, { NOTHING_HAPPENS_MS } from './connect-app-panel'

const signOutMock = vi.hoisted(() => vi.fn())
const toast = vi.hoisted(() => vi.fn())
vi.mock('@/hooks/use-toast', () => ({ toast, useToast: () => ({ toast, toasts: [] }) }))
vi.mock('next-auth/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next-auth/react')>()
  return {
    ...actual,
    signOut: signOutMock,
    getSession: async () => ({ user: { accessToken: 'test-access-token' } }),
  }
})

const loadPage = vi.hoisted(() => vi.fn())
vi.mock('@/lib/device-link', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/device-link')>()),
  loadPage,
}))

const ID = 'q3Jx0sV8n2LwYbE5aT7cKw'
const RETURN_URL = `https://mcp.textbee.dev/oauth/return?id=${ID}&approval=${'a'.repeat(43)}`

const view = (over: Partial<AppConnectionView> = {}): AppConnectionView => ({
  status: 'pending',
  appName: 'Claude',
  nameConfirmed: true,
  claimedName: null,
  kind: 'known',
  identityHost: null,
  returnHost: 'claude.ai',
  appScope: null,
  expiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(),
  account: { email: 'sam@example.com', emailVerified: true, deviceCount: 1 },
  ...over,
})

type Calls = { gets: number; approvals: unknown[]; denials: number; resends: number }

function mockApi({
  get = () => HttpResponse.json(view()),
  approve = () => HttpResponse.json({ status: 'approved', returnUrl: RETURN_URL }),
  deny = () => HttpResponse.json({ status: 'denied', returnUrl: RETURN_URL }),
}: {
  get?: () => Response | Promise<Response>
  approve?: () => Response | Promise<Response>
  deny?: () => Response | Promise<Response>
} = {}): Calls {
  const calls: Calls = { gets: 0, approvals: [], denials: 0, resends: 0 }
  server.use(
    http.get(`${API_BASE_URL}/auth/app-connections/:id`, () => {
      calls.gets += 1
      return get()
    }),
    http.post(`${API_BASE_URL}/auth/app-connections/:id/approve`, async ({ request }) => {
      calls.approvals.push(await request.json())
      return approve()
    }),
    http.post(`${API_BASE_URL}/auth/app-connections/:id/deny`, () => {
      calls.denials += 1
      return deny()
    }),
    http.post(`${API_BASE_URL}/auth/send-email-verification-email`, () => {
      calls.resends += 1
      return HttpResponse.json({ ok: true })
    })
  )
  return calls
}

const renderPanel = (id: string | null = ID) =>
  renderWithProviders(<ConnectAppPanel id={id} sessionEmail='sam@example.com' />)

const error = (status: number, code: string) => () =>
  HttpResponse.json({ error: code }, { status })

beforeEach(() => {
  signOutMock.mockReset()
  loadPage.mockReset()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('connect page, pending', () => {
  it('shows the self-hosted link under the buttons only when it has an address', async () => {
    mockApi()
    const { unmount } = renderPanel()
    await screen.findByRole('button', { name: 'Allow' })
    expect(screen.queryByRole('link', { name: 'Use a self-hosted server' })).toBeNull()
    unmount()

    const href = `https://mcp.example.com/oauth/self-hosted?id=${ID}`
    renderWithProviders(
      <ConnectAppPanel id={ID} sessionEmail='sam@example.com' selfHostedUrl={href} />
    )
    const link = await screen.findByRole('link', { name: 'Use a self-hosted server' })
    expect(link).toHaveAttribute('href', href)
    expect(
      screen.getByRole('button', { name: 'Cancel' }).compareDocumentPosition(link) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
  })

  it.each([
    ['hides', 'the textbee app for Zapier', true],
    ['shows', 'an AI app on zapier.com with an unconfirmed name', false],
  ])('%s the self-hosted link for %s', async (result, _app, nameConfirmed) => {
    mockApi({
      get: () =>
        HttpResponse.json(view({ appName: 'Zapier', returnHost: 'zapier.com', nameConfirmed })),
    })
    renderWithProviders(
      <ConnectAppPanel
        id={ID}
        sessionEmail='sam@example.com'
        selfHostedUrl={`https://mcp.example.com/oauth/self-hosted?id=${ID}`}
      />
    )
    await screen.findByRole('button', { name: 'Allow' })
    const link = screen.queryByRole('link', { name: 'Use a self-hosted server' })
    expect(link !== null).toBe(result === 'shows')
  })

  it('shows a known app with the Verified tag, what it can do and the way back', async () => {
    const calls = mockApi()
    renderPanel()

    const title = await screen.findByRole('heading', { name: /Connect Claude to textbee/ })
    expect(title).toHaveTextContent('Verified')
    expect(screen.getByText('Claude will be able to:')).toBeInTheDocument()
    for (const line of [
      'Send SMS from your devices',
      'Read your sent and received messages',
      'Read conversations and mark them read',
      'See, pause and cancel bulk sends',
      'See your devices',
      'See account totals',
      'See your plan and usage',
      'Add, change and delete message templates',
      'Add and change webhooks, and delete the ones it added',
    ]) {
      expect(screen.getByText(line)).toBeInTheDocument()
    }
    expect(
      screen.getByText('It cannot start bulk sends or change your account, billing or API keys.')
    ).toBeInTheDocument()
    expect(screen.getByText('After you allow, you return to claude.ai.')).toBeInTheDocument()
    expect(
      screen.getByText(
        'Only continue if you started this from Claude in this browser. You can disconnect it at any time under API Keys, Connected apps.'
      )
    ).toBeInTheDocument()
    // The account shows before the button that gives access to it
    expect(
      screen
        .getByText('sam@example.com')
        .compareDocumentPosition(screen.getByRole('button', { name: 'Allow' }))
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    // The page never decides on load
    expect(calls.approvals).toEqual([])
    expect(calls.denials).toBe(0)
  })

  it('shows textbee for Google Sheets with its own abilities and no self-hosted link', async () => {
    mockApi({
      get: () =>
        HttpResponse.json(
          view({ appName: 'Google Sheets', returnHost: 'script.google.com', appScope: 'sheets' })
        ),
    })
    renderWithProviders(
      <ConnectAppPanel
        id={ID}
        sessionEmail='sam@example.com'
        selfHostedUrl={`https://mcp.example.com/oauth/self-hosted?id=${ID}`}
      />
    )

    await screen.findByText('Google Sheets will be able to:')
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'Send bulk SMS from your devices',
      'See, pause, resume and cancel bulk sends',
      'Read your sent and received messages',
      'See your devices',
      'See your message templates',
      'See your plan and usage',
    ])
    expect(
      screen.getByText('It cannot change your webhooks, templates, account, billing or API keys.')
    ).toBeInTheDocument()
    expect(screen.queryByText(/cannot start bulk sends/)).toBeNull()
    expect(screen.queryByRole('link', { name: 'Use a self-hosted server' })).toBeNull()
  })

  it('quotes a name the app gave itself and says textbee cannot confirm it', async () => {
    mockApi({
      get: () =>
        HttpResponse.json(
          view({
            appName: 'Gemini CLI MCP Client',
            nameConfirmed: false,
            claimedName: 'Gemini CLI MCP Client',
            kind: 'local',
            returnHost: 'localhost',
          })
        ),
    })
    renderPanel()

    const title = await screen.findByRole('heading', {
      name: 'Connect "Gemini CLI MCP Client" to textbee',
    })
    expect(title).not.toHaveTextContent('Verified')
    expect(screen.getByText('textbee cannot confirm this name.')).toBeInTheDocument()
    expect(
      screen.getByText('After you allow, you return to the app on your computer.')
    ).toBeInTheDocument()
  })

  it('names an app with no name of its own', async () => {
    mockApi({
      get: () =>
        HttpResponse.json(
          view({
            appName: 'an app on your computer',
            nameConfirmed: false,
            kind: 'app',
            returnHost: 'com.example.app',
          })
        ),
    })
    renderPanel()

    await screen.findByRole('heading', {
      name: 'Connect an app on your computer to textbee',
    })
    expect(screen.getByText('An app on your computer will be able to:')).toBeInTheDocument()
    expect(
      screen.getByText(
        'After you allow, you return to an app on your computer (com.example.app).'
      )
    ).toBeInTheDocument()
  })

  it('warns about a web app textbee does not know, with the checked host', async () => {
    mockApi({
      get: () =>
        HttpResponse.json(
          view({
            appName: 'n8n.example.com',
            nameConfirmed: false,
            claimedName: 'n8n',
            kind: 'web',
            identityHost: 'n8n.example.com',
            returnHost: 'n8n.example.com',
          })
        ),
    })
    renderPanel()

    await screen.findByRole('heading', { name: 'Connect n8n.example.com to textbee' })
    expect(
      screen.getByText(
        'It calls itself n8n. textbee confirmed only that it comes from n8n.example.com.'
      )
    ).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent(
      'textbee does not know this app. Only allow it if you trust n8n.example.com.'
    )
  })

  it('notes a missing device and an unverified email, with a next step for each', async () => {
    const calls = mockApi({
      get: () =>
        HttpResponse.json(
          view({ account: { email: 'sam@example.com', emailVerified: false, deviceCount: 0 } })
        ),
    })
    renderPanel()

    await screen.findByText(
      /You have no device yet\. Claude can send SMS after you add one\./
    )
    const add = screen.getByRole('link', { name: 'Add a device' })
    expect(add).toHaveAttribute('href', '/dashboard')
    expect(add).toHaveAttribute('target', '_blank')
    expect(
      screen.getByText(/Verify your email first\. Claude cannot send SMS until you do\./)
    ).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Resend email' }))
    await waitFor(() => expect(calls.resends).toBe(1))
  })

  it('says how long to wait when the resend is refused', async () => {
    mockApi({
      get: () =>
        HttpResponse.json(
          view({ account: { email: 'sam@example.com', emailVerified: false, deviceCount: 1 } })
        ),
    })
    server.use(
      http.post(`${API_BASE_URL}/auth/send-email-verification-email`, () =>
        HttpResponse.json(
          { error: 'You can request another verification email in 3 minutes.' },
          { status: 429 }
        )
      )
    )
    renderPanel()

    await userEvent.click(await screen.findByRole('button', { name: 'Resend email' }))
    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({
          description: 'You can request another verification email in 3 minutes.',
        })
      )
    )
  })

  it('signs out and comes back to this page for another account', async () => {
    mockApi()
    signOutMock.mockResolvedValue({ url: 'http://localhost/login' })
    window.history.replaceState(null, '', `/connect-app?id=${ID}`)
    renderPanel()

    await userEvent.click(await screen.findByRole('button', { name: 'Use another account' }))
    expect(signOutMock).toHaveBeenCalledWith({ redirect: false })
    await waitFor(() => expect(loadPage).toHaveBeenCalledWith(`/connect-app?id=${ID}`))
  })
})

describe('connect page, decisions', () => {
  it('allows with an empty body, disables both buttons while it waits, then returns to the app', async () => {
    let release: () => void = () => {}
    const calls = mockApi({
      approve: async () => {
        await new Promise<void>((resolve) => (release = resolve))
        return HttpResponse.json({ status: 'approved', returnUrl: RETURN_URL })
      },
    })
    renderPanel()

    await userEvent.click(await screen.findByRole('button', { name: 'Allow' }))
    await waitFor(() => expect(screen.getByRole('button', { name: /Allow/ })).toBeDisabled())
    expect(screen.getByRole('button', { name: /Allow/ })).not.toHaveClass('disabled:bg-muted')
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled()
    act(() => release())

    await screen.findByRole('heading', { name: 'Claude is connected' })
    expect(screen.getByText('Returning to Claude…')).toBeInTheDocument()
    expect(calls.approvals).toEqual([{}])
    expect(loadPage).toHaveBeenCalledWith(RETURN_URL)
  })

  it('keeps one card, and the colour only on the button that runs', async () => {
    let release: () => void = () => {}
    mockApi({
      deny: async () => {
        await new Promise<void>((resolve) => (release = resolve))
        return HttpResponse.json({ status: 'denied', returnUrl: RETURN_URL })
      },
    })
    const { container } = renderPanel()
    const card = () => container.querySelector('.rounded-2xl.w-full')?.className
    const look = card()
    expect(look).toContain('max-w-[440px]')
    expect(screen.getByRole('status')).toHaveTextContent('Loading')

    await userEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(card()).toBe(look)
    const allow = screen.getByRole('button', { name: 'Allow' })
    expect(allow).toBeDisabled()
    expect(allow).toHaveClass('disabled:bg-muted')
    act(() => release())
    await screen.findByRole('heading', { name: 'Cancelled' })
    expect(card()).toBe(look)
  })

  it('adds a next step when the app does not open', async () => {
    mockApi({
      get: () =>
        HttpResponse.json(
          view({ appName: 'Cursor', nameConfirmed: false, kind: 'app', returnHost: 'cursor' })
        ),
    })
    renderPanel()
    await userEvent.click(await screen.findByRole('button', { name: 'Allow' }))
    await screen.findByRole('heading', { name: 'Cursor is connected' })
    expect(screen.getByText('Returning to your app…')).toBeInTheDocument()
    expect(screen.queryByText(/If nothing happens/)).not.toBeInTheDocument()

    expect(
      await screen.findByText(
        'If nothing happens, go back to your app. You can close this tab.',
        undefined,
        { timeout: NOTHING_HAPPENS_MS + 2000 }
      )
    ).toBeInTheDocument()
  })

  it('cancels and sends the cancel on to the app', async () => {
    const calls = mockApi()
    renderPanel()

    await userEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    await screen.findByRole('heading', { name: 'Cancelled' })
    expect(screen.getByText('Claude was not connected.')).toBeInTheDocument()
    expect(calls.denials).toBe(1)
    expect(loadPage).toHaveBeenCalledWith(RETURN_URL)
  })

  it('shows the buttons again for a request this account already decided', async () => {
    mockApi({ get: () => HttpResponse.json(view({ status: 'approved' })) })
    renderPanel()
    expect(await screen.findByRole('button', { name: 'Allow' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled()
  })

  it('sends one decision for a double click', async () => {
    let release: () => void = () => {}
    const calls = mockApi({
      approve: async () => {
        await new Promise<void>((resolve) => (release = resolve))
        return HttpResponse.json({ status: 'approved', returnUrl: RETURN_URL })
      },
    })
    renderPanel()
    const allow = await screen.findByRole('button', { name: 'Allow' })
    // Two clicks before React renders the busy state
    act(() => {
      allow.click()
      allow.click()
    })
    await waitFor(() => expect(calls.approvals).toHaveLength(1))
    act(() => release())
    await screen.findByRole('heading', { name: 'Claude is connected' })
    expect(calls.approvals).toHaveLength(1)
    expect(calls.denials).toBe(0)
  })

  it('shows no error when the session ended on Allow, and goes to log in', async () => {
    mockApi({
      approve: () =>
        HttpResponse.json({ error: 'Unauthorized', code: 'AUTH_INVALID' }, { status: 401 }),
    })
    signOutMock.mockResolvedValue({ url: 'http://localhost/login' })
    window.history.replaceState(null, '', `/connect-app?id=${ID}`)
    renderPanel()
    await userEvent.click(await screen.findByRole('button', { name: 'Allow' }))
    await waitFor(() =>
      expect(loadPage).toHaveBeenCalledWith(
        `/login?redirect=${encodeURIComponent(`/connect-app?id=${ID}`)}`
      )
    )
    expect(screen.queryByText(/could not/)).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: /connected|Cancelled/ })).not.toBeInTheDocument()
  })

  it('keeps the request when Cancel cannot be sent, so the user can try again', async () => {
    mockApi({ deny: () => HttpResponse.error() })
    renderPanel()
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(
      await screen.findByText(
        'textbee could not save your choice. Check your connection and try again.'
      )
    ).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled()
    expect(loadPage).not.toHaveBeenCalled()
  })

  it.each([
    [410, 'expired', 'This link expired'],
    [409, 'other_account', 'This request was handled by another account'],
    [404, 'not_found', 'This link is not valid'],
  ])('ends on %s %s after Cancel', async (status, code, title) => {
    mockApi({ deny: error(status, code) })
    renderPanel()
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    await screen.findByRole('heading', { name: title })
    expect(loadPage).not.toHaveBeenCalled()
  })

  it('never opens a return address that is not https or local http', async () => {
    mockApi({
      approve: () =>
        HttpResponse.json({ status: 'approved', returnUrl: 'javascript:alert(1)' }),
    })
    renderPanel()
    await userEvent.click(await screen.findByRole('button', { name: 'Allow' }))
    expect(
      await screen.findByText('textbee could not continue. Try again.')
    ).toBeInTheDocument()
    expect(loadPage).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Allow' })).toBeEnabled()
  })

  it('keeps the request when a decision cannot be sent, so the user can try again', async () => {
    let fail = true
    const calls = mockApi({
      approve: () =>
        fail
          ? HttpResponse.error()
          : HttpResponse.json({ status: 'approved', returnUrl: RETURN_URL }),
    })
    renderPanel()
    await userEvent.click(await screen.findByRole('button', { name: 'Allow' }))
    expect(
      await screen.findByText(
        'textbee could not save your choice. Check your connection and try again.'
      )
    ).toBeInTheDocument()
    fail = false
    await userEvent.click(screen.getByRole('button', { name: 'Allow' }))
    await screen.findByRole('heading', { name: 'Claude is connected' })
    expect(calls.approvals).toHaveLength(2)
  })

  it.each([
    [410, 'expired', 'This link expired', 'Go back to Claude and connect again.'],
    [
      410,
      'used',
      'This link was already used',
      'Go back to Claude. If it is not connected, connect again.',
    ],
    [
      409,
      'other_account',
      'This request was handled by another account',
      'Go back to Claude and connect again.',
    ],
    [404, 'not_found', 'This link is not valid', 'Go back to your app and connect again.'],
    [
      403,
      'account_blocked',
      'This account cannot connect apps',
      'Log in with another account to connect this app.',
    ],
  ])('ends on %s %s after a click', async (status, code, title, text) => {
    mockApi({ approve: error(status, code) })
    renderPanel()
    await userEvent.click(await screen.findByRole('button', { name: 'Allow' }))
    await screen.findByRole('heading', { name: title })
    expect(screen.getByText(text)).toBeInTheDocument()
    expect(loadPage).not.toHaveBeenCalled()
  })
})

describe('connect page, ended on load', () => {
  it.each([
    [410, 'expired', 'This link expired', 'Go back to your app and connect again.'],
    [
      410,
      'used',
      'This link was already used',
      'Go back to your app. If it is not connected, connect again.',
    ],
    [404, 'not_found', 'This link is not valid', 'Go back to your app and connect again.'],
  ])('shows %s %s', async (status, code, title, text) => {
    mockApi({ get: error(status, code) })
    renderPanel()
    await screen.findByRole('heading', { name: title })
    expect(screen.getByText(text)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Go to dashboard' })).toHaveAttribute(
      'href',
      '/dashboard'
    )
  })

  it('offers another account when another account handled the request', async () => {
    mockApi({ get: error(409, 'other_account') })
    signOutMock.mockResolvedValue({ url: 'http://localhost/login' })
    window.history.replaceState(null, '', `/connect-app?id=${ID}`)
    renderPanel()
    await screen.findByRole('heading', {
      name: 'This request was handled by another account',
    })
    await userEvent.click(screen.getByRole('button', { name: 'Use another account' }))
    await waitFor(() => expect(loadPage).toHaveBeenCalledWith(`/connect-app?id=${ID}`))
  })

  it('says a link without a valid id is not valid, and asks nothing', async () => {
    const calls = mockApi()
    renderPanel(null)
    expect(
      await screen.findByRole('heading', { name: 'This link is not valid' })
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Go to dashboard' })).toBeInTheDocument()
    expect(calls.gets).toBe(0)
  })

  it('offers a retry when the request cannot be loaded', async () => {
    let fail = true
    const calls = mockApi({
      get: () => (fail ? HttpResponse.json({ error: 'server_error' }, { status: 500 }) : HttpResponse.json(view())),
    })
    renderPanel()
    await screen.findByRole('heading', { name: 'textbee could not load this request.' })
    fail = false
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await screen.findByRole('heading', { name: /Connect Claude to textbee/ })
    expect(calls.gets).toBe(2)
  })

  it('treats an answer it cannot read as a load failure', async () => {
    mockApi({ get: () => HttpResponse.json({ status: 'pending' }) })
    renderPanel()
    expect(
      await screen.findByRole('heading', { name: 'textbee could not load this request.' })
    ).toBeInTheDocument()
  })

  it('shows only a short text inside a frame and loads nothing', async () => {
    const calls = mockApi()
    const top = vi.spyOn(window, 'top', 'get').mockReturnValue({} as Window)
    try {
      renderPanel()
      expect(
        await screen.findByText('Open this page in its own browser tab to connect your app.')
      ).toBeInTheDocument()
      expect(calls.gets).toBe(0)
    } finally {
      top.mockRestore()
    }
  })
})
