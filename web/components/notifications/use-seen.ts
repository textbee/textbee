import { useEffect, useRef, type RefObject } from 'react'

export const SEEN_AFTER_MS = 1000
const VISIBLE_PART = 0.5

/**
 * Calls onSeen once, after the element was on screen for one second in a
 * visible tab. Null for a pop-up: an open one is always on screen.
 */
export function useSeen(
  element: RefObject<Element | null> | null,
  enabled: boolean,
  onSeen: () => void,
): void {
  const latest = useRef(onSeen)
  useEffect(() => {
    latest.current = onSeen
  })

  useEffect(() => {
    if (!enabled) return
    let done = false
    let timer: ReturnType<typeof setTimeout> | undefined
    // A browser without the observer counts every mounted notice as on screen.
    const canObserve =
      element !== null && typeof IntersectionObserver !== 'undefined'
    let onScreen = !canObserve

    const update = () => {
      if (done) return
      if (!onScreen || document.visibilityState !== 'visible') {
        clearTimeout(timer)
        timer = undefined
        return
      }
      timer ??= setTimeout(() => {
        done = true
        latest.current()
      }, SEEN_AFTER_MS)
    }

    const observer = canObserve
      ? new IntersectionObserver(
          (entries) => {
            const { isIntersecting, intersectionRatio } =
              entries[entries.length - 1]
            onScreen = isIntersecting && intersectionRatio >= VISIBLE_PART
            update()
          },
          { threshold: VISIBLE_PART },
        )
      : null
    if (element?.current) observer?.observe(element.current)
    document.addEventListener('visibilitychange', update)
    update()
    return () => {
      clearTimeout(timer)
      observer?.disconnect()
      document.removeEventListener('visibilitychange', update)
    }
  }, [element, enabled])
}
