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
 * Reloads the feed when one of the watched answers was reloaded after an action
 * of the reader, or when it changed. Everything within half a second is one
 * request. A poll that brings the same answer starts none.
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

    const invalidated = new Set<string>()
    const answers = new Map<string, unknown>()
    for (const key of WATCHED) {
      answers.set(key, queryClient.getQueryData([key]))
    }
    const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
      const key = event.query.queryKey
      const name = key[0] as string
      if (event.type !== 'updated' || key.length > 1) return
      if (!WATCHED.includes(name)) return
      if (event.action.type === 'invalidate') invalidated.add(name)
      if (event.action.type !== 'success') return
      const before = answers.get(name)
      const after = event.query.state.data
      answers.set(name, after)
      const reloaded = invalidated.delete(name)
      if (reloaded || (before !== undefined && before !== after)) refresh()
    })
    return () => {
      unsubscribe()
      clearTimeout(timer)
    }
  }, [enabled, queryClient, userId])
}
