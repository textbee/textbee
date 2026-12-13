import type { NotificationFeed } from '@/lib/api'

// Copies the dismissals the built-in messages kept in this browser up to the
// account, so switching to the engine does not bring back something the reader
// already cleared.
//
// It copies and does NOT clear. The built-in components read these keys, so
// clearing them here would bring every dismissed message back on a rollback.
//
// Remembered per notice, with the values that were carried over. A key that is
// set or changed later is carried over then.

const CARRIED_PREFIX = 'textbee.notifications.carried.'

/** Hide for a year: the most the server accepts. */
export const DISMISSED_SNOOZE_HOURS = 8760

const HOUR_MS = 60 * 60 * 1000

export type DismissalMigration = NonNullable<
  NotificationFeed['dismissalMigrations']
>[number]

/** Per notification id, the stored value of each of its keys. */
type Carried = Record<string, Record<string, string>>

export interface PendingDismissal {
  id: string
  snoozeHours: number
  stored: Record<string, string>
}

export const carriedKey = (userId: string): string =>
  `${CARRIED_PREFIX}${userId}`

const read = (key: string): string | null => {
  // Private windows and blocked site data both throw rather than return null.
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

function readCarried(userId: string): Carried {
  try {
    const parsed = JSON.parse(read(carriedKey(userId)) ?? '{}')
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

export function markCarried(userId: string, pending: PendingDismissal[]): void {
  const carried = readCarried(userId)
  for (const { id, stored } of pending) {
    carried[id] = { ...carried[id], ...stored }
  }
  try {
    window.localStorage.setItem(carriedKey(userId), JSON.stringify(carried))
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

/** One entry per notice, for the longest time any of its keys asks for. */
export function pendingDismissals(
  userId: string | undefined,
  migrations: DismissalMigration[],
  now = Date.now(),
): PendingDismissal[] {
  if (typeof window === 'undefined' || !userId || !migrations.length) return []

  const carried = readCarried(userId)
  const pending = new Map<string, PendingDismissal>()
  for (const { storageKey, notificationId: id } of migrations) {
    const value = read(storageKey)
    const snoozeHours = snoozeHoursFor(value, now)
    if (value === null || snoozeHours === null) continue
    if (carried[id]?.[storageKey] === value) continue
    const known = pending.get(id)
    pending.set(id, {
      id,
      snoozeHours: Math.max(snoozeHours, known?.snoozeHours ?? 0),
      stored: { ...known?.stored, [storageKey]: value },
    })
  }
  return [...pending.values()]
}
