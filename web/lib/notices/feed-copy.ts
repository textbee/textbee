import type { NotificationFeed } from '@/lib/api/types'

// The last answer of the feed, kept in this browser per account. The dashboard
// shows its bars when a request fails.

const PREFIX = 'textbee.notifications.lastFeed.'
const SIGNED_OUT_KEY = 'textbee.notifications.signedOutAt'

export const FEED_COPY_MAX_AGE_MS = 24 * 60 * 60 * 1000

export const feedCopyKey = (userId: string): string => `${PREFIX}${userId}`

/** Only a feed with the engine on is kept. Anything else removes the copy. */
export function saveFeedCopy(
  userId: string,
  feed: NotificationFeed,
  now = Date.now(),
): void {
  try {
    if (!feed.engineEnabled) {
      window.localStorage.removeItem(feedCopyKey(userId))
      return
    }
    const copy: NotificationFeed = { ...feed, copiedAt: feed.copiedAt ?? now }
    window.localStorage.setItem(feedCopyKey(userId), JSON.stringify(copy))
  } catch {
    // Storage is blocked or full, so there is no copy to fall back on.
  }
}

/**
 * Bars only: a pop-up has limits that only the server knows. A bar with a value
 * that gets old fast is left out.
 */
export function readFeedCopy(
  userId: string | undefined,
  now = Date.now(),
): NotificationFeed | null {
  if (!userId) return null
  try {
    const raw = window.localStorage.getItem(feedCopyKey(userId))
    const copy = raw ? (JSON.parse(raw) as NotificationFeed) : null
    if (!copy?.engineEnabled || !Array.isArray(copy.notifications)) return null
    const age = now - (copy.copiedAt ?? 0)
    if (!(age >= 0 && age <= FEED_COPY_MAX_AGE_MS)) return null
    return {
      ...copy,
      notifications: copy.notifications.filter(
        (notice) => notice?.placement === 'tile' && !notice.volatile,
      ),
    }
  } catch {
    return null
  }
}

/**
 * For a sign-out: the next person on this browser must not find a copy. The
 * time is kept for the other tabs, see signedOutSince.
 */
export function forgetFeedCopies(now = Date.now()): void {
  try {
    for (const key of Object.keys(window.localStorage)) {
      if (key.startsWith(PREFIX)) window.localStorage.removeItem(key)
    }
    window.localStorage.setItem(SIGNED_OUT_KEY, String(now))
  } catch {
    // Nothing was stored.
  }
}

/**
 * Whether someone signed out in this browser since then. A tab that was open at
 * that moment can still get an answer, and must not store it.
 */
export function signedOutSince(time: number): boolean {
  try {
    return Number(window.localStorage.getItem(SIGNED_OUT_KEY) ?? -1) >= time
  } catch {
    return false
  }
}
