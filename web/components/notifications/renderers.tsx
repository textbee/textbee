'use client'

import type React from 'react'
import type { ServedNotification } from '@/lib/api'
import type { NoticeAction } from '@/lib/notices/actions'
import { NotificationTile } from './notification-tile'

export interface NotificationRendererProps {
  notification: ServedNotification
  /** For the payment portal. */
  email?: string | null
  onImpression: (notification: ServedNotification) => void
  /** A link in the text. */
  onClick: (notification: ServedNotification) => void
  onPress: (notification: ServedNotification, action: NoticeAction) => void
  onDismiss: (notification: ServedNotification) => void
}

export type NotificationRenderer = (
  props: NotificationRendererProps,
) => React.ReactElement | null

// The standard tile covers every authored message. A message that needs markup
// of its own registers here against the record's renderer while still going
// through the engine for targeting, ordering, capping and measurement.
//
// An unrecognised key falls through to the standard renderer on purpose: the
// record can be authored at any time, and the dashboard must never break
// because of one.
const RENDERERS: Record<string, NotificationRenderer> = {}

export function rendererFor(notification: ServedNotification): NotificationRenderer {
  if (notification.renderer && notification.renderer !== 'standard') {
    const custom = RENDERERS[notification.renderer]
    if (custom) return custom
  }
  return NotificationTile
}

export function registerNotificationRenderer(
  key: string,
  renderer: NotificationRenderer,
): void {
  RENDERERS[key] = renderer
}
