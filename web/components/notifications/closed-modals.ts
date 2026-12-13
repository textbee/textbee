// Pop-ups the reader just closed, per account in this tab. A reload before the
// dismissal reached the server must not open one again. After that the server
// decides: a pop-up that was snoozed for an hour comes back in the same tab.

export const CLOSED_FOR_MS = 10 * 60 * 1000

export const closedModalsKey = (userId: string): string =>
  `textbee.notifications.modalClosed.${userId}`

function readClosed(userId: string, now: number): Record<string, number> {
  try {
    const raw = window.sessionStorage.getItem(closedModalsKey(userId))
    const parsed = raw ? JSON.parse(raw) : null
    if (!parsed || typeof parsed !== 'object') return {}
    return Object.fromEntries(
      Object.entries(parsed as Record<string, unknown>).filter(
        (entry): entry is [string, number] =>
          typeof entry[1] === 'number' && now - entry[1] < CLOSED_FOR_MS,
      ),
    )
  } catch {
    return {}
  }
}

export function wasJustClosed(
  userId: string | undefined,
  id: string,
  now = Date.now(),
): boolean {
  return userId ? id in readClosed(userId, now) : false
}

export function rememberClosed(
  userId: string | undefined,
  id: string,
  now = Date.now(),
): void {
  if (!userId) return
  try {
    window.sessionStorage.setItem(
      closedModalsKey(userId),
      JSON.stringify({ ...readClosed(userId, now), [id]: now }),
    )
  } catch {
    // Private windows and blocked site data throw.
  }
}
