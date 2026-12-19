import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { QueryClient } from '@tanstack/react-query'
import { http, HttpResponse } from 'msw'
import {
  act,
  makeTestQueryClient,
  renderWithProviders,
  screen,
  userEvent,
  waitFor,
} from '@/test/render'
import { ApiEndpoints } from '@/config/api'
import { queryKeys, type ServedNotification } from '@/lib/api'
import { feedCopyKey } from '@/lib/notices/feed-copy'
import { mockUser } from '@/test/fixtures'
import { server } from '@/test/msw/server'
import { serveNotice } from '@/test/serve-notice'
import { ENGINE_MARKER_KEY } from './engine-marker'
import { NotificationModalHost } from './notification-modal-host'
import { NotificationProvider } from './notification-provider'
import { NotificationTileStack } from './notification-tile-stack'

// One failed lookup on the server, for a free account at its limit.

vi.mock('./legacy-alert-stack', () => ({
  LegacyAlertStack: () => <div>The old upgrade bar</div>,
}))
vi.mock('./legacy-modal-host', () => ({ LegacyModalHost: () => null }))

const API = process.env.NEXT_PUBLIC_API_BASE_URL ?? ''
const OLD = 'The old upgrade bar'
const NEW = /Monthly limit reached/
const DISCORD = /Questions or feedback/
const POP_UP = 'Join Our Discord Community!'

const limitReached = serveNotice('quota-exceeded-pro', {
  values: { 'usage.used': 300, 'usage.limit': 300, 'promo.line': '' },
})
const discord = serveNotice('join-discord')
const popUp = serveNotice('join-community-modal')

type Answer = {
  shown?: ServedNotification[]
  uncertain?: ServedNotification[]
  fails?: boolean
}
/** One per request. The last one repeats. */
let answers: Answer[]
let asked: number
let queryClient: QueryClient

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  asked = 0
  server.use(
    http.get(`${API}${ApiEndpoints.notifications.feed()}`, () => {
      const answer = answers[Math.min(asked, answers.length - 1)]
      asked += 1
      if (answer.fails) return new HttpResponse(null, { status: 500 })
      return HttpResponse.json({
        engineEnabled: true,
        settings: { maxTilesAtOnce: 7, maxModalsPerLoad: 1 },
        notifications: answer.shown ?? [],
        uncertain: answer.uncertain?.map(({ id }) => id),
      })
    }),
    http.post(`${API}/notifications/:id/dismiss`, () =>
      HttpResponse.json({ success: true }),
    ),
  )
})

const load = () => {
  queryClient = makeTestQueryClient()
  renderWithProviders(
    <NotificationProvider>
      <NotificationTileStack />
      <NotificationModalHost />
    </NotificationProvider>,
    { queryClient },
  )
}
const ask = () =>
  act(() =>
    queryClient.refetchQueries({
      queryKey: queryKeys.notificationFeed(mockUser.id),
    }),
  )
const pause = (ms: number) =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)))

/** Watches until `done`, and fails at the first moment without an upgrade bar. */
const alwaysAnUpgradeBar = async (done: () => boolean) => {
  const end = Date.now() + 9000
  while (!done()) {
    if (Date.now() > end) throw new Error('It took too long')
    const bars = [screen.queryByText(OLD), screen.queryByText(NEW)]
    expect(bars.filter(Boolean)).toHaveLength(1)
    await pause(20)
  }
}

describe('the first answer of a page', () => {
  it.each([
    ['a new browser', false],
    ['a browser that had the new system', true],
  ])('keeps the old bar until the notice is judged: %s', async (_name, had) => {
    if (had) window.localStorage.setItem(ENGINE_MARKER_KEY, '1')
    answers = [
      { shown: [discord], uncertain: [limitReached] },
      { shown: [limitReached, discord] },
    ]
    load()
    await screen.findByText(OLD)
    await alwaysAnUpgradeBar(() => screen.queryByText(NEW) !== null)
    expect(asked).toBe(2)
    expect(screen.queryByText(OLD)).toBeNull()
    expect(screen.getByText(DISCORD)).toBeInTheDocument()
  }, 12_000)

  it('asks twice more, then waits for the next complete answer', async () => {
    const incomplete = { shown: [discord], uncertain: [limitReached] }
    answers = [
      ...Array.from({ length: 5 }, () => incomplete),
      { shown: [limitReached, discord] },
    ]
    load()
    await alwaysAnUpgradeBar(() => asked === 3)
    const end = Date.now() + 3300
    await alwaysAnUpgradeBar(() => Date.now() > end)
    expect(asked).toBe(3)

    // The reader comes back to the tab.
    for (const count of [4, 5]) {
      await ask()
      await alwaysAnUpgradeBar(() => asked === count)
      expect(screen.getByText(OLD)).toBeInTheDocument()
      expect(screen.queryByText(DISCORD)).toBeNull()
    }
    expect(window.localStorage.getItem(feedCopyKey(mockUser.id))).toBeNull()

    await ask()
    await alwaysAnUpgradeBar(() => screen.queryByText(NEW) !== null)
    expect(asked).toBe(6)
    expect(screen.queryByText(OLD)).toBeNull()
  }, 20_000)

  it('stores nothing and keeps the old bar when asking again fails', async () => {
    answers = [{ shown: [discord], uncertain: [limitReached] }, { fails: true }]
    load()
    await alwaysAnUpgradeBar(() => asked === 3)
    await pause(3300)
    expect(asked).toBe(3)
    expect(screen.getByText(OLD)).toBeInTheDocument()
    expect(window.localStorage.getItem(feedCopyKey(mockUser.id))).toBeNull()
  }, 15_000)
})

describe('a later answer', () => {
  it('keeps what is on screen, and drops it when the server can judge it', async () => {
    answers = [
      { shown: [limitReached, discord] },
      { shown: [discord], uncertain: [limitReached] },
      { uncertain: [limitReached, discord] },
      { shown: [discord] },
    ]
    load()
    const bar = await screen.findByText(NEW)
    await ask()
    expect(screen.getByText(NEW)).toBe(bar)
    expect(
      bar.compareDocumentPosition(screen.getByText(DISCORD)) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    await ask()
    expect(screen.getByText(NEW)).toBe(bar)
    expect(screen.getByText(DISCORD)).toBeInTheDocument()
    await ask()
    await waitFor(() => expect(screen.queryByText(NEW)).toBeNull())
    expect(screen.getByText(DISCORD)).toBeInTheDocument()
  })

  it('shows one of a group when another one took the place of a kept one', async () => {
    const other = { ...discord, id: 'other', title: 'Another sale', group: 'quota' }
    answers = [
      { shown: [limitReached, discord] },
      { shown: [other, discord], uncertain: [limitReached] },
      { shown: [other, discord] },
    ]
    load()
    const bar = await screen.findByText(NEW)
    await ask()
    await pause(50)
    expect(screen.getByText(NEW)).toBe(bar)
    expect(screen.queryByText('Another sale')).toBeNull()
    await ask()
    await screen.findByText('Another sale')
    expect(screen.queryByText(NEW)).toBeNull()
  })

  it('never brings back a bar the reader closed', async () => {
    answers = [{ shown: [discord] }, { uncertain: [discord] }]
    load()
    await userEvent.click(
      await screen.findByRole('button', { name: /^Dismiss:/ }),
    )
    await waitFor(() => expect(asked).toBe(2))
    await ask()
    await pause(50)
    expect(screen.queryByText(DISCORD)).toBeNull()
  })

  it('keeps an open pop-up open', async () => {
    answers = [{ shown: [popUp] }, { uncertain: [popUp] }]
    load()
    await screen.findByText(POP_UP, {}, { timeout: 2000 })
    await ask()
    await pause(50)
    expect(screen.getByText(POP_UP)).toBeInTheDocument()
  })
})
