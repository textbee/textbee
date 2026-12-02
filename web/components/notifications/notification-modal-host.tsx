'use client'

import { useEffect, useRef, useState } from 'react'
import { useSession } from 'next-auth/react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import type { ServedNotification } from '@/lib/api'
import { LegacyModalHost } from './legacy-modal-host'
import { useNotifications } from './notification-provider'
import { withNoticeSource } from '@/lib/analytics/checkout-source'

const isExternal = (href: string) => /^https?:\/\//i.test(href)

const closedKey = (userId: string) =>
  `textbee.notifications.modalClosed.${userId}`

// Closed dismissible dialogs are kept per user in sessionStorage, so they stay
// closed across full reloads in this tab, even before the dismissal lands.
const readClosedIds = (userId: string | undefined): string[] => {
  if (typeof window === 'undefined' || !userId) return []
  try {
    const raw = window.sessionStorage.getItem(closedKey(userId))
    const parsed = raw ? JSON.parse(raw) : null
    return Array.isArray(parsed)
      ? parsed.filter((v): v is string => typeof v === 'string')
      : []
  } catch {
    return []
  }
}

const rememberClosedId = (userId: string | undefined, id: string): void => {
  if (!userId) return
  try {
    const next = Array.from(new Set([...readClosedIds(userId), id]))
    window.sessionStorage.setItem(closedKey(userId), JSON.stringify(next))
  } catch {
    // Private windows and blocked site data throw.
  }
}

// At most one modal, and only the highest ranked one the feed returned. The cap
// is applied server side, but this also refuses to stack: two dialogs at once is
// never the right answer.
export function NotificationModalHost() {
  const { mode, modals, recordImpression, recordClick, dismiss } =
    useNotifications()
  const { data: session } = useSession()
  const userId = session?.user?.id

  const notification: ServedNotification | undefined = modals[0]
  const notificationId = notification?.id

  // Tracked by id rather than as a plain boolean, so nothing has to be reset
  // when the served message changes: a different id is simply not yet revealed
  // and not yet closed.
  const [revealedId, setRevealedId] = useState<string | null>(null)
  const [closedIds, setClosedIds] = useState<string[]>([])
  // At most one dialog per page load. Without this, the refetch after a close
  // reveals the next dialog straight away.
  const [closedAny, setClosedAny] = useState(false)
  const impressionSent = useRef<string | null>(null)

  useEffect(() => {
    if (mode !== 'engine' || !notificationId || closedAny) return
    if (readClosedIds(userId).includes(notificationId)) return
    // A short delay so a modal does not land on top of a page still painting.
    const timer = setTimeout(() => setRevealedId(notificationId), 900)
    return () => clearTimeout(timer)
  }, [closedAny, mode, notificationId, userId])

  const open = Boolean(
    notification &&
      revealedId === notification.id &&
      !closedIds.includes(notification.id),
  )

  useEffect(() => {
    if (!open || !notification) return
    if (impressionSent.current === notification.id) return
    impressionSent.current = notification.id
    recordImpression(notification)
  }, [notification, open, recordImpression])

  if (mode === 'loading') return null
  if (mode === 'legacy') return <LegacyModalHost />
  if (!notification) return null

  const markClosed = (id: string) => {
    setClosedIds((ids) => (ids.includes(id) ? ids : [...ids, id]))
    setClosedAny(true)
    // An undismissable dialog comes back on the next load by design.
    if (notification.dismissible) rememberClosedId(userId, id)
  }

  const close = () => {
    markClosed(notification.id)
    // Closing a modal is a dismissal. Without this it would reappear on the
    // next navigation, which is the behaviour these replace.
    if (notification.dismissible) dismiss(notification)
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close()
      }}
    >
      <DialogContent className='sm:max-w-md'>
        <DialogHeader>
          <DialogTitle>{notification.title}</DialogTitle>
          {notification.body ? (
            <DialogDescription>{notification.body}</DialogDescription>
          ) : null}
        </DialogHeader>
        <DialogFooter className='flex-col gap-2 sm:flex-row'>
          {notification.actions.map((action, index) => {
            const external = isExternal(action.href) || action.target === 'blank'
            return (
              <Button
                key={`${action.label}-${index}`}
                variant={index > 0 ? 'outline' : 'default'}
                asChild
                onClick={() => {
                  recordClick(notification)
                  markClosed(notification.id)
                  // Acting on it is a stronger signal than closing it, so it
                  // must not come back on the next load either.
                  if (notification.dismissible) dismiss(notification)
                }}
              >
                {external ? (
                  <a href={action.href} target='_blank' rel='noopener noreferrer'>
                    {action.label}
                  </a>
                ) : (
                  <a href={withNoticeSource(action.href, notification.id)}>{action.label}</a>
                )}
              </Button>
            )
          })}
          <Button variant='ghost' onClick={close}>
            Not now
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
