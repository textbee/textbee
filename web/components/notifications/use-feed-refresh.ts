import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import {
  queryKeys,
  type NotificationFeed,
  type SmsPermissionStatus,
} from '@/lib/api'

const REFRESH_WINDOW_MS = 500
const SMS_PERMISSION_NOTICE = 'sms-permission-missing'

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
 * its identity in the cache, so it starts none. The first SMS permission answer
 * comes after the feed, so it is compared with what the feed shows.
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
      if (before !== undefined) {
        if (before !== after) refresh()
        return
      }
      if (name !== queryKeys.smsPermissionStatus[0]) return
      const feed = queryClient.getQueryData<NotificationFeed>(
        queryKeys.notificationFeed(userId),
      )
      if (!feed) return
      const shown = feed.notifications.some(
        ({ key: notice }) => notice === SMS_PERMISSION_NOTICE,
      )
      const needed = (after as SmsPermissionStatus).needsSmsPermission === true
      if (shown !== needed) refresh()
    })
    return () => {
      unsubscribe()
      clearTimeout(timer)
    }
  }, [enabled, queryClient, userId])
}
