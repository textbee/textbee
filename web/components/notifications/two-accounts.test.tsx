import { beforeEach, describe, expect, it, vi } from 'vitest'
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
import { queryKeys, type NotificationFeed } from '@/lib/api'
import { feedCopyKey, forgetFeedCopies } from '@/lib/notices/feed-copy'
import { mockNotificationFeed, mockUser } from '@/test/fixtures'
import { server } from '@/test/msw/server'
import { serveNotice } from '@/test/serve-notice'
import { NotificationProvider } from './notification-provider'
import { NotificationTileStack } from './notification-tile-stack'

// Another tab signs in with another account, so this tab changes account
// without a page load.

vi.mock('./legacy-alert-stack', () => ({
  LegacyAlertStack: () => <div>Old banners</div>,
}))

const feedUrl = `${process.env.NEXT_PUBLIC_API_BASE_URL ?? ''}${ApiEndpoints.notifications.feed()}`
const SECOND = 'user_test_2'

let session: unknown
let second: () => Response | Promise<Response>
let asked: URLSearchParams[]

const anotherTabSays = async (next: unknown) => {
  session = next
  await act(async () => {
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: 'nextauth.message',
        newValue: JSON.stringify({
          event: 'session',
          data: { trigger: 'signIn' },
          timestamp: Date.now(),
        }),
      }),
    )
    await new Promise((resolve) => setTimeout(resolve, 50))
  })
}
const secondSession = {
  ...mockSession,
  user: { ...mockSession.user, id: SECOND, email: 'second@example.com' },
}

beforeEach(() => {
  window.localStorage.clear()
  session = mockSession
  asked = []
  second = () => HttpResponse.json({ ...mockNotificationFeed, notifications: [] })
  server.use(
    http.get('*/api/auth/session', () => HttpResponse.json(session as object)),
    http.get(feedUrl, ({ request }) => {
      asked.push(new URL(request.url).searchParams)
      return session === secondSession
        ? second()
        : HttpResponse.json(mockNotificationFeed)
    }),
  )
})

const load = () => {
  const queryClient = makeTestQueryClient()
  renderWithProviders(
    <NotificationProvider>
      <input aria-label='A message' />
      <NotificationTileStack />
    </NotificationProvider>,
    { queryClient },
  )
  return queryClient
}

it('shows nothing of the first account to the second one', async () => {
  const queryClient = load()
  await screen.findByText('Upgrade to Pro')
  await anotherTabSays(secondSession)
  await waitFor(() => expect(screen.queryByText('Upgrade to Pro')).toBeNull())
  await waitFor(() => expect(asked).toHaveLength(2))

  expect(asked[1].get('load')).not.toBe(asked[0].get('load'))
  expect(asked[1].get('showing')).toBeNull()
  const feedOf = (id: string) =>
    queryClient.getQueryData<NotificationFeed>(queryKeys.notificationFeed(id))
  await waitFor(() => expect(feedOf(SECOND)?.notifications).toEqual([]))
  const copyOf = (id: string) =>
    JSON.parse(window.localStorage.getItem(feedCopyKey(id)) ?? 'null')
  expect(copyOf(mockUser.id).notifications).toHaveLength(1)
  expect(copyOf(SECOND).notifications).toEqual([])
})

it('decides again for the second account', async () => {
  second = () =>
    HttpResponse.json({ engineEnabled: false, settings: null, notifications: [] })
  load()
  await screen.findByText('Upgrade to Pro')
  await anotherTabSays(secondSession)
  await screen.findByText('Old banners')
  expect(screen.queryByText('Upgrade to Pro')).toBeNull()
})

it('keeps the page when the session cannot be read for a moment', async () => {
  load()
  await screen.findByText('Upgrade to Pro')
  await userEvent.type(screen.getByLabelText('A message'), 'Hello')
  await anotherTabSays({})
  expect(screen.getByLabelText('A message')).toHaveValue('Hello')
  expect(screen.getByText('Upgrade to Pro')).toBeInTheDocument()
  expect(asked).toHaveLength(1)
})

it('never puts the email of the first account in the payment link of the second', async () => {
  const pastDue = {
    ...mockNotificationFeed,
    notifications: [serveNotice('past-due-billing')],
  }
  // The profile in the memory stays the one of the first account.
  const profile = { ...mockUser, email: 'changed@example.com' }
  server.use(
    http.get(
      `${process.env.NEXT_PUBLIC_API_BASE_URL ?? ''}${ApiEndpoints.auth.whoAmI()}`,
      () => HttpResponse.json({ data: profile }),
    ),
    http.get(feedUrl, () => HttpResponse.json(pastDue)),
  )
  const queryClient = load()
  const emailInLink = () =>
    new URL(
      screen.getByRole('link', { name: 'Update payment' }).getAttribute('href')!,
    ).searchParams.get('email')
  await screen.findByRole('link', { name: 'Update payment' })
  await waitFor(() => expect(emailInLink()).toBe('changed@example.com'))

  await anotherTabSays(secondSession)
  await screen.findByRole('link', { name: 'Update payment' })
  await waitFor(() => expect(emailInLink()).toBe('second@example.com'))
  expect(queryClient.getQueryData(queryKeys.currentUser)).toMatchObject({
    id: mockUser.id,
  })
  expect(emailInLink()).toBe('second@example.com')
})

it('stores no copy from an answer that arrives after a sign-out in another tab', async () => {
  let release = () => undefined as void
  const held = new Promise<void>((resolve) => (release = resolve))
  let hold = false
  server.use(
    http.get(feedUrl, async () => {
      if (hold) await held
      return HttpResponse.json({ ...mockNotificationFeed })
    }),
  )
  const copy = () => window.localStorage.getItem(feedCopyKey(mockUser.id))
  const key = queryKeys.notificationFeed(mockUser.id)
  const queryClient = load()
  await waitFor(() => expect(copy()).not.toBeNull())

  hold = true
  // Another text, so that the late answer is a new one.
  queryClient.setQueryData<NotificationFeed>(key, (feed) => ({
    ...feed!,
    notifications: [],
  }))
  const late = queryClient.refetchQueries({ queryKey: key })
  forgetFeedCopies()
  release()
  await act(() => late)
  await screen.findByText('Upgrade to Pro')
  expect(copy()).toBeNull()

  // After the next sign-in the page loads again.
  cleanup()
  await new Promise((resolve) => setTimeout(resolve, 5))
  load()
  await waitFor(() => expect(copy()).not.toBeNull())
})

describe('a view of the first account', () => {
  let views: string[]
  let answerView: (response: Response) => void

  beforeEach(() => {
    views = []
    server.use(
      http.post(
        `${process.env.NEXT_PUBLIC_API_BASE_URL ?? ''}${ApiEndpoints.notifications.events()}`,
        async ({ request }) => {
          const { events } = (await request.json()) as {
            events: Array<{ type: string; notificationId: string }>
          }
          views.push(events[0].notificationId)
          return new Promise<Response>((resolve) => (answerView = resolve))
        },
      ),
    )
  })
  const pause = (ms: number) =>
    act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)))

  it.each([
    ['before', async () => {
      answerView(HttpResponse.error())
      await pause(100)
      await anotherTabSays(secondSession)
    }],
    ['after', async () => {
      await anotherTabSays(secondSession)
      answerView(HttpResponse.error())
    }],
  ])('is not sent again when it fails %s the change', async (_when, failAndChange) => {
    load()
    await waitFor(() => expect(views).toHaveLength(1), { timeout: 2500 })
    await failAndChange()
    await pause(3500)
    expect(views).toHaveLength(1)
  }, 10_000)

  it('is sent once when the first account comes back before the answer', async () => {
    load()
    await waitFor(() => expect(views).toHaveLength(1), { timeout: 2500 })
    await anotherTabSays(secondSession)
    await waitFor(() => expect(screen.queryByText('Upgrade to Pro')).toBeNull())
    await anotherTabSays(mockSession)
    await screen.findByText('Upgrade to Pro')
    await pause(1300)
    expect(views).toHaveLength(1)
    answerView(HttpResponse.json({ recorded: 1 }))
  })
})
