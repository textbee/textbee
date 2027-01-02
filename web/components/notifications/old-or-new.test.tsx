import { useEffect, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { QueryClient } from '@tanstack/react-query'
import { http, HttpResponse } from 'msw'
import {
  act,
  cleanup,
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

// Which system a page uses, and how a page moves from one to the other.

vi.mock('./legacy-alert-stack', () => ({
  LegacyAlertStack: () => <div>Old banners</div>,
}))
// An old pop-up that opens as soon as it may.
vi.mock('@/app/(app)/dashboard/(components)/devices/update-app-modal', () => ({
  default: function OldPopUp({
    onOpenChange,
  }: {
    onOpenChange?: (open: boolean) => void
  }) {
    const [open, setOpen] = useState(true)
    useEffect(() => onOpenChange?.(open), [onOpenChange, open])
    return open ? (
      <button onClick={() => setOpen(false)}>Close the old pop-up</button>
    ) : null
  },
}))
vi.mock('@/components/shared/survey-modal', () => ({ SurveyModal: () => null }))
vi.mock('@/components/shared/join-community-modal', () => ({
  JoinCommunityModal: () => null,
}))

const feedUrl = `${process.env.NEXT_PUBLIC_API_BASE_URL ?? ''}${ApiEndpoints.notifications.feed()}`

type Answer = 'on' | 'off' | 'error' | 'never'
let answer: Answer
let asked: number
let delay: number
const notices: ServedNotification[] = [
  serveNotice('verify-email'),
  {
    ...serveNotice('quota-approaching-pro', {
      values: {
        'usage.used': 240,
        'usage.limit': 300,
        'usage.percent': 80,
        'promo.line': '',
      },
    }),
    volatile: true,
  },
  serveNotice('join-community-modal'),
]
const NEW = /Verify your email to keep/
const COUNT = /Approaching limit/
const NEW_POP_UP = 'Join Our Discord Community!'
const OLD = 'Old banners'
const OLD_POP_UP = 'Close the old pop-up'

let queryClient: QueryClient
const load = () => {
  cleanup()
  queryClient = makeTestQueryClient()
  comeBack()
}
/** To another part of the app, until the answer left the memory. */
const leaveForLong = async () => {
  cleanup()
  await waitFor(() =>
    expect(
      queryClient.getQueryData(queryKeys.notificationFeed(mockUser.id)),
    ).toBeUndefined(),
  )
}
const comeBack = () => {
  renderWithProviders(
    <NotificationProvider>
      <NotificationTileStack />
      <NotificationModalHost />
    </NotificationProvider>,
    { queryClient },
  )
}
const ask = () =>
  act(() => queryClient.refetchQueries({ queryKey: queryKeys.notificationFeed(mockUser.id) }))
const pause = (ms: number) =>
  act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)))
const hadEngine = () => window.localStorage.setItem(ENGINE_MARKER_KEY, '1')

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  answer = 'on'
  asked = 0
  delay = 0
  server.use(
    http.get(feedUrl, async () => {
      asked += 1
      await new Promise((resolve) => setTimeout(resolve, delay))
      if (answer === 'never') await new Promise(() => undefined)
      if (answer === 'error') return new HttpResponse(null, { status: 500 })
      return HttpResponse.json({
        engineEnabled: answer === 'on',
        settings: answer === 'on' ? { maxTilesAtOnce: 7, maxModalsPerLoad: 1 } : null,
        notifications: answer === 'on' ? notices : [],
      })
    }),
  )
})
afterEach(cleanup)

describe('the first answer decides', () => {
  it('keeps a page with the old banners, also when the system is turned on', async () => {
    answer = 'off'
    load()
    await screen.findByText(OLD_POP_UP)
    answer = 'on'
    await ask()
    expect(asked).toBe(1)
    expect(screen.getByText(OLD)).toBeInTheDocument()
    expect(screen.queryByText(NEW)).toBeNull()
    load()
    await screen.findByText(NEW)
  })

  it('moves an open page back when the system is turned off', async () => {
    hadEngine()
    load()
    await screen.findByText(NEW)
    answer = 'off'
    await ask()
    await screen.findByText(OLD)
    expect(screen.queryByText(NEW)).toBeNull()
    expect(window.localStorage.getItem(feedCopyKey(mockUser.id))).toBeNull()
  })

  it('does not take a failed request as an answer', async () => {
    answer = 'error'
    load()
    await waitFor(() =>
      expect(
        queryClient.getQueryState(queryKeys.notificationFeed(mockUser.id))?.status,
      ).toBe('error'),
    )
    expect(asked).toBe(1)
    expect(screen.getByText(OLD)).toBeInTheDocument()
    answer = 'on'
    await ask()
    await screen.findByText(NEW)
    expect(screen.queryByText(OLD)).toBeNull()
  })
})

describe('a slow feed', () => {
  beforeEach(() => void (answer = 'never'))

  it('shows the old banners after a second and a half in a browser that had the new ones', async () => {
    hadEngine()
    load()
    await pause(1200)
    expect(screen.queryByText(OLD)).toBeNull()
    await pause(600)
    expect(screen.getByText(OLD)).toBeInTheDocument()
  })

  it('holds the old pop-ups for two seconds, and the old banners not at all', async () => {
    load()
    expect(screen.getByText(OLD)).toBeInTheDocument()
    await pause(1700)
    expect(screen.queryByText(OLD_POP_UP)).toBeNull()
    await pause(600)
    expect(screen.getByText(OLD_POP_UP)).toBeInTheDocument()
  })
})

describe('pop-ups', () => {
  it('opens no old one when the answer is the new system', async () => {
    load()
    await screen.findByText(NEW_POP_UP, {}, { timeout: 2000 })
    await pause(1400)
    expect(screen.queryByText(OLD_POP_UP)).toBeNull()
  })

  it('keeps an open old one until the reader closes it, then opens no new one', async () => {
    answer = 'error'
    load()
    const old = await screen.findByText(OLD_POP_UP, {}, { timeout: 3000 })
    answer = 'on'
    await ask()
    await screen.findByText(NEW)
    expect(screen.getByText(OLD_POP_UP)).toBe(old)
    await userEvent.click(old)
    expect(screen.queryByText(OLD_POP_UP)).toBeNull()
    await pause(1200)
    expect(screen.queryByText(NEW_POP_UP)).toBeNull()
  })

  it('opens no old one after a new one, when the system is turned off', async () => {
    load()
    await screen.findByText(NEW_POP_UP, {}, { timeout: 2000 })
    answer = 'off'
    await ask()
    await waitFor(() => expect(screen.queryByText(NEW_POP_UP)).toBeNull())
    await pause(50)
    expect(screen.queryByText(OLD_POP_UP)).toBeNull()
  })
})

describe('a failed request with a stored answer', () => {
  const visit = async () => {
    load()
    await screen.findByText(COUNT)
    await waitFor(() =>
      expect(window.localStorage.getItem(feedCopyKey(mockUser.id))).not.toBeNull(),
    )
  }

  // For example after the system was turned off, or when the feed is slow.
  it.each([
    ['at once', 0],
    ['after a long wait', 1800],
  ])('shows the old banners on a new page load: %s', async (_when, wait) => {
    await visit()
    answer = 'error'
    delay = wait
    load()
    await waitFor(() => expect(asked).toBe(2))
    await screen.findByText(OLD, {}, { timeout: 2000 })
    await pause(wait + 100)
    expect(screen.getByText(OLD)).toBeInTheDocument()
    expect(screen.queryByText(NEW)).toBeNull()
  })

  it('shows the stored bars on a page that had the new system, without counts and pop-ups', async () => {
    await visit()
    await screen.findByText(NEW_POP_UP, {}, { timeout: 2000 })
    await leaveForLong()
    answer = 'error'
    comeBack()
    await screen.findByText(NEW)
    expect(screen.queryByText(COUNT)).toBeNull()
    expect(screen.queryByText(OLD)).toBeNull()
    await pause(1200)
    expect(screen.queryByText(NEW_POP_UP)).toBeNull()
    expect(screen.queryByText(OLD_POP_UP)).toBeNull()

    answer = 'off'
    await ask()
    await screen.findByText(OLD)
  })
})

describe('a page that had the new system, after a long time outside the dashboard', () => {
  beforeEach(async () => {
    load()
    await screen.findByText(NEW_POP_UP, {}, { timeout: 2000 })
    await leaveForLong()
    window.localStorage.removeItem(feedCopyKey(mockUser.id))
  })

  it('shows the old banners when the request fails and nothing is stored', async () => {
    answer = 'error'
    comeBack()
    await screen.findByText(OLD)
    // It opened a new pop-up before, so no old one follows.
    await pause(2200)
    expect(screen.queryByText(OLD_POP_UP)).toBeNull()

    answer = 'on'
    await ask()
    await screen.findByText(NEW)
    expect(screen.queryByText(OLD)).toBeNull()
  })

  it('shows the old banners when the request hangs', async () => {
    answer = 'never'
    comeBack()
    expect(screen.queryByText(OLD)).toBeNull()
    await screen.findByText(OLD, {}, { timeout: 2000 })
  })
})
