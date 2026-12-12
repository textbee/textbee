'use client'

import { LegacyAlertStack } from './legacy-alert-stack'
import { useNotifications } from './notification-provider'
import { rendererFor } from './renderers'

// The single switch for the top-of-dashboard slot. Exactly one implementation is
// mounted, never both: each built-in alert runs its own subscription and account
// queries, so keeping them mounted but hidden would both pay for them and risk
// the two stacks painting over each other.
export function NotificationTileStack() {
  const { mode, tiles, isDismissing, recordImpression, recordClick, dismiss } =
    useNotifications()

  // Only a browser that had the engine last time gets here. Nothing visible
  // while its feed is in flight, so the built-in messages do not flash. The empty live region is mounted already,
  // so tiles that arrive with the first answer are announced.
  if (mode === 'loading') return <div aria-live='polite' />

  // The slot owns its own spacing so that an account with nothing to see gets no
  // element at all, rather than an empty band of padding above the page.
  if (mode === 'legacy') {
    return (
      <div className='space-y-1.5 px-4 pt-3'>
        <LegacyAlertStack />
      </div>
    )
  }

  return (
    // One polite live region for the slot, instead of role="alert" per tile.
    // Mounted even when empty, so the first tiles are announced. No spacing
    // while empty, so there is no blank band above the page.
    <div
      aria-live='polite'
      className={tiles.length ? 'space-y-1.5 px-4 pt-3' : undefined}
    >
      {tiles.map((notification) => {
        const Renderer = rendererFor(notification)
        return (
          <Renderer
            key={notification.id}
            notification={notification}
            isDismissing={isDismissing(notification.id)}
            onImpression={recordImpression}
            onClick={recordClick}
            onDismiss={dismiss}
          />
        )
      })}
    </div>
  )
}
