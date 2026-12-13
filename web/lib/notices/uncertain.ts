import type { NotificationFeed, ServedNotification } from '@/lib/api/types'

// The server names the notices it could not judge, because one of its lookups
// failed. That is no reason to take one off the screen.

/** Answers in a row that can leave a page undecided. The next one decides. */
export const MAX_UNSURE_ANSWERS = 2

/**
 * Keeps the uncertain notices of the answer before, with their text and their
 * place. One the reader closed is no longer in that answer. With no decided
 * answer before, the result is marked as unsure while one is still missing.
 */
export function withUncertain(
  feed: NotificationFeed,
  before: NotificationFeed | undefined,
): NotificationFeed {
  const uncertain = Array.isArray(feed.uncertain) ? feed.uncertain : []
  if (!feed.engineEnabled || !uncertain.length) return feed

  const notifications: ServedNotification[] = [...(feed.notifications ?? [])]
  const placeOf = (id: string) => notifications.findIndex((n) => n.id === id)
  const old = before?.notifications ?? []
  old.forEach((notice, index) => {
    if (!uncertain.includes(notice.id) || placeOf(notice.id) !== -1) return
    // After the nearest one that stood before it and is still there.
    let place = 0
    for (let i = index - 1; i >= 0 && !place; i -= 1) {
      place = placeOf(old[i].id) + 1
    }
    notifications.splice(place, 0, notice)
  })

  const missing = uncertain.some((id) => placeOf(id) === -1)
  const undecided = !before || before.unsure !== undefined
  const unsure = missing && undecided ? (before?.unsure ?? 0) + 1 : undefined
  return {
    ...feed,
    notifications,
    ...(unsure && unsure <= MAX_UNSURE_ANSWERS && { unsure }),
  }
}
