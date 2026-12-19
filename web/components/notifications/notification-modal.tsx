'use client'

import { useEffect, useMemo, useState, type ReactNode } from 'react'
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
import { noticeActions, type NoticeAction } from '@/lib/notices/actions'
import { formUrl, httpsImage } from '@/lib/notices/links'
import { cn } from '@/lib/utils'
import { noticeIcon } from './icons'
import { NoticeButton } from './notice-button'
import { NoticeText } from './notice-text'
import { useSeen } from './use-seen'

interface LayoutProps {
  notification: ServedNotification
  actions: NoticeAction[]
  image: ReactNode
  /** Only when the notice has no button that closes it. */
  notNow: ReactNode
  text: (body: string) => ReactNode
  onPress: (action: NoticeAction) => void
}

/** A form that fills a wide pop-up. */
function FormLayout({
  notification: { title, body, embedUrl },
  actions,
  image,
  notNow,
  text,
  onPress,
}: LayoutProps) {
  return (
    <>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        {body ? <DialogDescription>{text(body)}</DialogDescription> : null}
      </DialogHeader>
      <div className='mt-4 min-h-0 flex-1'>
        {image}
        <div className='h-[500px] w-full'>
          <iframe
            src={formUrl(embedUrl) ?? undefined}
            title={title}
            width='100%'
            height='100%'
            className='rounded-lg border-0'
          />
        </div>
      </div>
      <DialogFooter className='sticky bottom-0 mt-4 flex justify-between border-t bg-background pt-4'>
        <div className='flex flex-wrap gap-2'>
          {actions.map((action) => (
            <NoticeButton
              key={action.index}
              action={action}
              onPress={onPress}
              variant='outline'
              size='sm'
            />
          ))}
          {notNow}
        </div>
      </DialogFooter>
    </>
  )
}

/**
 * An icon on top, the main button over the full width and the others below it.
 * The text after the first empty line goes in a box.
 */
function CenteredLayout({
  notification: { title, body = '', icon },
  actions: [main, ...others],
  image,
  notNow,
  text,
  onPress,
}: LayoutProps) {
  const Icon = noticeIcon(icon)
  const [intro, ...sections] = body.split(/\n\s*\n/)
  return (
    <>
      <DialogHeader>
        {Icon ? (
          <div className='mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-primary/10 text-primary'>
            <Icon className='h-6 w-6' />
          </div>
        ) : null}
        <DialogTitle className='text-center text-2xl'>{title}</DialogTitle>
        {intro ? (
          <DialogDescription className='text-center text-sm sm:text-base'>
            {text(intro)}
          </DialogDescription>
        ) : null}
      </DialogHeader>
      {image}
      {sections.length ? (
        <div className='space-y-3 rounded-xl border bg-shell p-4'>
          {sections.map((section, index) => (
            <div key={index} className='text-sm text-muted-foreground'>
              {text(section)}
            </div>
          ))}
        </div>
      ) : null}
      <DialogFooter className='flex-col gap-2 sm:flex-col'>
        {main ? (
          <NoticeButton
            action={main}
            onPress={onPress}
            variant={main.secondary ? 'outline' : 'default'}
            className='w-full'
          />
        ) : null}
        {others.length || notNow ? (
          <div className='flex w-full flex-wrap items-center justify-between gap-2'>
            {others.map((action, index) => (
              <NoticeButton
                key={action.index}
                action={action}
                onPress={onPress}
                variant='ghost'
                size='sm'
                className={cn(
                  'text-muted-foreground',
                  index > 0 && 'hover:text-destructive',
                )}
              />
            ))}
            {notNow}
          </div>
        ) : null}
      </DialogFooter>
    </>
  )
}

/** Title, text, and the buttons on the right with the main one last. */
function RegularLayout({
  notification: { title, body },
  actions,
  image,
  notNow,
  text,
  onPress,
}: LayoutProps) {
  return (
    <>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
      </DialogHeader>
      <div className='space-y-4 py-4'>
        {image}
        {body ? (
          <DialogDescription className='text-base'>{text(body)}</DialogDescription>
        ) : null}
      </div>
      <div className='flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:justify-end'>
        {notNow}
        {[...actions].reverse().map((action) => (
          <NoticeButton
            key={action.index}
            action={action}
            onPress={onPress}
            variant={action.secondary ? 'outline' : 'default'}
          />
        ))}
      </div>
    </>
  )
}

function CompactLayout({
  notification: { title, body },
  actions,
  image,
  notNow,
  text,
  onPress,
}: LayoutProps) {
  return (
    <>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        {body ? <DialogDescription>{text(body)}</DialogDescription> : null}
      </DialogHeader>
      {image}
      <DialogFooter className='flex-col gap-2 sm:flex-row'>
        {actions.map((action) => (
          <NoticeButton
            key={action.index}
            action={action}
            onPress={onPress}
            variant={action.secondary ? 'outline' : 'default'}
          />
        ))}
        {notNow}
      </DialogFooter>
    </>
  )
}

const LAYOUTS = {
  form: {
    Layout: FormLayout,
    className: 'flex max-h-[90vh] flex-col overflow-hidden sm:max-w-4xl',
  },
  centered: { Layout: CenteredLayout, className: 'sm:max-w-lg' },
  regular: { Layout: RegularLayout, className: 'sm:max-w-xl' },
  compact: { Layout: CompactLayout, className: 'sm:max-w-md' },
}

function layoutOf(notification: ServedNotification): keyof typeof LAYOUTS {
  if (formUrl(notification.embedUrl)) return 'form'
  if (noticeIcon(notification.icon)) return 'centered'
  return notification.size === 'regular' ? 'regular' : 'compact'
}

/** The focus is kept inside and goes back to the page on closing (Radix). */
export function NotificationModal({
  notification,
  open,
  email,
  onSeen,
  onClose,
  onPress,
  onLink,
}: {
  notification: ServedNotification
  open: boolean
  email?: string | null
  onSeen: () => void
  /** The close control, Escape, a click outside or "Not now". */
  onClose: () => void
  onPress: (action: NoticeAction) => void
  onLink: () => void
}) {
  useSeen(null, open, onSeen)

  const holdSeconds = notification.dismissAfterSeconds ?? 0
  const [held, setHeld] = useState(holdSeconds > 0)
  useEffect(() => {
    const timer = setTimeout(() => setHeld(false), holdSeconds * 1000)
    return () => clearTimeout(timer)
  }, [holdSeconds])

  const actions = useMemo(
    () => noticeActions(notification, email),
    [email, notification],
  )
  const image = httpsImage(notification.imageUrl)
  const { Layout, className } = LAYOUTS[layoutOf(notification)]

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !held) onClose()
      }}
    >
      <DialogContent
        closeDisabled={held}
        className={cn('max-h-[90vh] overflow-y-auto', className)}
        // Without a text there is nothing to describe it with.
        {...(!notification.body && { 'aria-describedby': undefined })}
      >
        <Layout
          notification={notification}
          actions={actions}
          image={
            image ? (
              // A remote image from any site, so the image optimizer is no help.
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={image}
                alt=''
                className='max-h-64 w-full rounded-lg object-contain'
              />
            ) : null
          }
          notNow={
            actions.some((action) => !action.href) ? null : (
              <Button variant='ghost' disabled={held} onClick={onClose}>
                Not now
              </Button>
            )
          }
          text={(body) => (
            <NoticeText text={body} noticeId={notification.id} onLink={onLink} />
          )}
          onPress={onPress}
        />
      </DialogContent>
    </Dialog>
  )
}
