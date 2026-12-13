'use client'

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { useSession } from 'next-auth/react'
import { usePathname } from 'next/navigation'
import { useQueryClient } from '@tanstack/react-query'
import {
  queryKeys,
  useCurrentUser,
  useDismissNotification,
  useMigrateNotificationDismissal,
  useNotificationFeed,
  useSmsPermissionStatus,
  useTrackNotificationEvents,
  type NotificationEventType,
  type ServedNotification,
} from '@/lib/api'
import type { NoticeAction } from '@/lib/notices/actions'
import { saveFeedCopy, signedOutSince } from '@/lib/notices/feed-copy'
import {
  limitTiles,
  noticesForPage,
  showableNotices,
} from '@/lib/notices/select'
import { markCarried, pendingDismissals } from './dismissal-migration'
import { engineWasOn, rememberEngine } from './engine-marker'
import { pageLoadOf } from './page-load'
import { useFeedRefresh } from './use-feed-refresh'
import { useWaiting } from './use-waiting'

// After a carry-over post succeeds, only the feed refetch is retried.
const MIGRATION_REFETCH_ATTEMPTS = 3
const MIGRATION_REFETCH_DELAY_MS = 1000

// How long a page waits for its first feed answer.
const BANNERS_WAIT_MS = 1500
const OLD_POPUPS_WAIT_MS = 2000

// A view whose post failed is sent again after these, then given up until the
// next page.
const VIEW_RETRIES_MS = [3000, 15_000]

// After an answer with notices the server could not judge.
const ASK_AGAIN_MS = 3000
const MAX_ASK_AGAIN = 2

// The most the server reads.
const MAX_SHOWING = 50

// Which implementation should render. The dashboard has two: the engine, and the
// built-in messages that predate it. Exactly one is mounted.
export type NotificationMode = 'loading' | 'engine' | 'legacy'

const noSubscription = () => () => undefined

interface NotificationContextValue {
  /** The signed-in account. Empty while it is not known. */
  userId: string
  mode: NotificationMode
  /** The old pop-ups can open: the account has the old version, or the wait is over. */
  oldPopups: boolean
  tiles: ServedNotification[]
  /** The pop-up that may open now. */
  modal?: ServedNotification
  /** Ids in the last answer. An open pop-up closes when its id leaves. */
  servedIds: string[]
  /** For the payment portal. */
  email?: string | null
  reportOpenModal: (id: string | null) => void
  recordImpression: (notification: ServedNotification) => void
  recordClick: (notification: ServedNotification) => void
  /** A button of a notice was used. */
  press: (notification: ServedNotification, action: NoticeAction) => void
  /** The close control of a notice was used. */
  dismiss: (notification: ServedNotification) => void
}

const NotificationContext = createContext<NotificationContextValue>({
  userId: '',
  mode: 'loading',
  oldPopups: false,
  tiles: [],
  servedIds: [],
  reportOpenModal: () => undefined,
  recordImpression: () => undefined,
  recordClick: () => undefined,
  press: () => undefined,
  dismiss: () => undefined,
})

export function useNotifications(): NotificationContextValue {
  return useContext(NotificationContext)
}

function useElapsed(ms: number): boolean {
  const [elapsed, setElapsed] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setElapsed(true), ms)
    return () => clearTimeout(timer)
  }, [ms])
  return elapsed
}

/**
 * Another sign-in in this browser also changes the account of this tab. The
 * dashboard then starts again, so nothing of one account reaches the other. A
 * session that cannot be read for a moment changes nothing.
 */
export function NotificationProvider({
  children,
}: {
  children: React.ReactNode
}) {
  const { data: session } = useSession()
  const signedIn = session?.user?.id ?? ''
  const [userId, setUserId] = useState(signedIn)
  if (signedIn && signedIn !== userId) setUserId(signedIn)
  return (
    <AccountNotifications
      key={userId}
      userId={userId}
      sessionEmail={session?.user?.email}
    >
      {children}
    </AccountNotifications>
  )
}

function AccountNotifications({
  userId,
  sessionEmail,
  children,
}: {
  userId: string
  sessionEmail?: string | null
  children: React.ReactNode
}) {
  const pathname = usePathname()
  const queryClient = useQueryClient()
  const pageLoad = pageLoadOf(queryClient, userId)

  const tileIds = useRef<string[]>([])
  const modalId = useRef<string | null>(null)
  const request = useCallback(
    () => ({
      load: pageLoad.id,
      showing: [
        ...(modalId.current ? [modalId.current] : []),
        ...tileIds.current,
      ].slice(0, MAX_SHOWING),
    }),
    [pageLoad],
  )
  const reportOpenModal = useCallback((id: string | null) => {
    modalId.current = id
  }, [])

  // ---------- old or new ----------

  const [version, setVersion] = useState(pageLoad.version)
  // A tab with the old version keeps it until the next page load.
  const asks = Boolean(userId) && version !== 'legacy'
  // A failed request is not an answer. The stored copy only stands in on a page
  // that already had the engine, so it never replaces the built-in messages.
  const mayUseCopy = useCallback(
    () => pageLoad.version === 'engine',
    [pageLoad],
  )
  const {
    data: feed,
    isError,
    errorUpdateCount,
    refetch,
  } = useNotificationFeed(userId, {
    request,
    mayUseCopy,
    enabled: asks,
  })
  useFeedRefresh(userId, asks)

  // A first answer that misses notices decides nothing: a sales notice could be
  // gone while the built-in one is gone too. The page asks twice more, then
  // waits for the next answer that is complete.
  const unsure = feed?.unsure
  const data = unsure ? undefined : feed
  const askedAgain = useRef(0)
  useEffect(() => {
    if (!unsure || askedAgain.current >= MAX_ASK_AGAIN) return
    const timer = setTimeout(() => {
      askedAgain.current += 1
      void refetch()
    }, ASK_AGAIN_MS)
    return () => clearTimeout(timer)
  }, [errorUpdateCount, refetch, unsure])

  // Asking again must not empty the slot.
  const [failed, setFailed] = useState(false)
  if ((isError || unsure) && !failed) setFailed(true)

  // The stored copy of an older answer is not an answer.
  const answer =
    data && data.copiedAt === undefined ? data.engineEnabled : undefined
  const decided =
    answer === false ? 'legacy' : answer ? (version ?? 'engine') : version
  if (decided !== version) setVersion(decided)
  useEffect(() => {
    pageLoad.version = decided
  }, [decided, pageLoad])

  // A failed or slow feed leaves the mark as it is.
  useEffect(() => {
    if (answer !== undefined) rememberEngine(answer)
  }, [answer])
  useEffect(() => {
    if (data && !signedOutSince(pageLoad.openedAt)) saveFeedCopy(userId, data)
  }, [data, pageLoad, userId])

  // False on the server and for the first paint, so hydration matches.
  const waitsForFeed = useSyncExternalStore(
    noSubscription,
    engineWasOn,
    () => false,
  )
  const bannersWaited = useElapsed(BANNERS_WAIT_MS)
  const popupsWaited = useElapsed(OLD_POPUPS_WAIT_MS)

  let mode: NotificationMode = 'legacy'
  if (decided === 'legacy') mode = 'legacy'
  else if (data) mode = 'engine'
  // Nothing to show yet: the built-in messages show at once, unless this page or
  // this browser had the engine before. Also after a long time outside the
  // dashboard, when the last answer left the memory.
  else if ((decided || waitsForFeed) && !bannersWaited && !failed) {
    mode = 'loading'
  }
  const engineOn = mode === 'engine'

  const oldPopups =
    decided === 'legacy' || (mode === 'legacy' && popupsWaited)

  // The SMS permission alert keeps this running in the old version.
  useSmsPermissionStatus({ enabled: engineOn })
  const { data: user } = useCurrentUser({ enabled: engineOn })
  // The cached user can be the one of an account that was here before.
  const isOwn = (user?._id ?? user?.id) === userId
  const email = (isOwn && user?.email) || sessionEmail

  // ---------- what shows ----------

  const trackEvents = useTrackNotificationEvents()
  const dismissMutation = useDismissNotification(userId)
  const [dismissingIds, setDismissingIds] = useState<string[]>([])
  const served = useMemo(
    () => (engineOn ? showableNotices(data?.notifications) : []),
    [data, engineOn],
  )
  const servedIds = useMemo(() => served.map((n) => n.id), [served])

  // Until a carry-over has landed, hold back what this browser already
  // dismissed or snoozed, so it does not flash before the server knows.
  const [released, setReleased] = useState<string[]>([])
  const pending = useMemo(
    () =>
      engineOn
        ? pendingDismissals(userId, data?.dismissalMigrations ?? []).filter(
            ({ id }) => !released.includes(id),
          )
        : [],
    [data, engineOn, released, userId],
  )

  const notices = useMemo(
    () =>
      noticesForPage(
        served.filter(
          (n) =>
            !pending.some((p) => p.id === n.id) &&
            // Stays out while its own dismissal is in flight, even if a refetch
            // returns it.
            !dismissingIds.includes(n.id),
        ),
        pathname,
      ),
    [dismissingIds, pathname, pending, served],
  )

  const [onScreen, setOnScreen] = useState<{
    pathname: string | null
    ids: string[]
  }>({ pathname: null, ids: [] })
  const limited = useMemo(
    () =>
      limitTiles(
        notices.filter((n) => n.placement === 'tile'),
        data?.settings?.maxTilesAtOnce,
        onScreen.pathname === pathname ? onScreen.ids : [],
      ),
    [data, notices, onScreen, pathname],
  )
  // One that waits has its place already, so it pushes nothing away later.
  const isWaiting = useWaiting(limited)
  const tiles = useMemo(
    () => limited.filter((n) => !isWaiting(n)),
    [isWaiting, limited],
  )
  useEffect(() => {
    const ids = tiles.map((n) => n.id)
    tileIds.current = ids
    setOnScreen((before) =>
      before.pathname === pathname && before.ids.join() === ids.join()
        ? before
        : { pathname, ids },
    )
  }, [pathname, tiles])

  const modal =
    data?.settings?.maxModalsPerLoad === 0
      ? undefined
      : notices.find((n) => n.placement === 'modal')

  // ---------- what the reader did ----------

  // Null after the account changed or the reader left: a view is then not sent
  // again, because the request would carry the sign-in of someone else.
  const viewTimers = useRef<Map<string, ReturnType<typeof setTimeout>> | null>(null)
  useEffect(() => {
    const timers = new Map<string, ReturnType<typeof setTimeout>>()
    viewTimers.current = timers
    return () => {
      viewTimers.current = null
      timers.forEach((timer, id) => {
        clearTimeout(timer)
        pageLoad.sending.delete(id)
      })
    }
  }, [pageLoad])
  const { mutateAsync: postEvents } = trackEvents
  // Measurement must never break the page, so a failed post is dropped.
  const track = useCallback(
    (
      { id, variantId }: ServedNotification,
      type: NotificationEventType,
    ): Promise<boolean> =>
      postEvents([{ notificationId: id, type, variantId }]).then(
        () => true,
        () => false,
      ),
    [postEvents],
  )

  // One view per notification per page load.
  const recordImpression = useCallback(
    (notification: ServedNotification) => {
      const { id } = notification
      if (pageLoad.viewed.has(id) || pageLoad.sending.has(id)) return
      pageLoad.sending.add(id)
      const send = async (tries: number) => {
        const sent = await track(notification, 'impression')
        if (sent) pageLoad.viewed.add(id)
        const timers = viewTimers.current
        if (sent || !timers || tries >= VIEW_RETRIES_MS.length) {
          pageLoad.sending.delete(id)
          return
        }
        const timer = setTimeout(() => {
          timers.delete(id)
          void send(tries + 1)
        }, VIEW_RETRIES_MS[tries])
        timers.set(id, timer)
      }
      void send(0)
    },
    [pageLoad, track],
  )

  const recordClick = useCallback(
    (notification: ServedNotification) => {
      void track(notification, 'click')
    },
    [track],
  )

  const { mutateAsync: postDismissal } = dismissMutation
  const close = useCallback(
    ({ id, variantId }: ServedNotification, actionIndex?: number) => {
      setDismissingIds((ids) => (ids.includes(id) ? ids : [...ids, id]))
      void postDismissal({ id, actionIndex, variantId })
        // The hook's onError restores the notice and raises the toast.
        .catch(() => undefined)
        .finally(() =>
          setDismissingIds((ids) => ids.filter((each) => each !== id)),
        )
    },
    [postDismissal],
  )

  const press = useCallback(
    (notification: ServedNotification, action: NoticeAction) => {
      // The server stores the click together with the dismissal.
      if (action.closes && notification.dismissible) {
        close(notification, action.index)
      } else {
        recordClick(notification)
      }
    },
    [close, recordClick],
  )
  const dismiss = useCallback(
    (notification: ServedNotification) => close(notification),
    [close],
  )

  // ---------- carry-over ----------

  const { mutateAsync: migrate } = useMigrateNotificationDismissal()
  const attempted = useRef(new Set<string>())
  const fromCopy = data?.copiedAt !== undefined
  useEffect(() => {
    if (fromCopy) return
    const due = pending.filter((p) => !attempted.current.has(p.id))
    if (!due.length) return
    for (const { id } of due) attempted.current.add(id)

    // Marked, and the hold released, only after the post and a feed refetch
    // succeeded, so server state takes over without a flash. A failed post is
    // retried on the next load.
    const carryOver = async () => {
      const results = await Promise.allSettled(
        due.map(({ id, snoozeHours }) => migrate({ id, snoozeHours })),
      )
      const saved = due.filter((_, i) => results[i].status === 'fulfilled')
      if (!saved.length) return
      for (let attempt = 1; attempt <= MIGRATION_REFETCH_ATTEMPTS; attempt++) {
        try {
          await queryClient.refetchQueries(
            { queryKey: queryKeys.notificationFeed(userId), exact: true },
            { throwOnError: true },
          )
          markCarried(userId, saved)
          setReleased((ids) => [...ids, ...saved.map(({ id }) => id)])
          return
        } catch {
          if (attempt === MIGRATION_REFETCH_ATTEMPTS) return
          await new Promise((resolve) =>
            setTimeout(resolve, attempt * MIGRATION_REFETCH_DELAY_MS),
          )
        }
      }
    }
    void carryOver()
  }, [fromCopy, migrate, pending, queryClient, userId])

  const value = useMemo(
    () => ({
      userId,
      mode,
      oldPopups,
      tiles,
      modal,
      servedIds,
      email,
      reportOpenModal,
      recordImpression,
      recordClick,
      press,
      dismiss,
    }),
    [
      userId,
      mode,
      oldPopups,
      tiles,
      modal,
      servedIds,
      email,
      reportOpenModal,
      recordImpression,
      recordClick,
      press,
      dismiss,
    ],
  )

  return (
    <NotificationContext.Provider value={value}>
      {children}
    </NotificationContext.Provider>
  )
}
