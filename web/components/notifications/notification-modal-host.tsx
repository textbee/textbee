'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useSession } from 'next-auth/react'
import { useQueryClient } from '@tanstack/react-query'
import type { ServedNotification } from '@/lib/api'
import type { NoticeAction } from '@/lib/notices/actions'
import { rememberClosed, wasJustClosed } from './closed-modals'
import { LegacyModalHost } from './legacy-modal-host'
import { NotificationModal } from './notification-modal'
import { useNotifications } from './notification-provider'
import { pageLoadOf } from './page-load'

// A short delay so a pop-up does not land on top of a page still painting.
const REVEAL_DELAY_MS = 900

// At most one pop-up per page load: the first one of the feed, and none when an
// old pop-up opened before the feed answered.
export function NotificationModalHost() {
  const {
    mode,
    oldPopups,
    modal,
    servedIds,
    email,
    reportOpenModal,
    recordImpression,
    recordClick,
    press,
    dismiss,
  } = useNotifications()
  const { data: session } = useSession()
  const userId = session?.user?.id
  const pageLoad = pageLoadOf(useQueryClient())

  // A copy from the moment it opened, so a later answer never changes the text
  // under the reader.
  const [opened, setOpened] = useState<ServedNotification | null>(null)
  const [closed, setClosed] = useState(false)
  const latest = useRef(modal)
  useEffect(() => {
    latest.current = modal
  })

  const modalId = modal?.id
  const delay = Math.max(
    REVEAL_DELAY_MS,
    (modal?.showAfterSeconds ?? 0) * 1000,
  )
  useEffect(() => {
    if (mode !== 'engine' || !modalId || pageLoad.popup) return
    if (wasJustClosed(userId, modalId)) return
    const timer = setTimeout(() => {
      if (pageLoad.popup || !latest.current) return
      pageLoad.popup = 'new'
      setOpened(latest.current)
    }, delay)
    return () => clearTimeout(timer)
  }, [delay, modalId, mode, pageLoad, userId])

  const open =
    mode === 'engine' &&
    !closed &&
    opened !== null &&
    // Its condition is no longer true.
    servedIds.includes(opened.id)
  const openId = open ? opened.id : null
  useEffect(() => {
    reportOpenModal(openId)
    return () => reportOpenModal(null)
  }, [openId, reportOpenModal])

  const [oldOpen, setOldOpen] = useState(false)
  const onOldOpenChange = useCallback(
    (next: boolean) => {
      if (next) pageLoad.popup = 'old'
      setOldOpen(next)
    },
    [pageLoad],
  )
  const oldActive = oldPopups && opened === null

  const markClosed = (notification: ServedNotification) => {
    setClosed(true)
    // One that cannot be closed comes back on the next load by design.
    if (notification.dismissible) rememberClosed(userId, notification.id)
  }
  const onClose = (notification: ServedNotification) => {
    markClosed(notification)
    if (notification.dismissible) dismiss(notification)
  }
  const onPress = (notification: ServedNotification, action: NoticeAction) => {
    if (action.closes) markClosed(notification)
    press(notification, action)
  }

  return (
    <>
      {oldActive || oldOpen ? (
        <LegacyModalHost active={oldActive} onOpenChange={onOldOpenChange} />
      ) : null}
      {opened ? (
        <NotificationModal
          notification={opened}
          open={open}
          email={email}
          onSeen={() => recordImpression(opened)}
          onClose={() => onClose(opened)}
          onPress={(action) => onPress(opened, action)}
          onLink={() => recordClick(opened)}
        />
      ) : null}
    </>
  )
}
