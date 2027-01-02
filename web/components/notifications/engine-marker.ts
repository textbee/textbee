// Remembers in this browser that the last feed answer had the engine on. Only
// such a browser waits for the feed. Everyone else gets the built-in messages
// at once, so a slow feed cannot leave the top of the page empty.
export const ENGINE_MARKER_KEY = 'textbee.notifications.engineOn'

export function engineWasOn(): boolean {
  if (typeof window === 'undefined') return false
  try {
    return window.localStorage.getItem(ENGINE_MARKER_KEY) === '1'
  } catch {
    // Private windows and blocked site data throw.
    return false
  }
}

export function rememberEngine(on: boolean): void {
  try {
    if (on) window.localStorage.setItem(ENGINE_MARKER_KEY, '1')
    else window.localStorage.removeItem(ENGINE_MARKER_KEY)
  } catch {
    // Not remembered, so the next load starts with the built-in messages.
  }
}
