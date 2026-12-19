import type { QueryClient } from '@tanstack/react-query'

// What holds for one account during one page load, also when the reader leaves
// the dashboard and comes back. There is one query client per page load.
export interface PageLoad {
  id: string
  openedAt: number
  /** Decided by the first feed answer. 'engine' can still become 'legacy'. */
  version?: 'engine' | 'legacy'
  /** The kind of pop-up that opened. At most one new pop-up opens, and none after an old one. */
  popup?: 'old' | 'new'
  viewed: Set<string>
  /** Views that are being sent, or wait to be sent again. */
  sending: Set<string>
}

const pageLoads = new WeakMap<QueryClient, Map<string, PageLoad>>()

export function pageLoadOf(queryClient: QueryClient, userId: string): PageLoad {
  const accounts = pageLoads.get(queryClient) ?? new Map<string, PageLoad>()
  pageLoads.set(queryClient, accounts)
  const known = accounts.get(userId)
  if (known) return known
  const created: PageLoad = {
    id: Math.random().toString(36).slice(2),
    openedAt: Date.now(),
    viewed: new Set(),
    sending: new Set(),
  }
  accounts.set(userId, created)
  return created
}
