import type { ServedNotification } from '@/lib/api/types'
import { withDates } from './text'

// The server sends every notice that matches the account. One page shows a part
// of them. The same rules run on the server for the admin's preview.

const trimmed = (path: string): string => path.replace(/\/+$/, '') || '/'

/** "/dashboard/messaging/*" is that page and everything below it. */
export function isOnPage(
  pages: string[] | undefined,
  pathname: string | null,
): boolean {
  if (!Array.isArray(pages) || !pages.length) return true
  if (!pathname) return false
  const at = trimmed(pathname)
  return pages.some((page) => {
    if (typeof page !== 'string') return false
    if (!page.endsWith('/*')) return trimmed(page) === at
    const base = page.slice(0, -2)
    return at === base || at.startsWith(`${base}/`)
  })
}

/** The notices for a page, with only the first one of each group. */
export function noticesForPage(
  notices: ServedNotification[],
  pathname: string | null,
): ServedNotification[] {
  const groups = new Set<string>()
  return notices.filter(({ pages, group }) => {
    if (!isOnPage(pages, pathname) || (group && groups.has(group))) return false
    if (group) groups.add(group)
    return true
  })
}

/**
 * Applies the limit of bars. A bar that is on screen keeps its place, so one
 * that comes later never pushes it away.
 */
export function limitTiles(
  tiles: ServedNotification[],
  limit: number | undefined,
  onScreen: string[],
): ServedNotification[] {
  if (typeof limit !== 'number') return tiles
  const keepsPlace = (tile: ServedNotification) =>
    !tile.skipsLimit && onScreen.includes(tile.id)
  let places = limit - tiles.filter(keepsPlace).length
  return tiles.filter((tile) => {
    if (keepsPlace(tile)) return true
    places -= 1
    return tile.skipsLimit || places >= 0
  })
}

/**
 * The notices of a feed that can be shown, with their dates filled in. One that
 * is not complete is left out, so a bad record never breaks the page.
 */
export function showableNotices(notices: unknown): ServedNotification[] {
  if (!Array.isArray(notices)) return []
  return notices.flatMap((notice: ServedNotification) => {
    if (!notice?.id || typeof notice.title !== 'string') return []
    const title = withDates(notice.title, notice.values)
    const body = withDates(notice.body || '', notice.values)
    if (title === null || body === null) return []
    const actions = (
      Array.isArray(notice.actions) ? notice.actions : []
    ).map((action) =>
      typeof action?.label === 'string'
        ? { ...action, label: withDates(action.label, notice.values) ?? '' }
        : action,
    )
    return [{ ...notice, title, body: body || undefined, actions }]
  })
}
