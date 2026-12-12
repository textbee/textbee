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
import { useQueryClient } from '@tanstack/react-query'
import {
  queryKeys,
  useDismissNotification,
  useMigrateNotificationDismissals,
  useNotificationFeed,
  useTrackNotificationEvents,
  type NotificationEvent,
  type ServedNotification,
} from '@/lib/api'
import {
  alreadyMigrated,
  markMigrated,
  pendingDismissals,
} from './dismissal-migration'
import { engineWasOn, rememberEngine } from './engine-marker'

// After the carry-over posts succeed, only the feed refetch is retried.
const MIGRATION_REFETCH_ATTEMPTS = 3
const MIGRATION_REFETCH_DELAY_MS = 1000

// Which implementation should render. The dashboard has two: the engine, and the
// built-in messages that predate it. Exactly one is mounted.
export type NotificationMode = 'loading' | 'engine' | 'legacy'

const noSubscription = () => () => undefined

interface NotificationContextValue {
  mode: NotificationMode
  tiles: ServedNotification[]
  modals: ServedNotification[]
  isDismissing: (id: string) => boolean
  recordImpression: (notification: ServedNotification) => void
  recordClick: (notification: ServedNotification) => void
  dismiss: (notification: ServedNotification, snoozeHours?: number) => void
}

const NotificationContext = createContext<NotificationContextValue>({
  mode: 'loading',
  tiles: [],
  modals: [],
  isDismissing: () => false,
  recordImpression: () => undefined,
  recordClick: () => undefined,
  dismiss: () => undefined,
})

export function useNotifications(): NotificationContextValue {
  return useContext(NotificationContext)
}

export function NotificationProvider({
  children,
}: {
  children: React.ReactNode
}) {
  const { data: session } = useSession()
  const userId = session?.user?.id
  const queryClient = useQueryClient()
  const { data, isLoading, isError } = useNotificationFeed()
  const trackEvents = useTrackNotificationEvents()
  const dismissMutation = useDismissNotification()
  const migrateDismissals = useMigrateNotificationDismissals()

  // One impression per notification per page session. Without this, every
  // refetch and every remount would count as another view.
  const reportedImpressions = useRef(new Set<string>())
  const impressionsInFlight = useRef(new Set<string>())
  const [dismissingIds, setDismissingIds] = useState<string[]>([])

  // False on the server and for the first paint, so hydration matches.
  const waitsForFeed = useSyncExternalStore(
    noSubscription,
    engineWasOn,
    () => false,
  )
  const engineEnabled = data?.engineEnabled
  const feedFailed = isError && !data
  useEffect(() => {
    if (engineEnabled !== undefined) rememberEngine(engineEnabled)
    // After a failure the next attempt must not empty the slot again
    else if (feedFailed) rememberEngine(false)
  }, [engineEnabled, feedFailed])

  const mode: NotificationMode = useMemo(() => {
    // An error with no data falls back to the built-in messages rather than to
    // an empty slot. A failed refetch keeps the feed it already has.
    if (feedFailed) return 'legacy'
    // No answer yet: the built-in messages show at once, unless this browser
    // had the engine last time.
    if (isLoading || !data) return waitsForFeed ? 'loading' : 'legacy'
    return data.engineEnabled ? 'engine' : 'legacy'
  }, [data, feedFailed, isLoading, waitsForFeed])

  // Set once this page load's carry-over has landed and the feed refetched.
  const [migratedNow, setMigratedNow] = useState(false)

  // Until this user's carry-over has landed, hold back anything this browser
  // already dismissed or snoozed, so it does not flash before the server knows.
  const heldBack = useMemo(() => {
    if (mode !== 'engine' || migratedNow) return new Set<string>()
    if (userId && alreadyMigrated(userId)) return new Set<string>()
    const pending = pendingDismissals(data?.dismissalMigrations ?? [])
    return new Set(pending.map((p) => p.id))
  }, [data, migratedNow, mode, userId])

  const notifications = useMemo(
    () =>
      mode === 'engine'
        ? (data?.notifications ?? []).filter(
            // A tile stays out while its own dismissal is in flight, even if a
            // refetch returns it.
            (n) => !heldBack.has(n.id) && !dismissingIds.includes(n.id),
          )
        : [],
    [data, dismissingIds, heldBack, mode],
  )

  const tiles = useMemo(
    () => notifications.filter((n) => n.placement === 'tile'),
    [notifications],
  )
  const modals = useMemo(
    () => notifications.filter((n) => n.placement === 'modal'),
    [notifications],
  )

  const send = useCallback(
    (
      events: NotificationEvent[],
      onDelivered?: () => void,
      onFailed?: () => void,
    ) => {
      if (!events.length) return
      // mutateAsync, because mutate() fires callbacks only for the latest call.
      // Measurement must never break the page, so a failed post is dropped.
      void trackEvents
        .mutateAsync(events)
        .then(() => onDelivered?.())
        .catch(() => onFailed?.())
    },
    [trackEvents],
  )

  const recordImpression = useCallback(
    (notification: ServedNotification) => {
      const { id } = notification
      if (reportedImpressions.current.has(id)) return
      if (impressionsInFlight.current.has(id)) return
      impressionsInFlight.current.add(id)
      send(
        [
          {
            notificationId: id,
            type: 'impression',
            variantId: notification.variantId,
          },
        ],
        // Marked reported only on success, so a failed post is retried.
        () => {
          impressionsInFlight.current.delete(id)
          reportedImpressions.current.add(id)
        },
        () => impressionsInFlight.current.delete(id),
      )
    },
    [send],
  )

  const recordClick = useCallback(
    (notification: ServedNotification) => {
      send([
        {
          notificationId: notification.id,
          type: 'click',
          variantId: notification.variantId,
        },
      ])
    },
    [send],
  )

  const dismiss = useCallback(
    (notification: ServedNotification, snoozeHours?: number) => {
      const { id } = notification
      setDismissingIds((ids) => (ids.includes(id) ? ids : [...ids, id]))
      // mutateAsync, so overlapping dismissals each keep their own completion.
      void dismissMutation
        .mutateAsync({ id, snoozeHours })
        // The hook's onError restores the tile and raises the toast.
        .catch(() => undefined)
        .finally(() =>
          setDismissingIds((ids) => ids.filter((each) => each !== id)),
        )
    },
    [dismissMutation],
  )

  const isDismissing = useCallback(
    (id: string) => dismissingIds.includes(id),
    [dismissingIds],
  )

  // Carry this browser's legacy dismissals over to the account, once per user.
  // The server lists which storage key each record replaces.
  const migrationAttempted = useRef(false)
  useEffect(() => {
    if (mode !== 'engine' || !userId || migrationAttempted.current) return
    const migrations = data?.dismissalMigrations ?? []
    // An empty list sets no marker, so a later list is still carried over.
    if (!migrations.length) return
    migrationAttempted.current = true
    if (alreadyMigrated(userId)) return

    const pending = pendingDismissals(migrations)
    if (!pending.length) {
      markMigrated(userId)
      setMigratedNow(true)
      return
    }

    // Marked, and the hold released, only after every post succeeded and a
    // feed refetch succeeded, so server state takes over without a flash. A
    // failed post is retried on the next load. A failed refetch is retried
    // here without posting again.
    const finish = async () => {
      for (let attempt = 1; attempt <= MIGRATION_REFETCH_ATTEMPTS; attempt++) {
        try {
          await queryClient.refetchQueries(
            { queryKey: queryKeys.notificationFeed, exact: true },
            { throwOnError: true },
          )
          markMigrated(userId)
          setMigratedNow(true)
          return
        } catch {
          if (attempt === MIGRATION_REFETCH_ATTEMPTS) return
          await new Promise((resolve) =>
            setTimeout(resolve, attempt * MIGRATION_REFETCH_DELAY_MS),
          )
        }
      }
    }
    void migrateDismissals
      .mutateAsync(pending)
      .then(finish)
      .catch(() => undefined)
  }, [data, migrateDismissals, mode, queryClient, userId])

  const value = useMemo(
    () => ({
      mode,
      tiles,
      modals,
      isDismissing,
      recordImpression,
      recordClick,
      dismiss,
    }),
    [mode, tiles, modals, isDismissing, recordImpression, recordClick, dismiss],
  )

  return (
    <NotificationContext.Provider value={value}>
      {children}
    </NotificationContext.Provider>
  )
}
