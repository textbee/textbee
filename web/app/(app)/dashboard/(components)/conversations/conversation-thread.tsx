'use client'

import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { ArrowLeft, MessagesSquare, RefreshCw, Smartphone } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { CopyButton } from '@/components/shared/copy-button'
import EmptyState from '@/components/shared/empty-state'
import { toExactLabel } from '@/components/shared/relative-time'
import {
  useConversationThread,
  useMarkConversationRead,
  type Device,
} from '@/lib/api'
import { cn } from '@/lib/utils'
import { format } from 'date-fns'
import SmsDetailsDialog from '../message-history/sms-details-dialog'
import { groupMessagesByDay, messageDate, messageDirection } from '../message-history/group'
import { getStatusBadge, reportsStatus } from '../message-history/utils'
import type { SmsMessage } from '../message-history/types'
import ReplyBox from './reply-box'
import {
  newestCreatedAt,
  replyAddress,
  replyDefaults,
  threadDeviceLabels,
  threadMessages,
  type DeviceLabel,
} from './conversation-view'

// Within this distance of the bottom, new messages keep the view pinned there
const STICK_TO_BOTTOM_PX = 120
// Within this distance of the top, older messages load
const LOAD_OLDER_PX = 80

const subscribeVisibility = (onChange: () => void) => {
  document.addEventListener('visibilitychange', onChange)
  return () => document.removeEventListener('visibilitychange', onChange)
}

type ConversationThreadProps = {
  contact: string
  devices: Device[]
  onBack: () => void
}

// Give it a key per contact, so scroll position and the reply reset
export default function ConversationThread({
  contact,
  devices,
  onBack,
}: ConversationThreadProps) {
  const {
    data,
    status,
    error,
    refetch,
    hasNextPage,
    fetchNextPage,
    isFetchingNextPage,
  } = useConversationThread(contact)
  const { mutate: markRead } = useMarkConversationRead()
  const visible = useSyncExternalStore(
    subscribeVisibility,
    () => document.visibilityState === 'visible',
    () => true
  )
  const [selected, setSelected] = useState<SmsMessage | null>(null)

  // On mobile the thread covers the list, so focus moves into it. The back
  // button is hidden on desktop, where focus() does nothing and focus stays
  // on the list.
  const backRef = useRef<HTMLButtonElement | null>(null)
  useEffect(() => {
    backRef.current?.focus()
  }, [])

  const messages = useMemo(() => threadMessages(data?.pages), [data])
  const days = useMemo(() => groupMessagesByDay(messages), [messages])
  const devicesById = useMemo(
    () => new Map(devices.map((device) => [device._id, device])),
    [devices]
  )
  const deviceLabels = useMemo(() => threadDeviceLabels(days, devices), [days, devices])
  const address = replyAddress(contact)
  const defaults = useMemo(() => replyDefaults(messages, devices), [messages, devices])
  const readAt = newestCreatedAt(messages)

  // Opening the thread reads it up to the newest message shown, and so does
  // a new message while it is open
  useEffect(() => {
    if (status === 'success' && visible) markRead({ contact, readAt })
  }, [contact, readAt, status, visible, markRead])

  const scrollRef = useRef<HTMLDivElement | null>(null)
  const stickRef = useRef(true)
  // Distance from the bottom before older messages are added above
  const anchorRef = useRef<number | null>(null)
  const oldestId = messages[0]?._id
  const newestId = messages[messages.length - 1]?._id

  const loadOlder = () => {
    const el = scrollRef.current
    if (!el || !hasNextPage || isFetchingNextPage) return
    anchorRef.current = el.scrollHeight - el.scrollTop
    void fetchNextPage()
  }

  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el || anchorRef.current === null || isFetchingNextPage) return
    el.scrollTop = el.scrollHeight - anchorRef.current
    anchorRef.current = null
  }, [oldestId, isFetchingNextPage])

  useLayoutEffect(() => {
    const el = scrollRef.current
    if (el && stickRef.current) el.scrollTop = el.scrollHeight
  }, [newestId])

  const onScroll = () => {
    const el = scrollRef.current
    if (!el) return
    stickRef.current =
      el.scrollHeight - el.scrollTop - el.clientHeight < STICK_TO_BOTTOM_PX
    if (el.scrollTop < LOAD_OLDER_PX) loadOlder()
  }

  return (
    <div className='flex h-full min-h-0 flex-1 flex-col'>
      <header className='flex items-center gap-1 border-b border-border px-2 py-2'>
        <Button
          ref={backRef}
          type='button'
          variant='ghost'
          size='icon'
          className='h-8 w-8 shrink-0 md:hidden'
          onClick={onBack}
          aria-label='Back to conversations'
        >
          <ArrowLeft className='h-4 w-4' />
        </Button>
        <h3 className='min-w-0 truncate px-1 text-sm font-semibold'>{contact}</h3>
        <CopyButton value={contact} label='Number' className='h-7 w-7 shrink-0' />
      </header>

      <div
        ref={scrollRef}
        onScroll={onScroll}
        className='min-h-0 flex-1 overflow-y-auto px-3 py-3'
        aria-busy={status === 'pending' || isFetchingNextPage}
      >
        {status === 'pending' ? (
          <div className='space-y-3'>
            <Skeleton className='h-10 w-2/3 rounded-2xl' />
            <Skeleton className='ml-auto h-10 w-1/2 rounded-2xl' />
            <Skeleton className='h-10 w-3/5 rounded-2xl' />
          </div>
        ) : status === 'error' ? (
          <div>
            <EmptyState
              icon={MessagesSquare}
              title='Could not load messages.'
              hint={error instanceof Error ? error.message : undefined}
            />
            <div className='flex justify-center'>
              <Button variant='outline' size='sm' onClick={() => refetch()}>
                <RefreshCw className='h-4 w-4' />
                Try again
              </Button>
            </div>
          </div>
        ) : messages.length === 0 ? (
          <EmptyState
            icon={MessagesSquare}
            title='No messages with this contact yet.'
            hint={address ? 'Type a reply below to start.' : undefined}
          />
        ) : (
          <>
            <div className='mb-3 flex justify-center'>
              {hasNextPage ? (
                <Button
                  type='button'
                  variant='ghost'
                  size='sm'
                  className='h-7 text-xs text-muted-foreground'
                  onClick={loadOlder}
                  disabled={isFetchingNextPage}
                >
                  {isFetchingNextPage ? 'Loading...' : 'Load older messages'}
                </Button>
              ) : (
                <span className='text-xs text-muted-foreground'>
                  Start of conversation
                </span>
              )}
            </div>
            {days.map((day) => {
              const dayDevice = deviceLabels.get(day.messages[0]?._id)
              return (
                <section key={day.key} className='space-y-2'>
                  <h4 className='truncate px-8 py-2 text-center text-xs font-medium text-muted-foreground'>
                    {day.label}
                    {dayDevice && (
                      <span className='font-normal'>
                        {' · '}
                        <DeviceName label={dayDevice} />
                      </span>
                    )}
                  </h4>
                  {day.messages.map((message, index) => {
                    // The day heading shows the first one
                    const switched = index > 0 && deviceLabels.get(message._id)
                    return (
                      <Fragment key={message._id}>
                        {switched && (
                          <p className='truncate px-8 py-2 text-center text-xs text-muted-foreground'>
                            <DeviceName label={switched} />
                          </p>
                        )}
                        <Bubble
                          message={message}
                          device={devicesById.get(message.device?._id ?? '')}
                          onSelect={setSelected}
                        />
                      </Fragment>
                    )
                  })}
                </section>
              )
            })}
          </>
        )}
      </div>

      {address ? (
        <ReplyBox
          address={address}
          devices={devices}
          defaults={defaults}
          ready={status === 'success'}
          onSent={() => {
            stickRef.current = true
          }}
        />
      ) : (
        <p className='border-t border-border bg-card p-3 text-xs text-muted-foreground'>
          {contact} is a sender name. Sender names cannot receive SMS.
        </p>
      )}

      {selected && (
        <SmsDetailsDialog
          message={selected}
          device={devicesById.get(selected.device?._id ?? '')}
          fallbackDeviceId={defaults.deviceId}
          open={Boolean(selected)}
          onOpenChange={(open) => !open && setSelected(null)}
          showConversationLink={false}
        />
      )}
    </div>
  )
}

function statusText(status: string | undefined): string {
  const label = getStatusBadge(status).label
  return label.charAt(0).toUpperCase() + label.slice(1)
}

function DeviceName({ label }: { label: DeviceLabel }) {
  return (
    <span title={label.full}>
      <Smartphone className='-mt-0.5 mr-1 inline h-3 w-3' aria-hidden />
      <span className='sr-only'>Device: </span>
      {label.text}
    </span>
  )
}

function Bubble({
  message,
  device,
  onSelect,
}: {
  message: SmsMessage
  device?: Device
  onSelect: (message: SmsMessage) => void
}) {
  const isSent = messageDirection(message) === 'sent'
  const date = messageDate(message)
  const showStatus = isSent && reportsStatus(message, device)
  const failed = message.status?.toLowerCase() === 'failed'

  return (
    <div className={cn('flex flex-col', isSent ? 'items-end' : 'items-start')}>
      <button
        type='button'
        onClick={() => onSelect(message)}
        className={cn(
          'max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-3 py-2 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          isSent
            ? 'rounded-br-md bg-primary/10 text-foreground hover:bg-primary/15'
            : 'rounded-bl-md bg-muted text-foreground hover:bg-muted/70'
        )}
      >
        <span className='sr-only'>{isSent ? 'Sent: ' : 'Received: '}</span>
        {message.message}
      </button>
      <span className='mt-0.5 px-1 text-[11px] text-muted-foreground'>
        {date && (
          <time dateTime={date.toISOString()} title={toExactLabel(date)}>
            {format(date, 'h:mm a')}
          </time>
        )}
        {showStatus && (
          <span className={cn(failed && 'text-destructive')}>
            {date ? ' · ' : ''}
            {statusText(message.status)}
          </span>
        )}
      </span>
    </div>
  )
}
