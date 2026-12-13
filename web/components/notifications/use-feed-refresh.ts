import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { queryKeys } from '@/lib/api'

const REFRESH_WINDOW_MS = 500

// A change here can start or end a notice. The plan card in the sidebar keeps
// the first three loaded on every page of the dashboard.
const WATCHED = [
  queryKeys.currentUser,
  queryKeys.subscription,
  queryKeys.devices,
  queryKeys.smsPermissionStatus,
].map((key) => key[0] as string)

/**
 * Reloads the feed when one of the watched answers is different from before.
 * Everything within half a second is one request. The same answer again keeps
 * its identity in the cache, so it starts none.
 */
export function useFeedRefresh(userId: string, enabled: boolean): void {
  const queryClient = useQueryClient()
  useEffect(() => {
    if (!enabled) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const refresh = () => {
      timer ??= setTimeout(() => {
        timer = undefined
        void queryClient.invalidateQueries({
          queryKey: queryKeys.notificationFeed(userId),
        })
      }, REFRESH_WINDOW_MS)
    }

    const answers = new Map<string, unknown>()
    for (const key of WATCHED) {
      answers.set(key, queryClient.getQueryData([key]))
    }
    const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
      const key = event.query.queryKey
      const name = key[0] as string
      if (event.type !== 'updated' || event.action.type !== 'success') return
      if (key.length > 1 || !WATCHED.includes(name)) return
      const before = answers.get(name)
      const after = event.query.state.data
      answers.set(name, after)
      if (before !== undefined && before !== after) refresh()
    })
    return () => {
      unsubscribe()
      clearTimeout(timer)
    }
  }, [enabled, queryClient, userId])
}
