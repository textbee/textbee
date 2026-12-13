'use client'

import { useCallback, useRef } from 'react'
import type { ServedNotification } from '@/lib/api'
import type { NoticeAction } from '@/lib/notices/actions'
import { LegacyAlertStack } from './legacy-alert-stack'
import { useNotifications } from './notification-provider'
import { rendererFor } from './renderers'

// The single switch for the top-of-dashboard slot. Exactly one implementation is
// mounted, never both: each built-in alert runs its own subscription and account
// queries, so keeping them mounted but hidden would both pay for them and risk
// the two stacks painting over each other.
export function NotificationTileStack() {
  const { mode, tiles, email, recordImpression, recordClick, press, dismiss } =
    useNotifications()

  // A closed tile takes the focus with it, so the slot gets it instead.
  const region = useRef<HTMLDivElement>(null)
  const onDismiss = useCallback(
    (notification: ServedNotification) => {
      region.current?.focus({ preventScroll: true })
      dismiss(notification)
    },
    [dismiss],
  )
  const onPress = useCallback(
    (notification: ServedNotification, action: NoticeAction) => {
      if (action.closes && notification.dismissible) {
        region.current?.focus({ preventScroll: true })
      }
      press(notification, action)
    },
    [press],
  )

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
    // Mounted even when empty, and while a browser that had the engine last
    // time waits for its feed, so the first tiles are announced. No spacing
    // while empty, so there is no blank band above the page.
    <div
      ref={region}
      role='group'
      aria-label='Notifications'
      tabIndex={-1}
      aria-live='polite'
      className={
        tiles.length
          ? 'space-y-1.5 px-4 pt-3 focus:outline-none'
          : 'focus:outline-none'
      }
    >
      {tiles.map((notification) => {
        const Renderer = rendererFor(notification)
        return (
          <Renderer
            key={notification.id}
            notification={notification}
            email={email}
            onImpression={recordImpression}
            onClick={recordClick}
            onPress={onPress}
            onDismiss={onDismiss}
          />
        )
      })}
    </div>
  )
}
