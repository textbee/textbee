import { useEffect, useState } from 'react'

/** Whole seconds left of a wait of `seconds` that was read at `since` (ms). */
export function useCountdown(seconds: number, since: number): number {
  const [now, setNow] = useState(() => Date.now())
  const end = since + seconds * 1000

  useEffect(() => {
    if (!seconds) return
    const timer = setInterval(() => {
      const time = Date.now()
      setNow(time)
      if (time >= end) clearInterval(timer)
    }, 1000)
    return () => clearInterval(timer)
  }, [end, seconds])

  return Math.min(seconds, Math.max(0, Math.ceil((end - now) / 1000)))
}

/** "0:45" or "12:05", and "3 h 20 min" from one hour up. */
export function formatWait(seconds: number): string {
  if (seconds < 3600) {
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
  }
  const minutes = Math.ceil(seconds / 60)
  const rest = minutes % 60
  return `${Math.floor(minutes / 60)} h${rest ? ` ${rest} min` : ''}`
}
