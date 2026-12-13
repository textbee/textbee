import type {
  FilteredNotification,
  ServedNotification,
} from './notification-ranker'

// What one dashboard page shows of a feed. Pure, and mirrored outside this
// repository: the feed holds every match, because only the dashboard knows the
// page. The cases are in notice-cases.json.

export interface PageLimits {
  maxTilesAtOnce: number
  maxModalsPerLoad: number
}

export const MAX_TILES = 20

/** The limits a feed may carry: 1 to 20 bars, and never two pop-ups. */
export function feedLimits(settings: Partial<PageLimits>): PageLimits {
  return {
    maxTilesAtOnce: Math.min(
      Math.max(Math.trunc(settings.maxTilesAtOnce) || 1, 1),
      MAX_TILES,
    ),
    maxModalsPerLoad: (settings.maxModalsPerLoad ?? 1) >= 1 ? 1 : 0,
  }
}

const trimmed = (path: string): string => {
  let end = path.length
  while (end > 1 && path[end - 1] === '/') end -= 1
  return path.slice(0, end)
}

/** "/dashboard/messaging/*" is that page and everything below it. */
export function isOnPage(pages: string[] | undefined, path: string): boolean {
  if (!pages?.length) return true
  const at = trimmed(path)
  return pages.some((page) => {
    if (!page.endsWith('/*')) return trimmed(page) === at
    const base = page.slice(0, -2)
    return at === base || at.startsWith(`${base}/`)
  })
}

/**
 * The part of a feed that one page shows, in order. Without a path every page
 * counts.
 */
export function limitForPage(
  served: ServedNotification[],
  limits: PageLimits,
  path?: string,
): { shown: ServedNotification[]; hidden: FilteredNotification[] } {
  const shown: ServedNotification[] = []
  const hidden: FilteredNotification[] = []
  const count = { tile: 0, modal: 0 }
  const max = {
    tile: limits.maxTilesAtOnce,
    modal: Math.min(limits.maxModalsPerLoad, 1),
  }

  for (const item of served) {
    const { id, key, placement, group } = item
    if (path !== undefined && !isOnPage(item.pages, path)) {
      hidden.push({ id, key, reason: 'other_page', detail: `Not on ${path}.` })
    } else if (group && shown.some((other) => other.group === group)) {
      hidden.push({
        id,
        key,
        reason: 'group_collapsed',
        detail: `Another notification in "${group}" ranked higher.`,
      })
    } else if (!item.skipsLimit && count[placement] >= max[placement]) {
      hidden.push({
        id,
        key,
        reason: 'capped',
        detail: `Over the limit of ${max[placement]} ${placement}s.`,
      })
    } else {
      count[placement] += 1
      shown.push(item)
    }
  }
  return { shown, hidden }
}
