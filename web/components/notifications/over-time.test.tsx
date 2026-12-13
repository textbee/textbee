import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { QueryClient } from '@tanstack/react-query'
import { http, HttpResponse } from 'msw'
import {
  act,
  cleanup,
  makeTestQueryClient,
  mockSession,
  renderWithProviders,
  screen,
  userEvent,
  waitFor,
} from '@/test/render'
import { ApiEndpoints } from '@/config/api'
import { queryKeys, type ServedNotification } from '@/lib/api'
import { DEFAULT_NOTICES } from '@/test/default-notices'
import { mockUser } from '@/test/fixtures'
import { server } from '@/test/msw/server'
import { serveNotice } from '@/test/serve-notice'
import { ENGINE_MARKER_KEY } from './engine-marker'
import { NotificationModalHost } from './notification-modal-host'
import { NotificationProvider } from './notification-provider'
import { NotificationTileStack } from './notification-tile-stack'

// One account over several days, with a server that remembers what was closed.

const path = vi.hoisted(() => ({ current: '/dashboard' }))
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  usePathname: () => path.current,
}))
vi.mock('./legacy-alert-stack', () => ({
  LegacyAlertStack: () => <div data-testid='old-banners' />,
}))

const API = process.env.NEXT_PUBLIC_API_BASE_URL ?? ''
const HOUR = 60 * 60 * 1000

const VALUES = {
  'devices.outdatedNames': 'Google Pixel 8',
  'devices.outdatedVerb': 'is',
  'app.latestVersion': '2.9.0 (build 20)',
  'device.onName': '',
  'account.deletionIn': 'in 20 days.',
  'usage.used': 240,
  'usage.limit': 300,
  'usage.percent': 80,
  'promo.line': '',
  'user.name': mockUser.name,
  'user.email': mockUser.email,
}
const other: ServedNotification = {
  ...serveNotice('join-discord'),
  id: 'other',
  title: 'Another notice',
  actions: [],
}

let feed: ServedNotification[]
let limit: number
let closedUntil: Map<string, number>
let dismissals: Array<{ id: string; actionIndex?: number }>
let views: string[]
let requests: URLSearchParams[]

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  window.localStorage.setItem(ENGINE_MARKER_KEY, '1')
  vi.useFakeTimers({ toFake: ['Date'], now: Date.now() })
  path.current = '/dashboard'
  limit = 7
  closedUntil = new Map()
  dismissals = []
  views = []
  requests = []
  server.use(
    // The session is read again when the tab comes back.
    http.get('*/api/auth/session', () => HttpResponse.json(mockSession)),
    http.get(`${API}${ApiEndpoints.notifications.feed()}`, ({ request }) => {
      requests.push(new URL(request.url).searchParams)
      return HttpResponse.json({
        engineEnabled: true,
        settings: { maxTilesAtOnce: limit, maxModalsPerLoad: 1 },
        notifications: feed.filter(
          ({ id }) => (closedUntil.get(id) ?? 0) <= Date.now(),
        ),
      })
    }),
    http.post(
      `${API}${ApiEndpoints.notifications.events()}`,
      async ({ request }) => {
        const { events } = (await request.json()) as {
          events: Array<{ notificationId: string; type: string }>
        }
        for (const event of events) {
          if (event.type === 'impression') views.push(event.notificationId)
        }
        return HttpResponse.json({ recorded: events.length })
      },
    ),
    http.post(
      `${API}/notifications/:id/dismiss`,
      async ({ params, request }) => {
        const id = String(params.id)
        const { actionIndex } = (await request.json()) as { actionIndex?: number }
        dismissals.push({ id, actionIndex })
        const notice = feed.find((each) => each.id === id)
        const rule = DEFAULT_NOTICES.find(({ key }) => key === notice?.key)?.dismiss
        const action =
          actionIndex === undefined ? undefined : notice?.actions[actionIndex]
        const hours =
          action?.type === 'done'
            ? Infinity
            : (action?.hours ?? rule?.snoozeHours ?? Infinity)
        closedUntil.set(id, Date.now() + hours * HOUR)
        return HttpResponse.json({ success: true })
      },
    ),
  )
})
afterEach(() => vi.useRealTimers())

const page = () => (
  <NotificationProvider>
    <NotificationTileStack />
    <NotificationModalHost />
  </NotificationProvider>
)
let queryClient: QueryClient
let view: ReturnType<typeof renderWithProviders>
const load = () => {
  cleanup()
  queryClient = makeTestQueryClient()
  view = renderWithProviders(page(), { queryClient })
}
const later = (ms: number) => vi.setSystemTime(Date.now() + ms)
const pause = (ms: number) =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)))
/** What every action of the reader does to the account data. */
const accountChanged = () =>
  act(() => {
    queryClient.setQueryData(queryKeys.currentUser, (before: object) => ({
      ...before,
      changed: Date.now(),
    }))
  })

const BARS = DEFAULT_NOTICES.filter(({ placement }) => placement === 'tile').map(
  ({ key }) => key,
)

describe.each(BARS)('the bar %s', (key) => {
  it('stays until the reader closes it or the problem is fixed', async () => {
    const notice = serveNotice(key, { values: VALUES })
    const title = notice.title
    feed = [notice, other]
    load()
    const shown = await screen.findByText(title)

    // Another one is closed.
    await userEvent.click(
      screen.getByRole('button', { name: 'Dismiss: Another notice' }),
    )
    await waitFor(() => expect(screen.queryByText('Another notice')).toBeNull())
    await waitFor(() => expect(dismissals).toHaveLength(1))
    expect(screen.getByText(title)).toBe(shown)

    // The feed is loaded again.
    const before = requests.length
    await act(() =>
      queryClient.refetchQueries({ queryKey: queryKeys.notificationFeed(mockUser.id) }),
    )
    expect(requests.length).toBe(before + 1)
    expect(requests.at(-1)!.get('showing')).toContain(notice.id)
    expect(screen.getByText(title)).toBe(shown)

    // The page is loaded again, the same day and the next day.
    load()
    await screen.findByText(title)
    later(26 * HOUR)
    load()
    await screen.findByText(title)
    expect(screen.queryByText('Another notice')).toBeNull()

    // Only the ones that can be closed have a close control.
    const close = screen.queryByRole('button', { name: `Dismiss: ${title}` })
    expect(Boolean(close)).toBe(key === 'join-discord')

    // The problem is fixed.
    await waitFor(() =>
      expect(queryClient.getQueryData(queryKeys.currentUser)).toBeDefined(),
    )
    feed = []
    accountChanged()
    await waitFor(() => expect(screen.queryByText(title)).toBeNull(), {
      timeout: 2000,
    })
  })
})

describe('closing the Discord bar', () => {
  it.each([
    ['with its close control', /^Dismiss:/, 'button', undefined],
    ['with its button', 'Join Discord', 'link', 0],
  ])('%s is for ever', async (_how, name, role, actionIndex) => {
    feed = [serveNotice('join-discord')]
    load()
    await userEvent.click(await screen.findByRole(role, { name }))
    await waitFor(() =>
      expect(dismissals).toEqual([{ id: 'join-discord', actionIndex }]),
    )
    await waitFor(() =>
      expect(screen.queryByText(/Questions or feedback/)).toBeNull(),
    )
    // The focus does not fall back to the top of the page.
    expect(screen.getByRole('group', { name: 'Notifications' })).toHaveFocus()
    later(400 * 24 * HOUR)
    load()
    await waitFor(() => expect(requests.length).toBeGreaterThan(1))
    await pause(50)
    expect(screen.queryByText(/Questions or feedback/)).toBeNull()
  })
})

const dialog = () => screen.findByRole('dialog', {}, { timeout: 2500 })
const noDialog = async () => {
  await pause(1000)
  expect(screen.queryByRole('dialog')).toBeNull()
}

describe.each([
  ['outdated-app-modal', 'Remind later', 1, 6],
  ['outdated-app-modal', "Don't ask again", 2, 720],
  ['outdated-app-modal', 'Close', undefined, 6],
  ['join-community-modal', 'Remind Me Later', 2, 24],
  ['join-community-modal', "I've Already Joined", 1, Infinity],
  ['join-community-modal', 'Close', undefined, 24],
  ['survey-invite', 'Remind Me Later', 0, 1],
  ['survey-invite', 'Already Submitted', 1, Infinity],
  ['survey-invite', 'Close', undefined, 1],
])('the pop-up %s closed with "%s"', (key, label, actionIndex, hours) => {
  it('stays open until then, and comes back when it should', async () => {
    feed = [serveNotice(key, { values: VALUES }), other]
    load()
    const opened = await dialog()

    // A new answer changes nothing for the reader.
    await act(() =>
      queryClient.refetchQueries({ queryKey: queryKeys.notificationFeed(mockUser.id) }),
    )
    expect(requests.at(-1)!.get('showing')!.split(',')[0]).toBe(key)
    expect(screen.getByRole('dialog')).toBe(opened)

    await userEvent.click(screen.getByRole('button', { name: label }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(dismissals).toEqual([{ id: key, actionIndex }]))

    if (hours === Infinity) {
      later(400 * 24 * HOUR)
      load()
      await noDialog()
      return
    }
    later(hours * HOUR - 60_000)
    load()
    await noDialog()
    later(61_000)
    load()
    await dialog()
  }, 15_000)
})

describe('a pop-up', () => {
  it('closes when its problem is fixed', async () => {
    feed = [serveNotice('outdated-app-modal', { values: VALUES })]
    load()
    await dialog()
    feed = []
    accountChanged()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), {
      timeout: 2000,
    })
    expect(dismissals).toEqual([])
  })

  it('gives the focus back to the page', async () => {
    feed = [serveNotice('join-community-modal')]
    load()
    const inside = await dialog()
    expect(inside.contains(document.activeElement)).toBe(true)
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(document.body.style.pointerEvents).not.toBe('none')
  })
})

describe('what shows on a page', () => {
  const bar = (id: string, extra: Partial<ServedNotification> = {}) => ({
    ...other,
    id,
    title: `Bar ${id}`,
    skipsLimit: undefined,
    ...extra,
  })

  it('follows the page without asking again, and keeps the limit', async () => {
    limit = 1
    feed = [bar('webhooks', { pages: ['/dashboard/webhooks'] }), bar('all')]
    load()
    await screen.findByText('Bar all')
    expect(screen.queryByText('Bar webhooks')).toBeNull()
    const asked = requests.length
    path.current = '/dashboard/webhooks'
    view.rerender(page())
    await screen.findByText('Bar webhooks')
    expect(screen.queryByText('Bar all')).toBeNull()
    expect(requests.length).toBe(asked)
  })

  it('never takes a bar away for a more important one', async () => {
    limit = 1
    feed = [bar('first')]
    load()
    await screen.findByText('Bar first')
    feed = [bar('new'), bar('first')]
    await act(() =>
      queryClient.refetchQueries({ queryKey: queryKeys.notificationFeed(mockUser.id) }),
    )
    await pause(30)
    expect(screen.getByText('Bar first')).toBeInTheDocument()
    expect(screen.queryByText('Bar new')).toBeNull()
  })

  it('names everything on screen, also with the most bars and a pop-up', async () => {
    limit = 20
    const bars = Array.from({ length: 21 }, (_, i) => bar(`bar-${i}`))
    feed = [...bars, serveNotice('join-community-modal')]
    load()
    await dialog()
    await act(() =>
      queryClient.refetchQueries({
        queryKey: queryKeys.notificationFeed(mockUser.id),
      }),
    )
    expect(requests.at(-1)!.get('showing')!.split(',')).toEqual([
      'join-community-modal',
      ...bars.slice(0, 20).map(({ id }) => id),
    ])
  })

  it('waits the seconds of the notice', async () => {
    feed = [bar('slow', { showAfterSeconds: 1 }), bar('fast')]
    load()
    await screen.findByText('Bar fast')
    expect(screen.queryByText('Bar slow')).toBeNull()
    await screen.findByText('Bar slow', {}, { timeout: 2000 })
  })

  it('counts a view after one second on screen, in a visible tab', async () => {
    const visibility = vi
      .spyOn(document, 'visibilityState', 'get')
      .mockReturnValue('hidden')
    feed = [bar('seen')]
    load()
    await screen.findByText('Bar seen')
    await pause(1200)
    expect(views).toEqual([])
    visibility.mockReturnValue('visible')
    act(() => void document.dispatchEvent(new Event('visibilitychange')))
    await pause(500)
    expect(views).toEqual([])
    await waitFor(() => expect(views).toEqual(['seen']), { timeout: 2000 })
    visibility.mockRestore()
  })
})

describe('a new answer of the account data', () => {
  it('reloads the feed once for several changes, and not for the same answer', async () => {
    feed = [other]
    load()
    await screen.findByText('Another notice')
    await waitFor(() => {
      expect(queryClient.getQueryData(queryKeys.currentUser)).toBeDefined()
      expect(
        queryClient.getQueryData(queryKeys.smsPermissionStatus),
      ).toBeDefined()
    })
    await pause(600)
    const asked = requests.length

    // Loaded again after an action of the reader, with the same answer.
    const account = queryClient.getQueryData(queryKeys.currentUser)
    await act(() =>
      queryClient.invalidateQueries({ queryKey: queryKeys.currentUser }),
    )
    await pause(700)
    expect(queryClient.getQueryData(queryKeys.currentUser)).toBe(account)
    expect(requests.length).toBe(asked)

    const status = queryClient.getQueryData(queryKeys.smsPermissionStatus)
    act(() => {
      queryClient.setQueryData(queryKeys.smsPermissionStatus, {
        ...(status as object),
      })
    })
    await pause(700)
    expect(requests.length).toBe(asked)

    act(() => {
      queryClient.setQueryData(queryKeys.smsPermissionStatus, {
        ...(status as object),
        needsSmsPermission: true,
      })
    })
    accountChanged()
    await pause(700)
    expect(requests.length).toBe(asked + 1)
    expect(requests.at(-1)!.get('v')).toBe('2')
    expect(requests.at(-1)!.get('load')).toBe(requests[0].get('load'))
  })
})

describe('the first answer about the SMS permission', () => {
  const sms = serveNotice('sms-permission-missing', { values: VALUES })
  const phoneSays = (needsSmsPermission: boolean) =>
    server.use(
      http.get(`${API}${ApiEndpoints.gateway.smsPermissionStatus()}`, () =>
        HttpResponse.json({ data: { needsSmsPermission } }),
      ),
    )
  const answered = () =>
    waitFor(() =>
      expect(
        queryClient.getQueryData(queryKeys.smsPermissionStatus),
      ).toBeDefined(),
    )

  it('reloads the feed when the notice is no longer needed', async () => {
    phoneSays(false)
    feed = [sms]
    load()
    await screen.findByText(sms.title)
    feed = []
    await waitFor(() => expect(screen.queryByText(sms.title)).toBeNull(), {
      timeout: 2000,
    })
  })

  it('reloads the feed when the notice is missing', async () => {
    phoneSays(true)
    feed = [other]
    load()
    await screen.findByText('Another notice')
    feed = [sms, other]
    await screen.findByText(sms.title, {}, { timeout: 2000 })
  })

  it.each([
    ['both say yes', true, () => [sms]],
    ['both say no', false, () => [other]],
  ])('reloads nothing when %s', async (_name, needed, list) => {
    phoneSays(needed)
    feed = list()
    load()
    await screen.findByText(feed[0].title)
    await answered()
    await pause(800)
    expect(requests).toHaveLength(1)
  })

  it('reloads once when the feed keeps its opinion', async () => {
    phoneSays(true)
    feed = [other]
    load()
    await answered()
    await pause(1800)
    expect(requests).toHaveLength(2)
  })
})
