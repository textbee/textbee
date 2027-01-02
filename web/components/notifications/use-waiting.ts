import { useCallback, useEffect, useRef, useState } from 'react'
import type { ServedNotification } from '@/lib/api'

const delayOf = (notice: ServedNotification): number =>
  (notice.showAfterSeconds ?? 0) * 1000

/**
 * Tells which notices still wait for their showAfterSeconds. The time runs from
 * the moment the notice is in the list, and starts again when it left the list
 * before it was shown.
 */
export function useWaiting(
  notices: ServedNotification[],
): (notice: ServedNotification) => boolean {
  const [shown, setShown] = useState<string[]>([])
  const since = useRef(new Map<string, number>())

  useEffect(() => {
    const now = Date.now()
    const waiting = notices.filter((n) => delayOf(n) > 0 && !shown.includes(n.id))
    for (const id of [...since.current.keys()]) {
      if (!waiting.some((n) => n.id === id)) since.current.delete(id)
    }
    const timers = waiting.map((notice) => {
      const start = since.current.get(notice.id) ?? now
      since.current.set(notice.id, start)
      return setTimeout(
        () => setShown((ids) => [...ids, notice.id]),
        Math.max(0, start + delayOf(notice) - now),
      )
    })
    return () => timers.forEach(clearTimeout)
  }, [notices, shown])

  return useCallback(
    (notice) => delayOf(notice) > 0 && !shown.includes(notice.id),
    [shown],
  )
}
