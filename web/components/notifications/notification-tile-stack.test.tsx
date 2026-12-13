import { afterEach, describe, expect, it, vi, beforeEach } from 'vitest'
import { QueryClient } from '@tanstack/react-query'
import { act, cleanup, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { makeTestQueryClient, renderWithProviders } from '@/test/render'
import { server } from '@/test/msw/server'
import { ApiEndpoints } from '@/config/api'
import {
  mockNotificationFeed,
  mockNotificationFeedDisabled,
  mockUser,
} from '@/test/fixtures'
import httpBrowserClient from '@/lib/httpBrowserClient'
import { queryKeys } from '@/lib/api'
import { NotificationProvider } from './notification-provider'
import { NotificationTileStack } from './notification-tile-stack'
import { NotificationModalHost } from './notification-modal-host'
import { closedModalsKey } from './closed-modals'
import { carriedKey, pendingDismissals } from './dismissal-migration'
import { ENGINE_MARKER_KEY } from './engine-marker'

const API = process.env.NEXT_PUBLIC_API_BASE_URL ?? ''
const feedUrl = `${API}${ApiEndpoints.notifications.feed()}`

// The legacy stack reaches for subscription and account data of its own, so it
// is stubbed out here: these tests are about which branch mounts, not about what
// the old banners render.
vi.mock('./legacy-alert-stack', () => ({
  LegacyAlertStack: () => <div data-testid='legacy-stack'>legacy</div>,
}))
vi.mock('./legacy-modal-host', () => ({
  LegacyModalHost: () => <div data-testid='legacy-modal-host'>legacy</div>,
}))

// The Toaster is mounted by the app shell, not by renderWithProviders, so the
// call is asserted instead of the rendered toast.
const toastSpy = vi.fn()
vi.mock('@/hooks/use-toast', () => ({
  toast: (...args: unknown[]) => toastSpy(...args),
  useToast: () => ({ toast: toastSpy, toasts: [], dismiss: () => undefined }),
}))

const eventsUrl = `${API}${ApiEndpoints.notifications.events()}`
const dismissPattern = `${API}/notifications/:id/dismiss`

// Queries retry by default here, so a test passes only if the feed hook's own
// retry setting overrides the client default.
const retryingQueryClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: { retry: 2, retryDelay: 10, gcTime: 0 },
      mutations: { retry: false },
    },
  })

const renderStack = (queryClient = retryingQueryClient()) =>
  renderWithProviders(
    <NotificationProvider>
      <NotificationTileStack />
    </NotificationProvider>,
    { queryClient },
  )

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  toastSpy.mockClear()
  // This browser had the engine last time, so it waits for the feed.
  window.localStorage.setItem(ENGINE_MARKER_KEY, '1')
})

describe('a browser that never had the engine', () => {
  beforeEach(() => window.localStorage.removeItem(ENGINE_MARKER_KEY))

  const renderBoth = () =>
    renderWithProviders(
      <NotificationProvider>
        <NotificationTileStack />
        <NotificationModalHost />
      </NotificationProvider>,
      { queryClient: retryingQueryClient() },
    )

  it('shows the built-in messages at once while the feed hangs', () => {
    server.use(http.get(feedUrl, () => new Promise(() => undefined)))
    renderBoth()

    // Synchronous on purpose: no waiting for any answer.
    expect(screen.getByTestId('legacy-stack')).toBeInTheDocument()
  })

  it('keeps the same built-in messages mounted when the engine is off', async () => {
    let answered = false
    server.use(
      http.get(feedUrl, () => {
        answered = true
        return HttpResponse.json(mockNotificationFeedDisabled)
      }),
    )
    renderBoth()
    const first = screen.getByTestId('legacy-stack')
    await waitFor(() => expect(answered).toBe(true))
    await new Promise((resolve) => setTimeout(resolve, 50))

    expect(screen.getByTestId('legacy-stack')).toBe(first)
    expect(window.localStorage.getItem(ENGINE_MARKER_KEY)).toBeNull()
  })

  it('moves to the engine when the feed turns it on, and remembers that', async () => {
    renderStack()

    expect(await screen.findByText('Upgrade to Pro')).toBeInTheDocument()
    expect(screen.queryByTestId('legacy-stack')).not.toBeInTheDocument()
    expect(window.localStorage.getItem(ENGINE_MARKER_KEY)).toBe('1')
  })
})

describe('which implementation mounts', () => {
  it('keeps the built-in messages while a failed feed is asked again', async () => {
    let calls = 0
    server.use(
      http.get(feedUrl, () => {
        calls += 1
        return calls === 1 ? HttpResponse.error() : new Promise(() => undefined)
      }),
    )
    const queryClient = makeTestQueryClient()
    renderStack(queryClient)
    await screen.findByTestId('legacy-stack')

    void queryClient.refetchQueries({ queryKey: queryKeys.notificationFeed(mockUser.id) })
    await waitFor(() => expect(calls).toBe(2))

    expect(screen.getByTestId('legacy-stack')).toBeInTheDocument()
  })

  it('shows the built-in messages when the browser blocks storage', () => {
    const read = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    server.use(http.get(feedUrl, () => new Promise(() => undefined)))
    renderStack()

    expect(screen.getByTestId('legacy-stack')).toBeInTheDocument()
    read.mockRestore()
  })

  it('forgets the engine once the flag is off', async () => {
    server.use(
      http.get(feedUrl, () => HttpResponse.json(mockNotificationFeedDisabled)),
    )
    renderStack()

    await waitFor(() =>
      expect(window.localStorage.getItem(ENGINE_MARKER_KEY)).toBeNull(),
    )
  })

  it('renders the engine and not the legacy stack when the flag is on', async () => {
    renderStack()

    expect(await screen.findByText('Upgrade to Pro')).toBeInTheDocument()
    // Absent from the tree, not merely hidden: each legacy alert runs its own
    // queries, so a hidden mount would still cost them.
    expect(screen.queryByTestId('legacy-stack')).not.toBeInTheDocument()
  })

  it('renders the legacy stack and no engine tiles when the flag is off', async () => {
    server.use(
      http.get(feedUrl, () => HttpResponse.json(mockNotificationFeedDisabled)),
    )

    renderStack()

    expect(await screen.findByTestId('legacy-stack')).toBeInTheDocument()
    expect(screen.queryByText('Upgrade to Pro')).not.toBeInTheDocument()
  })

  it('falls back to the legacy stack when the feed errors, without a retry', async () => {
    let calls = 0
    server.use(
      http.get(feedUrl, () => {
        calls += 1
        return HttpResponse.error()
      }),
    )

    renderStack()

    // The case that matters: an API problem must degrade to the older messages,
    // not silently remove every past-due and verification warning.
    expect(await screen.findByTestId('legacy-stack')).toBeInTheDocument()
    await new Promise((resolve) => setTimeout(resolve, 1200))
    expect(calls).toBe(1)
  })

  it('stays on the engine when a refetch fails but data is already there', async () => {
    let calls = 0
    server.use(
      http.get(feedUrl, () => {
        calls += 1
        return calls === 1
          ? HttpResponse.json(mockNotificationFeed)
          : HttpResponse.error()
      }),
    )
    const queryClient = makeTestQueryClient()

    renderWithProviders(
      <NotificationProvider>
        <NotificationTileStack />
      </NotificationProvider>,
      { queryClient },
    )
    await screen.findByText('Upgrade to Pro')

    await queryClient.refetchQueries({ queryKey: queryKeys.notificationFeed(mockUser.id) })
    await waitFor(
      () =>
        expect(
          queryClient.getQueryState(queryKeys.notificationFeed(mockUser.id))?.status,
        ).toBe('error'),
      { timeout: 5000 },
    )

    // A failed refetch must not swap a working engine feed for the legacy stack.
    expect(screen.getByText('Upgrade to Pro')).toBeInTheDocument()
    expect(screen.queryByTestId('legacy-stack')).not.toBeInTheDocument()
  })

  it('asks for the feed with a request timeout, so a hang falls back', async () => {
    const get = vi.spyOn(httpBrowserClient, 'get')

    renderStack()
    await screen.findByText('Upgrade to Pro')

    expect(get).toHaveBeenCalledWith(
      ApiEndpoints.notifications.feed(),
      expect.objectContaining({ timeout: 8000 }),
    )
    get.mockRestore()
  })

  it('renders neither while the feed is in flight', async () => {
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    server.use(
      http.get(feedUrl, async () => {
        await gate
        return HttpResponse.json(mockNotificationFeed)
      }),
    )

    renderStack()

    expect(screen.queryByTestId('legacy-stack')).not.toBeInTheDocument()
    expect(screen.queryByText('Upgrade to Pro')).not.toBeInTheDocument()

    release?.()
    expect(await screen.findByText('Upgrade to Pro')).toBeInTheDocument()
  })

  it('renders nothing when the engine is on but has nothing to say', async () => {
    server.use(
      http.get(feedUrl, () =>
        HttpResponse.json({ ...mockNotificationFeed, notifications: [] }),
      ),
    )

    const { container } = renderStack()

    // The empty live region stays mounted, so the first tiles
    // that arrive are announced.
    await waitFor(() =>
      expect(container.querySelector('[aria-live="polite"]')).not.toBeNull(),
    )
    const region = container.querySelector('[aria-live="polite"]')!
    expect(region.getAttribute('class')).toContain('pt-3')
    expect(screen.queryByTestId('legacy-stack')).not.toBeInTheDocument()
    expect(container.textContent).toBe('')
  })

  it('announces the first tiles through the region that was already there', async () => {
    let calls = 0
    server.use(
      http.get(feedUrl, () => {
        calls += 1
        return HttpResponse.json(
          calls === 1
            ? { ...mockNotificationFeed, notifications: [] }
            : mockNotificationFeed,
        )
      }),
    )
    const queryClient = makeTestQueryClient()

    const { container } = renderWithProviders(
      <NotificationProvider>
        <NotificationTileStack />
      </NotificationProvider>,
      { queryClient },
    )
    await waitFor(() =>
      expect(container.querySelector('[aria-live="polite"]')).not.toBeNull(),
    )
    const region = container.querySelector('[aria-live="polite"]')

    await queryClient.refetchQueries({ queryKey: queryKeys.notificationFeed(mockUser.id) })

    const title = await screen.findByText('Upgrade to Pro')
    expect(title.closest('[aria-live="polite"]')).toBe(region)
  })
})

describe('the tile itself', () => {
  it('shows the title, body and actions it was given', async () => {
    renderStack()

    expect(await screen.findByText('Upgrade to Pro')).toBeInTheDocument()
    expect(screen.getByText('More messages every month.')).toBeInTheDocument()
    const action = screen.getByRole('link', { name: 'See Pro' })
    expect(action).toHaveAttribute('href', '/checkout/pro?from=notice&ref=6700000000000000000000a1')
  })

  it('reports one impression even across a rerender', async () => {
    const seen: unknown[] = []
    server.use(
      http.post(`${API}${ApiEndpoints.notifications.events()}`, async ({ request }) => {
        seen.push(await request.json())
        return HttpResponse.json({ recorded: 1 })
      }),
    )

    const { rerender } = renderStack()
    await screen.findByText('Upgrade to Pro')

    rerender(
      <NotificationProvider>
        <NotificationTileStack />
      </NotificationProvider>,
    )

    await waitFor(() => expect(seen.length).toBe(1), { timeout: 2500 })
  })

  it('posts a dismissal when the close control is used', async () => {
    let dismissed = false
    server.use(
      http.post(
        `${API}${ApiEndpoints.notifications.dismiss(mockNotificationFeed.notifications[0].id)}`,
        () => {
          dismissed = true
          return HttpResponse.json({ success: true })
        },
      ),
    )

    renderStack()
    await screen.findByText('Upgrade to Pro')

    await userEvent.click(
      screen.getByRole('button', { name: /Dismiss: Upgrade to Pro/ }),
    )

    await waitFor(() => expect(dismissed).toBe(true))
  })

  it('offers no close control on a message that cannot be dismissed', async () => {
    server.use(
      http.get(feedUrl, () =>
        HttpResponse.json({
          ...mockNotificationFeed,
          notifications: [
            {
              ...mockNotificationFeed.notifications[0],
              key: 'past-due-billing',
              kind: 'system',
              tone: 'critical',
              dismissible: false,
            },
          ],
        }),
      ),
    )

    renderStack()
    await screen.findByText('Upgrade to Pro')

    expect(screen.queryByRole('button', { name: /Dismiss/ })).not.toBeInTheDocument()
  })

  it('falls back to the standard tile for a renderer it does not know', async () => {
    server.use(
      http.get(feedUrl, () =>
        HttpResponse.json({
          ...mockNotificationFeed,
          notifications: [
            {
              ...mockNotificationFeed.notifications[0],
              renderer: 'something-invented-later',
            },
          ],
        }),
      ),
    )

    renderStack()

    // A record can be authored at any time; the dashboard must not break.
    expect(await screen.findByText('Upgrade to Pro')).toBeInTheDocument()
  })
})

describe('dismissing a message', () => {
  const tile = mockNotificationFeed.notifications[0]
  const dismissUrl = `${API}${ApiEndpoints.notifications.dismiss(tile.id)}`

  it('removes the message on the click and holds the control while in flight', async () => {
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let posts = 0
    server.use(
      http.post(dismissUrl, async () => {
        posts += 1
        await gate
        return HttpResponse.json({ success: true })
      }),
    )

    renderStack()
    await screen.findByText('Upgrade to Pro')
    await userEvent.click(
      screen.getByRole('button', { name: /Dismiss: Upgrade to Pro/ }),
    )

    await waitFor(() =>
      expect(screen.queryByText('Upgrade to Pro')).not.toBeInTheDocument(),
    )
    expect(posts).toBe(1)
    release?.()
  })

  it('puts the message back and reports the failure when the post fails', async () => {
    let feedCalls = 0
    server.use(
      // The refetch after the failure is held open, so only the rollback can
      // bring the message back.
      http.get(feedUrl, async () => {
        feedCalls += 1
        if (feedCalls > 1) await new Promise(() => undefined)
        return HttpResponse.json(mockNotificationFeed)
      }),
      http.post(dismissUrl, () => HttpResponse.error()),
    )

    renderStack()
    await screen.findByText('Upgrade to Pro')
    await userEvent.click(
      screen.getByRole('button', { name: /Dismiss: Upgrade to Pro/ }),
    )

    await waitFor(() => expect(toastSpy).toHaveBeenCalled())
    expect(toastSpy.mock.calls[0][0]).toMatchObject({ variant: 'destructive' })
    expect(await screen.findByText('Upgrade to Pro')).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /Dismiss: Upgrade to Pro/ }),
    ).not.toBeDisabled()
  })
})

describe('how the slot announces itself', () => {
  it('uses one polite region for the stack, not role="alert" per tile', async () => {
    renderStack()
    const title = await screen.findByText('Upgrade to Pro')

    expect(title.closest('[role="alert"]')).toBeNull()
    const region = title.closest('[aria-live]')
    expect(region).toHaveAttribute('aria-live', 'polite')
  })
})

describe('a view whose post failed', () => {
  afterEach(() => vi.useRealTimers())

  const failFirst = (failures: number) => {
    const attempts: string[] = []
    server.use(
      http.post(eventsUrl, async ({ request }) => {
        const body = (await request.json()) as any
        for (const e of body.events) {
          if (e.type === 'impression') attempts.push(e.notificationId)
        }
        return attempts.length <= failures
          ? HttpResponse.error()
          : HttpResponse.json({ recorded: 1 })
      }),
    )
    return attempts
  }
  const load = async () => {
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout'],
      shouldAdvanceTime: true,
    })
    renderStack()
    await screen.findByText('Upgrade to Pro')
  }
  // In steps, so that a request can finish before the next wait starts.
  const pass = async (seconds: number) => {
    for (let i = 0; i < seconds; i += 1) {
      await act(() => vi.advanceTimersByTimeAsync(1000))
      await act(() => new Promise<void>((resolve) => setImmediate(resolve)))
    }
  }

  it('is sent again while the notice stays on screen, and counts once', async () => {
    const attempts = failFirst(1)
    await load()
    await pass(2)
    expect(attempts).toHaveLength(1)
    await pass(4)
    expect(attempts).toHaveLength(2)
    await pass(60)
    expect(attempts).toHaveLength(2)
  })

  it('is given up after three times', async () => {
    const attempts = failFirst(Infinity)
    await load()
    await pass(90)
    expect(attempts).toHaveLength(3)
  })
})

describe('carrying over dismissals already made in this browser', () => {
  const CARRIED = carriedKey(mockUser.id)
  const carried = () =>
    JSON.parse(window.localStorage.getItem(CARRIED) ?? '{}')
  const RECORD_A = '6700000000000000000000b1'
  const RECORD_B = '6700000000000000000000b2'

  const withMigrations = (
    dismissalMigrations: Array<{ storageKey: string; notificationId: string }>,
  ) =>
    http.get(feedUrl, () =>
      HttpResponse.json({ ...mockNotificationFeed, dismissalMigrations }),
    )

  const recordDismissals = (fail: (id: string) => boolean = () => false) => {
    const posted: Array<{ id: string; body: any }> = []
    const handler = http.post(dismissPattern, async ({ request, params }) => {
      const id = String(params.id)
      posted.push({ id, body: await request.json() })
      return fail(id)
        ? HttpResponse.json({ message: 'nope' }, { status: 400 })
        : HttpResponse.json({ success: true })
    })
    return { posted, handler }
  }

  it("carries '1' and 'true' over as a dismissal for good", async () => {
    window.localStorage.setItem('discord_banner_dismissed', '1')
    window.localStorage.setItem('survey_modal_has_submitted', 'true')
    const { posted, handler } = recordDismissals()
    server.use(
      withMigrations([
        { storageKey: 'discord_banner_dismissed', notificationId: RECORD_A },
        { storageKey: 'survey_modal_has_submitted', notificationId: RECORD_B },
      ]),
      handler,
    )

    renderStack()
    await screen.findByText('Upgrade to Pro')

    await waitFor(() =>
      expect(carried()).toEqual({
        [RECORD_A]: { discord_banner_dismissed: '1' },
        [RECORD_B]: { survey_modal_has_submitted: 'true' },
      }),
    )
    expect(posted).toEqual(
      expect.arrayContaining([
        { id: RECORD_A, body: { source: 'migration' } },
        { id: RECORD_B, body: { source: 'migration' } },
      ]),
    )
    expect(posted).toHaveLength(2)
  })

  it('carries a future snooze timestamp over for the hours left', async () => {
    const until = Date.now() + 5.5 * 60 * 60 * 1000
    window.localStorage.setItem('update_app_prompt_snooze_until', String(until))
    const { posted, handler } = recordDismissals()
    server.use(
      withMigrations([
        {
          storageKey: 'update_app_prompt_snooze_until',
          notificationId: RECORD_A,
        },
      ]),
      handler,
    )

    renderStack()
    await screen.findByText('Upgrade to Pro')

    await waitFor(() => expect(posted).toHaveLength(1))
    expect(posted[0].body).toEqual({ snoozeHours: 6, source: 'migration' })
  })

  it.each([
    ['a', 'b'],
    ['b', 'a'],
  ])('closes for good when one key has a time and one has none: %s, %s', (...keys) => {
    window.localStorage.setItem('a', String(Date.now() + 60 * 60 * 1000))
    window.localStorage.setItem('b', 'true')
    const [pending] = pendingDismissals(
      mockUser.id,
      keys.map((storageKey) => ({ storageKey, notificationId: RECORD_A })),
    )
    expect(pending.snoozeHours).toBeUndefined()
    expect(Object.keys(pending.stored).sort()).toEqual(['a', 'b'])
  })

  it('skips past timestamps and other values, and marks nothing', async () => {
    window.localStorage.setItem(
      'update_app_prompt_snooze_until',
      String(Date.now() - 1000),
    )
    window.localStorage.setItem('discord_banner_dismissed', '0')
    const { posted, handler } = recordDismissals()
    server.use(
      withMigrations([
        {
          storageKey: 'update_app_prompt_snooze_until',
          notificationId: RECORD_A,
        },
        { storageKey: 'discord_banner_dismissed', notificationId: RECORD_B },
        { storageKey: 'never_set', notificationId: RECORD_B },
      ]),
      handler,
    )

    renderStack()
    await screen.findByText('Upgrade to Pro')

    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(carried()).toEqual({})
    expect(posted).toHaveLength(0)
  })

  it('carries a key over that is set after an earlier visit', async () => {
    const migrations = [
      { storageKey: 'discord_banner_dismissed', notificationId: RECORD_A },
      { storageKey: 'discord_modal_has_joined', notificationId: RECORD_A },
    ]
    window.localStorage.setItem('discord_banner_dismissed', '1')
    const { posted, handler } = recordDismissals()
    server.use(withMigrations(migrations), handler)

    const first = renderStack()
    await waitFor(() =>
      expect(carried()).toEqual({
        [RECORD_A]: { discord_banner_dismissed: '1' },
      }),
    )
    first.unmount()
    renderStack()
    await screen.findByText('Upgrade to Pro')
    expect(posted).toHaveLength(1)
    cleanup()

    window.localStorage.setItem('discord_modal_has_joined', 'true')
    renderStack()
    await waitFor(() => expect(posted).toHaveLength(2))
    await waitFor(() =>
      expect(carried()).toEqual({
        [RECORD_A]: {
          discord_banner_dismissed: '1',
          discord_modal_has_joined: 'true',
        },
      }),
    )
  })

  it('sends one dismissal for a notice with several keys', async () => {
    window.localStorage.setItem('discord_banner_dismissed', '1')
    window.localStorage.setItem('discord_modal_has_joined', 'true')
    const { posted, handler } = recordDismissals()
    server.use(
      withMigrations([
        { storageKey: 'discord_banner_dismissed', notificationId: RECORD_A },
        { storageKey: 'discord_modal_has_joined', notificationId: RECORD_A },
        { storageKey: 'discord_modal_has_joined', notificationId: RECORD_B },
      ]),
      handler,
    )

    renderStack()

    await waitFor(() =>
      expect(Object.keys(carried())).toEqual([RECORD_A, RECORD_B]),
    )
    expect(posted.map((p) => p.id).sort()).toEqual([RECORD_A, RECORD_B])
  })

  it('marks only what was saved, so a failed post runs again', async () => {
    window.localStorage.setItem('discord_banner_dismissed', '1')
    window.localStorage.setItem('survey_modal_has_submitted', 'true')
    const { posted, handler } = recordDismissals((id) => id === RECORD_B)
    server.use(
      withMigrations([
        { storageKey: 'discord_banner_dismissed', notificationId: RECORD_A },
        { storageKey: 'survey_modal_has_submitted', notificationId: RECORD_B },
      ]),
      handler,
    )

    renderStack()
    await screen.findByText('Upgrade to Pro')

    await waitFor(() =>
      expect(carried()).toEqual({
        [RECORD_A]: { discord_banner_dismissed: '1' },
      }),
    )
    expect(posted).toHaveLength(2)
  })

  it('leaves the legacy keys in place, so a rollback still honours them', async () => {
    window.localStorage.setItem('discord_banner_dismissed', '1')
    const { handler } = recordDismissals()
    server.use(
      withMigrations([
        { storageKey: 'discord_banner_dismissed', notificationId: RECORD_A },
      ]),
      handler,
    )

    renderStack()
    await screen.findByText('Upgrade to Pro')
    await waitFor(() => expect(carried()).toHaveProperty(RECORD_A))

    expect(window.localStorage.getItem('discord_banner_dismissed')).toBe('1')
  })

  it('ignores the markers of earlier versions and of other accounts', async () => {
    window.localStorage.setItem('textbee.notifications.migrated', '1')
    window.localStorage.setItem(
      `textbee.notifications.migrated.${mockUser.id}`,
      '1',
    )
    window.localStorage.setItem(
      carriedKey('someone-else'),
      JSON.stringify({ [RECORD_A]: { discord_banner_dismissed: '1' } }),
    )
    window.localStorage.setItem('discord_banner_dismissed', '1')
    const { posted, handler } = recordDismissals()
    server.use(
      withMigrations([
        { storageKey: 'discord_banner_dismissed', notificationId: RECORD_A },
      ]),
      handler,
    )

    renderStack()

    await waitFor(() => expect(carried()).toHaveProperty(RECORD_A))
    expect(posted).toHaveLength(1)
  })
})

describe('dialogs', () => {
  const modal = (id: string, title: string) => ({
    ...mockNotificationFeed.notifications[0],
    id,
    key: `modal-${id}`,
    placement: 'modal',
    title,
    body: undefined,
    actions: [],
  })
  const first = modal('6700000000000000000000d1', 'First dialog')
  const second = modal('6700000000000000000000d2', 'Second dialog')

  it('reveals at most one dialog per page load', async () => {
    let feedCalls = 0
    server.use(
      http.get(feedUrl, () => {
        feedCalls += 1
        return HttpResponse.json({
          ...mockNotificationFeed,
          notifications: [feedCalls === 1 ? first : second],
        })
      }),
      http.post(dismissPattern, () => HttpResponse.json({ success: true })),
    )

    renderWithProviders(
      <NotificationProvider>
        <NotificationModalHost />
      </NotificationProvider>,
    )

    expect(
      await screen.findByRole('dialog', {}, { timeout: 3000 }),
    ).toHaveTextContent('First dialog')
    await userEvent.click(screen.getByRole('button', { name: 'Not now' }))

    await waitFor(() => expect(feedCalls).toBeGreaterThan(1))
    // Longer than the reveal delay, so a second dialog would have opened.
    await new Promise((resolve) => setTimeout(resolve, 1300))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(screen.queryByText('Second dialog')).not.toBeInTheDocument()
  })

  it('keeps a closed dialog closed after a reload in the same tab', async () => {
    window.sessionStorage.setItem(
      closedModalsKey(mockUser.id),
      JSON.stringify({ [first.id]: Date.now() }),
    )
    server.use(
      http.get(feedUrl, () =>
        HttpResponse.json({ ...mockNotificationFeed, notifications: [first] }),
      ),
    )

    renderWithProviders(
      <NotificationProvider>
        <NotificationModalHost />
      </NotificationProvider>,
    )

    await new Promise((resolve) => setTimeout(resolve, 1300))
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('ignores dialogs another user closed in this tab', async () => {
    window.sessionStorage.setItem(
      closedModalsKey('someone-else'),
      JSON.stringify({ [first.id]: Date.now() }),
    )
    server.use(
      http.get(feedUrl, () =>
        HttpResponse.json({ ...mockNotificationFeed, notifications: [first] }),
      ),
    )

    renderWithProviders(
      <NotificationProvider>
        <NotificationModalHost />
      </NotificationProvider>,
    )

    expect(
      await screen.findByRole('dialog', {}, { timeout: 3000 }),
    ).toHaveTextContent('First dialog')
  })

  it('remembers a closed dialog per user only when it is dismissible', async () => {
    const fixed = { ...second, dismissible: false }
    server.use(
      http.get(feedUrl, () =>
        HttpResponse.json({ ...mockNotificationFeed, notifications: [fixed] }),
      ),
    )
    const key = closedModalsKey(mockUser.id)

    renderWithProviders(
      <NotificationProvider>
        <NotificationModalHost />
      </NotificationProvider>,
    )
    await screen.findByRole('dialog', {}, { timeout: 3000 })
    await userEvent.click(screen.getByRole('button', { name: 'Not now' }))

    expect(window.sessionStorage.getItem(key)).toBeNull()
  })

  it('stores a closed dismissible dialog under the user key', async () => {
    server.use(
      http.get(feedUrl, () =>
        HttpResponse.json({ ...mockNotificationFeed, notifications: [first] }),
      ),
      http.post(dismissPattern, () => HttpResponse.json({ success: true })),
    )

    renderWithProviders(
      <NotificationProvider>
        <NotificationModalHost />
      </NotificationProvider>,
    )
    await screen.findByRole('dialog', {}, { timeout: 3000 })
    await userEvent.click(screen.getByRole('button', { name: 'Not now' }))

    expect(
      JSON.parse(
        window.sessionStorage.getItem(closedModalsKey(mockUser.id)) ?? '{}',
      ),
    ).toEqual({ [first.id]: expect.any(Number) })
  })
})

describe('holding back what this browser already cleared', () => {
  const CARRIED = carriedKey(mockUser.id)
  const tile = mockNotificationFeed.notifications[0]
  const dialog = {
    ...tile,
    id: '6700000000000000000000e1',
    key: 'modal-held',
    placement: 'modal',
    title: 'Held dialog',
    body: undefined,
    actions: [],
  }
  const other = {
    ...tile,
    id: '6700000000000000000000e2',
    key: 'other-tile',
    title: 'Other tile',
  }
  const settle = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms))

  it('never shows a dismissed tile while its carry-over is in flight', async () => {
    window.localStorage.setItem('discord_banner_dismissed', '1')
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let posted = 0
    let feedCalls = 0
    server.use(
      http.get(feedUrl, () => {
        feedCalls += 1
        return HttpResponse.json({
          ...mockNotificationFeed,
          // After the carry-over the server no longer serves it.
          notifications: feedCalls === 1 ? [tile, other] : [other],
          dismissalMigrations: [
            { storageKey: 'discord_banner_dismissed', notificationId: tile.id },
          ],
        })
      }),
      http.post(dismissPattern, async () => {
        posted += 1
        await gate
        return HttpResponse.json({ success: true })
      }),
    )

    renderStack()
    await screen.findByText('Other tile')
    await waitFor(() => expect(posted).toBe(1))
    expect(screen.queryByText('Upgrade to Pro')).not.toBeInTheDocument()

    release?.()
    await waitFor(() =>
      expect(window.localStorage.getItem(CARRIED)).toContain(tile.id),
    )
    expect(feedCalls).toBeGreaterThan(1)
    expect(screen.queryByText('Upgrade to Pro')).not.toBeInTheDocument()
    expect(screen.getByText('Other tile')).toBeInTheDocument()
  })

  it('holds back a tile snoozed until a future time', async () => {
    window.localStorage.setItem(
      'update_app_prompt_snooze_until',
      String(Date.now() + 2 * 60 * 60 * 1000),
    )
    server.use(
      http.get(feedUrl, () =>
        HttpResponse.json({
          ...mockNotificationFeed,
          notifications: [tile, other],
          dismissalMigrations: [
            {
              storageKey: 'update_app_prompt_snooze_until',
              notificationId: tile.id,
            },
          ],
        }),
      ),
      // Held open: only the hold can keep the tile away.
      http.post(dismissPattern, () => new Promise<never>(() => undefined)),
    )

    renderStack()
    await screen.findByText('Other tile')
    await settle()

    expect(screen.queryByText('Upgrade to Pro')).not.toBeInTheDocument()
  })

  it('shows a tile whose stored snooze has passed', async () => {
    window.localStorage.setItem(
      'update_app_prompt_snooze_until',
      String(Date.now() - 1000),
    )
    server.use(
      http.get(feedUrl, () =>
        HttpResponse.json({
          ...mockNotificationFeed,
          dismissalMigrations: [
            {
              storageKey: 'update_app_prompt_snooze_until',
              notificationId: tile.id,
            },
          ],
        }),
      ),
    )

    renderStack()

    expect(await screen.findByText('Upgrade to Pro')).toBeInTheDocument()
  })

  it('never reveals a dismissed dialog while its carry-over is in flight', async () => {
    window.localStorage.setItem('survey_modal_has_submitted', 'true')
    server.use(
      http.get(feedUrl, () =>
        HttpResponse.json({
          ...mockNotificationFeed,
          notifications: [dialog],
          dismissalMigrations: [
            {
              storageKey: 'survey_modal_has_submitted',
              notificationId: dialog.id,
            },
          ],
        }),
      ),
      http.post(dismissPattern, () => new Promise<never>(() => undefined)),
    )

    renderWithProviders(
      <NotificationProvider>
        <NotificationModalHost />
      </NotificationProvider>,
    )

    // Longer than the reveal delay.
    await settle(1300)
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('lets server state decide about what was carried over', async () => {
    window.localStorage.setItem(
      CARRIED,
      JSON.stringify({ [tile.id]: { discord_banner_dismissed: '1' } }),
    )
    window.localStorage.setItem('discord_banner_dismissed', '1')
    server.use(
      http.get(feedUrl, () =>
        HttpResponse.json({
          ...mockNotificationFeed,
          dismissalMigrations: [
            { storageKey: 'discord_banner_dismissed', notificationId: tile.id },
          ],
        }),
      ),
    )

    renderStack()

    expect(await screen.findByText('Upgrade to Pro')).toBeInTheDocument()
  })

  it('lets server state decide after the carry-over lands', async () => {
    window.localStorage.setItem('discord_banner_dismissed', '1')
    let feedCalls = 0
    server.use(
      http.get(feedUrl, () => {
        feedCalls += 1
        return HttpResponse.json({
          ...mockNotificationFeed,
          dismissalMigrations: [
            { storageKey: 'discord_banner_dismissed', notificationId: tile.id },
          ],
        })
      }),
      http.post(dismissPattern, () => HttpResponse.json({ success: true })),
    )

    renderStack()

    // The server still serves it after the refetch, so it is shown.
    expect(await screen.findByText('Upgrade to Pro')).toBeInTheDocument()
    expect(feedCalls).toBeGreaterThan(1)
    expect(window.localStorage.getItem(CARRIED)).toContain(tile.id)
  })
})

describe('review follow-ups', () => {
  const tile = mockNotificationFeed.notifications[0]
  const other = {
    ...tile,
    id: '6700000000000000000000f2',
    key: 'other-tile',
    title: 'Other tile',
  }
  const dismissUrl = (id: string) =>
    `${API}${ApiEndpoints.notifications.dismiss(id)}`
  const settle = (ms = 50) => new Promise((resolve) => setTimeout(resolve, ms))

  it('mounts the live region while loading and keeps it for the first tiles', async () => {
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    server.use(
      http.get(feedUrl, async () => {
        await gate
        return HttpResponse.json(mockNotificationFeed)
      }),
    )

    const { container } = renderStack()
    const region = container.querySelector('[aria-live="polite"]')
    expect(region).not.toBeNull()
    expect(region!.getAttribute('class')).toContain('pt-3')
    expect(container.textContent).toBe('')

    release?.()
    const title = await screen.findByText('Upgrade to Pro')
    expect(title.closest('[aria-live="polite"]')).toBe(region)
  })

  it('keeps a tile out while its dismissal is in flight, even if a refetch returns it', async () => {
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let dismissed = false
    server.use(
      http.get(feedUrl, () =>
        HttpResponse.json({
          ...mockNotificationFeed,
          notifications: dismissed ? [other] : [tile, other],
        }),
      ),
      http.post(dismissUrl(tile.id), async () => {
        await gate
        dismissed = true
        return HttpResponse.json({ success: true })
      }),
    )
    const queryClient = retryingQueryClient()

    renderStack(queryClient)
    await screen.findByText('Upgrade to Pro')
    await userEvent.click(
      screen.getByRole('button', { name: /Dismiss: Upgrade to Pro/ }),
    )
    await waitFor(() =>
      expect(screen.queryByText('Upgrade to Pro')).not.toBeInTheDocument(),
    )

    // The server still serves it while the post is in flight.
    await queryClient.refetchQueries({ queryKey: queryKeys.notificationFeed(mockUser.id) })
    expect(
      queryClient
        .getQueryData<any>(queryKeys.notificationFeed(mockUser.id))
        .notifications.some((n: any) => n.id === tile.id),
    ).toBe(true)
    expect(screen.queryByText('Upgrade to Pro')).not.toBeInTheDocument()

    release?.()
    await settle(100)
    expect(screen.queryByText('Upgrade to Pro')).not.toBeInTheDocument()
    expect(screen.getByText('Other tile')).toBeInTheDocument()
  })

  it('puts back only the failed dismissal when dismissals overlap', async () => {
    let releaseOther: (() => void) | undefined
    const otherGate = new Promise<void>((resolve) => {
      releaseOther = resolve
    })
    let feedCalls = 0
    server.use(
      // Refetches are held open, so only the cache decides what shows.
      http.get(feedUrl, async () => {
        feedCalls += 1
        if (feedCalls > 1) await new Promise(() => undefined)
        return HttpResponse.json({
          ...mockNotificationFeed,
          notifications: [tile, other],
        })
      }),
      http.post(dismissUrl(other.id), async () => {
        await otherGate
        return HttpResponse.error()
      }),
      http.post(dismissUrl(tile.id), () => HttpResponse.json({ success: true })),
    )

    renderStack()
    await screen.findByText('Other tile')

    // The failing one starts first, so its snapshot still held the other.
    await userEvent.click(
      screen.getByRole('button', { name: /Dismiss: Other tile/ }),
    )
    await userEvent.click(
      screen.getByRole('button', { name: /Dismiss: Upgrade to Pro/ }),
    )
    await settle(100)
    releaseOther?.()

    expect(await screen.findByText('Other tile')).toBeInTheDocument()
    await waitFor(() => expect(toastSpy).toHaveBeenCalled())
    expect(screen.queryByText('Upgrade to Pro')).not.toBeInTheDocument()
  })

  it('finishes the carry-over only after a refetch succeeds, without posting again', async () => {
    const CARRIED = carriedKey(mockUser.id)
    window.localStorage.setItem('discord_banner_dismissed', '1')
    let feedCalls = 0
    let posts = 0
    server.use(
      http.get(feedUrl, () => {
        feedCalls += 1
        if (feedCalls === 2) return HttpResponse.error()
        return HttpResponse.json({
          ...mockNotificationFeed,
          notifications: feedCalls === 1 ? [tile, other] : [other],
          dismissalMigrations: [
            { storageKey: 'discord_banner_dismissed', notificationId: tile.id },
          ],
        })
      }),
      http.post(dismissPattern, () => {
        posts += 1
        return HttpResponse.json({ success: true })
      }),
    )

    renderStack()
    await screen.findByText('Other tile')
    await waitFor(() => expect(feedCalls).toBe(2))
    // The refetch failed: still held back and not marked.
    expect(window.localStorage.getItem(CARRIED)).toBeNull()
    expect(screen.queryByText('Upgrade to Pro')).not.toBeInTheDocument()

    await waitFor(
      () => expect(window.localStorage.getItem(CARRIED)).toContain(tile.id),
      {
      timeout: 4000,
    })
    expect(feedCalls).toBe(3)
    expect(posts).toBe(1)
    expect(screen.queryByText('Upgrade to Pro')).not.toBeInTheDocument()
  })
})

describe('one dialog per page load', () => {
  const modal = (id: string, title: string) => ({
    ...mockNotificationFeed.notifications[0],
    id,
    key: `modal-${id}`,
    placement: 'modal',
    title,
    body: undefined,
    actions: [],
  })

  it('reveals no replacement when the first dialog leaves the feed', async () => {
    const first = modal('6700000000000000000000f5', 'First dialog')
    const second = modal('6700000000000000000000f6', 'Second dialog')
    let feedCalls = 0
    server.use(
      http.get(feedUrl, () => {
        feedCalls += 1
        return HttpResponse.json({
          ...mockNotificationFeed,
          notifications: [feedCalls === 1 ? first : second],
        })
      }),
    )
    const queryClient = makeTestQueryClient()

    renderWithProviders(
      <NotificationProvider>
        <NotificationModalHost />
      </NotificationProvider>,
      { queryClient },
    )
    expect(
      await screen.findByRole('dialog', {}, { timeout: 3000 }),
    ).toHaveTextContent('First dialog')

    await queryClient.refetchQueries({ queryKey: queryKeys.notificationFeed(mockUser.id) })
    await new Promise((resolve) => setTimeout(resolve, 1300))

    expect(screen.queryByText('Second dialog')).not.toBeInTheDocument()
  })
})

describe('the space of the slot', () => {
  const slotClasses = () =>
    screen.getByRole('group', { name: 'Notifications' }).className

  it('is the same while waiting, without notices and with notices', async () => {
    let answer = () => undefined as void
    const answered = new Promise<void>((resolve) => (answer = resolve))
    server.use(
      http.get(feedUrl, async () => {
        await answered
        return HttpResponse.json(mockNotificationFeed)
      }),
    )
    renderStack()
    const waiting = slotClasses()
    expect(waiting).toContain('pt-3')

    answer()
    await screen.findByText('Upgrade to Pro')
    expect(slotClasses()).toBe(waiting)

    cleanup()
    let empty = false
    server.use(
      http.get(feedUrl, () => {
        empty = true
        return HttpResponse.json({ ...mockNotificationFeed, notifications: [] })
      }),
    )
    renderStack()
    await waitFor(() => expect(empty).toBe(true))
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
    expect(slotClasses()).toBe(waiting)
  })
})
