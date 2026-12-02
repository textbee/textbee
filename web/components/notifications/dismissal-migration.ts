import type { NotificationFeed } from '@/lib/api'

// Copies the dismissals the built-in messages kept in this browser up to the
// account, once per user per browser, so switching to the engine does not bring
// back something the reader already cleared.
//
// It copies and does NOT clear. The built-in components read these keys, so
// clearing them here would bring every dismissed message back on a rollback.
//
// The marker is per user. The old global marker is ignored on purpose: it was
// set by an earlier version that could skip dismissals.

const MARKER_PREFIX = 'textbee.notifications.migrated.'

/** Hide for a year: the most the server accepts. */
export const DISMISSED_SNOOZE_HOURS = 8760

const HOUR_MS = 60 * 60 * 1000

export type DismissalMigration = NonNullable<
  NotificationFeed['dismissalMigrations']
>[number]

export interface PendingDismissal {
  id: string
  snoozeHours: number
}

export const migrationMarkerKey = (userId: string): string =>
  `${MARKER_PREFIX}${userId}`

const read = (key: string): string | null => {
  // Private windows and blocked site data both throw rather than return null.
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

export function alreadyMigrated(userId: string): boolean {
  return read(migrationMarkerKey(userId)) === '1'
}

export function markMigrated(userId: string): void {
  try {
    window.localStorage.setItem(migrationMarkerKey(userId), '1')
  } catch {
    // The copy runs again next load. The server upserts, so that is harmless.
  }
}

/**
 * '1' or 'true' is a dismissal. A future millisecond timestamp is a snooze
 * (used by the app update prompt), carried over for the hours left. Anything
 * else is skipped.
 */
export function snoozeHoursFor(value: string | null, now: number): number | null {
  if (value === '1' || value === 'true') return DISMISSED_SNOOZE_HOURS
  if (value === null || !/^\d+$/.test(value)) return null
  const until = Number(value)
  if (!Number.isFinite(until) || until <= now) return null
  return Math.max(1, Math.ceil((until - now) / HOUR_MS))
}

export function pendingDismissals(
  migrations: DismissalMigration[],
  now = Date.now(),
): PendingDismissal[] {
  if (typeof window === 'undefined') return []

  const pending: PendingDismissal[] = []
  for (const { storageKey, notificationId } of migrations) {
    const snoozeHours = snoozeHoursFor(read(storageKey), now)
    if (snoozeHours === null) continue
    pending.push({ id: notificationId, snoozeHours })
  }
  return pending
}
