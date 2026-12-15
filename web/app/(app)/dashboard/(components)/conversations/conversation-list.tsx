'use client'

import Link from 'next/link'
import { isValid } from 'date-fns'
import { ArrowDownLeft, ArrowUpRight, MessagesSquare, RefreshCw, SearchX } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import EmptyState from '@/components/shared/empty-state'
import { toCompactRelativeLabel, toExactLabel } from '@/components/shared/relative-time'
import type { Conversation } from '@/lib/api'
import { cn } from '@/lib/utils'

type ConversationListProps = {
  conversations: Conversation[]
  status: 'pending' | 'error' | 'success'
  errorMessage?: string
  onRetry: () => void
  hasMore: boolean
  isLoadingMore: boolean
  onLoadMore: () => void
  selected: string | null
  onSelect: (contact: string) => void
  // The committed search, for the no-match message
  search: string
  onClearSearch: () => void
  filteredByDevice: boolean
  onShowAllDevices: () => void
}

export default function ConversationList({
  conversations,
  status,
  errorMessage,
  onRetry,
  hasMore,
  isLoadingMore,
  onLoadMore,
  selected,
  onSelect,
  search,
  onClearSearch,
  filteredByDevice,
  onShowAllDevices,
}: ConversationListProps) {
  if (status === 'pending') {
    return (
      <div className='divide-y divide-border'>
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className='flex gap-3 px-3 py-3'>
            <Skeleton className='h-7 w-7 shrink-0 rounded-full' />
            <div className='flex-1 space-y-2'>
              <Skeleton className='h-4 w-28' />
              <Skeleton className='h-3 w-full' />
            </div>
          </div>
        ))}
      </div>
    )
  }

  if (status === 'error') {
    return (
      <div className='pb-6'>
        <EmptyState
          icon={MessagesSquare}
          title='Could not load conversations.'
          hint={errorMessage}
        />
        <div className='flex justify-center'>
          <Button variant='outline' size='sm' onClick={onRetry}>
            <RefreshCw className='h-4 w-4' />
            Try again
          </Button>
        </div>
      </div>
    )
  }

  if (conversations.length === 0) {
    if (search) {
      return (
        <div className='pb-6'>
          <EmptyState icon={SearchX} title={`No conversations match "${search}".`} />
          <div className='flex justify-center'>
            <Button variant='outline' size='sm' onClick={onClearSearch}>
              Clear search
            </Button>
          </div>
        </div>
      )
    }
    if (filteredByDevice) {
      return (
        <div className='pb-6'>
          <EmptyState icon={SearchX} title='No conversations on these devices.' />
          <div className='flex justify-center'>
            <Button variant='outline' size='sm' onClick={onShowAllDevices}>
              Show all devices
            </Button>
          </div>
        </div>
      )
    }
    return (
      <div className='px-4 pb-6'>
        <EmptyState
          icon={MessagesSquare}
          title='No conversations yet.'
          hint='Send a message or receive one to start a conversation.'
        />
        <div className='flex justify-center'>
          <Button asChild size='sm'>
            <Link href='/dashboard/messaging'>Send a message</Link>
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div>
      <ul className='divide-y divide-border'>
        {conversations.map((conversation) => (
          <li key={conversation.contact}>
            <ConversationRow
              conversation={conversation}
              selected={conversation.contact === selected}
              onSelect={onSelect}
            />
          </li>
        ))}
      </ul>
      {hasMore && (
        <div className='flex justify-center border-t border-border p-2'>
          <Button
            type='button'
            variant='ghost'
            size='sm'
            onClick={onLoadMore}
            disabled={isLoadingMore}
          >
            {isLoadingMore ? 'Loading...' : 'Load more'}
          </Button>
        </div>
      )}
    </div>
  )
}

function ConversationRow({
  conversation,
  selected,
  onSelect,
}: {
  conversation: Conversation
  selected: boolean
  onSelect: (contact: string) => void
}) {
  const { contact, lastMessage } = conversation
  const isSent = lastMessage.direction === 'sent'
  // The open thread is being read, so it never shows as unread
  const unread = conversation.unread && !selected
  const date = new Date(lastMessage.createdAt)

  return (
    <button
      type='button'
      onClick={() => onSelect(contact)}
      aria-current={selected ? 'true' : undefined}
      data-conversation={contact}
      className={cn(
        'flex w-full items-start gap-3 px-3 py-3 text-left transition-colors hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:outline-none',
        selected && 'bg-muted'
      )}
    >
      <span
        className={cn(
          'mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full',
          isSent ? 'bg-primary/10 text-primary' : 'bg-success/10 text-success'
        )}
        aria-hidden
      >
        {isSent ? (
          <ArrowUpRight className='h-3.5 w-3.5' />
        ) : (
          <ArrowDownLeft className='h-3.5 w-3.5' />
        )}
      </span>
      <span className='min-w-0 flex-1'>
        <span className='flex items-baseline justify-between gap-2'>
          <span className={cn('truncate text-sm', unread ? 'font-semibold' : 'font-medium')}>
            {contact}
          </span>
          {isValid(date) && (
            <time
              dateTime={date.toISOString()}
              title={toExactLabel(date)}
              className='shrink-0 text-xs text-muted-foreground'
            >
              {toCompactRelativeLabel(date)}
            </time>
          )}
        </span>
        <span className='mt-0.5 flex items-center gap-2'>
          <span
            className={cn(
              'min-w-0 flex-1 truncate text-sm',
              unread ? 'text-foreground' : 'text-muted-foreground'
            )}
          >
            <span className='sr-only'>{isSent ? 'You: ' : 'Last message: '}</span>
            {lastMessage.message || 'No text'}
          </span>
          {unread && (
            <span className='h-2 w-2 shrink-0 rounded-full bg-primary'>
              <span className='sr-only'>Unread</span>
            </span>
          )}
        </span>
      </span>
    </button>
  )
}
