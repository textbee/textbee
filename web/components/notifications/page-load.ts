import type { QueryClient } from '@tanstack/react-query'

// What holds for one page load, also when the reader leaves the dashboard and
// comes back. There is one query client per page load.
export interface PageLoad {
  id: string
  /** Decided by the first feed answer. 'engine' can still become 'legacy'. */
  version?: 'engine' | 'legacy'
  /** The kind of pop-up that opened. At most one new pop-up opens, and none after an old one. */
  popup?: 'old' | 'new'
  viewed: Set<string>
}

const pageLoads = new WeakMap<QueryClient, PageLoad>()

export function pageLoadOf(queryClient: QueryClient): PageLoad {
  const known = pageLoads.get(queryClient)
  if (known) return known
  const created: PageLoad = {
    id: Math.random().toString(36).slice(2),
    viewed: new Set(),
  }
  pageLoads.set(queryClient, created)
  return created
}
