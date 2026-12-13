'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import type { NotificationTone, ServedNotification } from '@/lib/api'
import { noticeActions, type NoticeAction } from '@/lib/notices/actions'
import { cn } from '@/lib/utils'
import { noticeIcon } from './icons'
import { NoticeButton } from './notice-button'
import { NoticeText } from './notice-text'
import type { NotificationRendererProps } from './renderers'
import { useSeen } from './use-seen'

// Presentational. Everything it shows was decided server side, so it holds no
// targeting logic and takes no data of its own. The markup is deliberately
// plain semantic utilities: this same shape is rendered elsewhere on an older
// Tailwind, and utilities like bg-linear-to-r would not survive the trip.

const REGULAR_TONES: Record<NotificationTone, string> = {
  info: 'bg-card',
  success: 'border-success/30 bg-success/[0.07]',
  warning: 'border-warning/30 bg-warning/[0.08]',
  critical: 'border-destructive/30 bg-destructive/[0.07]',
  promo: 'border-primary/25 bg-primary/[0.06]',
}

// Other tiles scroll below a sticky one, so its background is not see-through.
const STICKY_TONES: Record<NotificationTone, string> = {
  info: 'border-border [&>svg]:text-primary',
  success: 'border-success/30 [&>svg]:text-success',
  warning: 'border-warning/30 [&>svg]:text-warning',
  critical: 'border-destructive/30 [&>svg]:text-destructive',
  promo: 'border-primary/30 [&>svg]:text-primary',
}

const ICON_TONES: Record<NotificationTone, string> = {
  info: 'text-primary',
  success: 'text-success',
  warning: 'text-warning',
  critical: 'text-destructive',
  promo: 'text-primary',
}

const STICKY =
  'sticky top-4 z-20 bg-card/95 shadow-sm backdrop-blur dark:bg-card/95'

const FILLED_BUTTON =
  'border-transparent bg-primary text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground'

function CloseButton({
  title,
  compact,
  onClick,
}: {
  title: string
  compact: boolean
  onClick: () => void
}) {
  return (
    <button
      type='button'
      aria-label={`Dismiss: ${title}`}
      onClick={onClick}
      className={cn(
        'rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus:outline-none focus:ring-2 focus:ring-ring/60',
        compact ? 'p-0.5' : 'p-1',
      )}
    >
      <X className={compact ? 'h-3.5 w-3.5' : 'h-4 w-4'} />
    </button>
  )
}

// Buttons next to two columns, and the verify button, have larger text on a wide
// screen.
function RegularButton({
  action,
  plain,
  onPress,
}: {
  action: NoticeAction
  plain: boolean
  onPress: (action: NoticeAction) => void
}) {
  const grows = plain || action.type === 'verify_email'
  if (!grows) {
    return (
      <NoticeButton
        action={action}
        onPress={onPress}
        size='sm'
        variant={action.secondary ? 'outline' : 'default'}
      />
    )
  }
  return (
    <NoticeButton
      action={action}
      onPress={onPress}
      size='sm'
      variant='outline'
      className={cn('text-xs md:text-sm', !action.secondary && FILLED_BUTTON)}
    />
  )
}

interface TileViewProps {
  element: React.Ref<HTMLDivElement>
  notification: ServedNotification
  actions: NoticeAction[]
  body: React.ReactNode
  closeButton: React.ReactNode
  onPress: (action: NoticeAction) => void
}

/** The first bar of the stack: it stays in view while the others scroll. */
function StickyTile({
  element,
  notification: { title, tone, icon },
  actions,
  body,
  closeButton,
  onPress,
}: TileViewProps) {
  const Icon = noticeIcon(icon)
  return (
    <Alert
      ref={element}
      role={undefined}
      className={cn('text-foreground', STICKY, STICKY_TONES[tone])}
    >
      {Icon ? <Icon className='h-4 w-4' /> : null}
      <AlertDescription className='flex flex-col gap-3 md:flex-row md:items-center md:justify-between'>
        <div className='pr-2 text-sm'>
          <span className='font-medium'>{title}</span> {body}
        </div>
        {actions.length || closeButton ? (
          <div className='flex w-full shrink-0 items-center gap-2 md:w-auto'>
            {actions.map((action) => (
              <NoticeButton
                key={action.index}
                action={action}
                onPress={onPress}
                size='sm'
                variant={action.secondary ? 'outline' : 'default'}
                className='flex-1 md:flex-none'
              />
            ))}
            {closeButton}
          </div>
        ) : null}
      </AlertDescription>
    </Alert>
  )
}

// The layouts of the dashboard's earlier banners. With an icon, the text is one
// paragraph that starts with the title. Without one, title and text are two
// columns.
function RegularTile({
  element,
  notification: { title, tone, icon },
  actions,
  body,
  closeButton,
  onPress,
}: TileViewProps) {
  const Icon = noticeIcon(icon)
  const className = cn('text-foreground', REGULAR_TONES[tone])

  if (Icon && !actions.length && !closeButton) {
    return (
      <Alert ref={element} role={undefined} className={className}>
        <AlertDescription className='flex items-center gap-2'>
          <Icon className={cn('h-5 w-5 shrink-0', ICON_TONES[tone])} />
          <div className='text-sm md:text-base'>
            <span className='font-medium'>{title}</span> {body}
          </div>
        </AlertDescription>
      </Alert>
    )
  }

  return (
    <Alert
      ref={element}
      role={undefined}
      className={cn(
        className,
        // A long red text with buttons sits on a lighter background.
        Icon && body && tone === 'critical' && 'bg-destructive/5',
      )}
    >
      <AlertDescription className='flex flex-col flex-wrap items-center gap-2 sm:flex-row md:gap-4'>
        {Icon ? (
          <div
            className={cn(
              'flex w-full justify-center gap-2 text-center text-sm sm:flex-1 sm:justify-start sm:text-left md:text-base',
              body ? 'items-start' : 'items-center',
            )}
          >
            <Icon
              className={cn('h-5 w-5 shrink-0', body && 'mt-0.5', ICON_TONES[tone])}
            />
            <div>
              <span className='font-medium'>{title}</span> {body}
            </div>
          </div>
        ) : (
          <>
            <div className='w-full text-center text-sm font-medium sm:flex-1 sm:text-left md:text-base'>
              {title}
            </div>
            {body ? (
              <div className='w-full text-center text-xs sm:flex-1 sm:text-left md:text-sm'>
                {body}
              </div>
            ) : null}
          </>
        )}
        {actions.length || closeButton ? (
          <div
            className={cn(
              'mt-2 flex w-full flex-wrap items-center justify-center sm:mt-0 sm:w-auto sm:justify-end',
              Icon || closeButton ? 'gap-2' : 'gap-1 md:gap-2',
            )}
          >
            {actions.map((action) => (
              <RegularButton
                key={action.index}
                action={action}
                plain={!Icon}
                onPress={onPress}
              />
            ))}
            {closeButton}
          </div>
        ) : null}
      </AlertDescription>
    </Alert>
  )
}

/** One line on a desktop width. */
function CompactTile({
  element,
  notification: { title, tone, icon, sticky },
  actions,
  body,
  closeButton,
  onPress,
}: TileViewProps) {
  const Icon = noticeIcon(icon)
  return (
    <Alert
      ref={element}
      variant={tone}
      role={undefined}
      className={cn('px-3 py-2', sticky && STICKY)}
    >
      <AlertDescription className='flex flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-3'>
        {/* Message and detail sit together on the left. In separate columns they
            made the bar tall and left a gap in its middle. */}
        <div className='flex min-w-0 flex-1 flex-col gap-0.5 sm:flex-row sm:items-baseline sm:gap-2'>
          <span className='text-sm font-medium leading-snug'>
            {Icon ? (
              <Icon
                className={cn('mr-1.5 inline h-4 w-4 align-text-bottom', ICON_TONES[tone])}
              />
            ) : null}
            {title}
          </span>
          {body ? (
            <div className='text-xs leading-snug text-muted-foreground'>
              {body}
            </div>
          ) : null}
        </div>
        <div className='flex shrink-0 items-center gap-1.5'>
          {actions.map((action) => (
            <NoticeButton
              key={action.index}
              action={action}
              onPress={onPress}
              size='sm'
              variant={action.secondary ? 'outline' : 'default'}
              className='h-7 px-2.5 text-xs'
            />
          ))}
          {closeButton}
        </div>
      </AlertDescription>
    </Alert>
  )
}

export function NotificationTile({
  notification,
  email,
  onImpression,
  onClick,
  onPress,
  onDismiss,
}: NotificationRendererProps) {
  const element = useRef<HTMLDivElement>(null)
  useSeen(element, true, () => onImpression(notification))

  // Some messages hold the close control shut briefly, so it cannot be cleared
  // before it has been read.
  const holdSeconds = notification.dismissAfterSeconds ?? 0
  const [canDismiss, setCanDismiss] = useState(holdSeconds <= 0)
  useEffect(() => {
    if (holdSeconds <= 0) return
    const timer = setTimeout(() => setCanDismiss(true), holdSeconds * 1000)
    return () => clearTimeout(timer)
  }, [holdSeconds])

  const actions = useMemo(
    () => noticeActions(notification, email),
    [email, notification],
  )
  const regular = notification.size === 'regular'
  const View = !regular
    ? CompactTile
    : notification.sticky
      ? StickyTile
      : RegularTile

  return (
    <View
      element={element}
      notification={notification}
      actions={actions}
      body={
        notification.body ? (
          <NoticeText
            text={notification.body}
            noticeId={notification.id}
            onLink={() => onClick(notification)}
          />
        ) : null
      }
      closeButton={
        notification.dismissible && canDismiss ? (
          <CloseButton
            title={notification.title}
            compact={!regular}
            onClick={() => onDismiss(notification)}
          />
        ) : null
      }
      onPress={(action) => onPress(notification, action)}
    />
  )
}
