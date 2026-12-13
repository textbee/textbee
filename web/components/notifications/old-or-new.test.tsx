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
  server.use(
    http.get(feedUrl, async () => {
      asked += 1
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
    await waitFor(() => expect(asked).toBe(1))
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

describe('a failed first request after an earlier visit', () => {
  const visitThenFail = async () => {
    load()
    await screen.findByText(COUNT)
    await waitFor(() =>
      expect(window.localStorage.getItem(feedCopyKey(mockUser.id))).not.toBeNull(),
    )
    answer = 'error'
    load()
  }

  it('shows the stored bars, without counts and pop-ups', async () => {
    await visitThenFail()
    await screen.findByText(NEW)
    expect(screen.queryByText(COUNT)).toBeNull()
    await pause(1200)
    expect(screen.queryByText(NEW_POP_UP)).toBeNull()
    expect(screen.queryByText(OLD_POP_UP)).toBeNull()
    expect(screen.queryByText(OLD)).toBeNull()
  })

  it('follows the next real answer', async () => {
    await visitThenFail()
    await screen.findByText(NEW)
    answer = 'off'
    await ask()
    await screen.findByText(OLD)
  })

  it('shows the old banners when the copy is too old', async () => {
    load()
    await screen.findByText(NEW)
    const key = feedCopyKey(mockUser.id)
    const copy = JSON.parse(window.localStorage.getItem(key)!)
    window.localStorage.setItem(
      key,
      JSON.stringify({ ...copy, copiedAt: Date.now() - 25 * 60 * 60 * 1000 }),
    )
    answer = 'error'
    load()
    await screen.findByText(OLD)
    expect(screen.queryByText(NEW)).toBeNull()
  })
})
