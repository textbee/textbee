'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { MessagesSquare, Search, Smartphone, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Skeleton } from '@/components/ui/skeleton'
import EmptyState from '@/components/shared/empty-state'
import { useConversations, useDevices } from '@/lib/api'
import { cn } from '@/lib/utils'
import DeviceFilter from '../message-history/device-filter'
import ConversationList from './conversation-list'
import ConversationThread from './conversation-thread'
import { conversationHref, CONVERSATIONS_PATH } from './conversation-view'

const SEARCH_DEBOUNCE_MS = 300
// The API accepts up to 64 characters
const MAX_SEARCH_LENGTH = 64

// List and thread side by side on desktop. On mobile the list fills the page
// and an open thread covers it, below the app header.
export default function Conversations() {
  // No Suspense boundary: (app) routes render dynamically, as in History
  const searchParams = useSearchParams()
  const contact = searchParams.get('contact')?.trim() || null

  const [deviceIds, setDeviceIds] = useState<string[]>([])
  const [searchInput, setSearchInput] = useState('')
  const [search, setSearch] = useState('')

  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchInput.trim()), SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [searchInput])

  const { data: devices, isLoading: devicesLoading, error: devicesError } = useDevices()
  const list = useConversations(deviceIds, search)
  const conversations = list.data?.pages.flatMap((page) => page?.data ?? []) ?? []

  // True while the open thread sits on an entry this page pushed, so the back
  // arrow can return to the list entry instead of leaving a second copy
  const pushedRef = useRef(false)
  useEffect(() => {
    const onPop = () => {
      pushedRef.current = false
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  // Native history calls keep useSearchParams in sync and skip a server
  // round trip. Only the first open pushes, so Back from any thread
  // returns to the list.
  const openConversation = (next: string) => {
    if (next === contact) return
    if (contact) {
      window.history.replaceState(null, '', conversationHref(next))
    } else {
      window.history.pushState(null, '', conversationHref(next))
      pushedRef.current = true
    }
  }

  // Back from a thread, by the arrow or the browser, returns focus to its
  // row, which mobile hid while the thread covered it
  const previousContactRef = useRef(contact)
  useEffect(() => {
    const previous = previousContactRef.current
    previousContactRef.current = contact
    if (!previous || contact) return
    document
      .querySelector<HTMLElement>(
        `[data-conversation="${CSS.escape(previous)}"]`
      )
      ?.focus()
  }, [contact])

  const closeConversation = () => {
    if (pushedRef.current) {
      pushedRef.current = false
      window.history.back()
    } else {
      window.history.replaceState(null, '', CONVERSATIONS_PATH)
    }
  }

  if (devicesLoading) {
    return (
      <div className='space-y-3'>
        <Skeleton className='h-9 w-full' />
        <Skeleton className='h-64 w-full rounded-xl' />
      </div>
    )
  }

  if (devicesError) {
    return (
      <div className='rounded-xl border border-border'>
        <EmptyState
          icon={MessagesSquare}
          title='Could not load your devices.'
          hint={devicesError.message}
        />
      </div>
    )
  }

  if (!devices?.length) {
    return (
      <div className='rounded-xl border border-border pb-6'>
        <EmptyState
          icon={Smartphone}
          title='No devices found'
          hint='Connect a device to send and receive SMS.'
        />
        <div className='flex justify-center'>
          <Button asChild size='sm'>
            <Link href='/dashboard'>Connect a device</Link>
          </Button>
        </div>
      </div>
    )
  }

  // Nothing to list or open: the empty state gets the full width
  if (
    list.status === 'success' &&
    conversations.length === 0 &&
    !search &&
    !searchInput &&
    deviceIds.length === 0 &&
    !contact
  ) {
    return (
      <div className='rounded-xl border border-border pb-6'>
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
    <div className='overflow-hidden rounded-xl border border-border md:grid md:h-[calc(100dvh-14rem)] md:max-h-[48rem] md:min-h-[26rem] md:grid-cols-[17rem_minmax(0,1fr)]'>
      <aside
        className={cn(
          'flex min-h-0 flex-col md:border-r md:border-border',
          contact && 'hidden md:flex'
        )}
        aria-label='Conversations'
      >
        <div className='space-y-2 border-b border-border p-2'>
          <div className='relative'>
            <Search className='pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground' />
            <Label htmlFor='conversation-search' className='sr-only'>
              Search conversations
            </Label>
            <Input
              id='conversation-search'
              type='search'
              placeholder='Search number or name'
              autoComplete='off'
              maxLength={MAX_SEARCH_LENGTH}
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              // The custom clear button replaces the browser's own
              className='h-9 pl-9 pr-9 [&::-webkit-search-cancel-button]:appearance-none'
            />
            {searchInput && (
              <Button
                type='button'
                variant='ghost'
                size='icon'
                className='absolute right-1 top-1/2 h-7 w-7 -translate-y-1/2'
                onClick={() => setSearchInput('')}
                aria-label='Clear search'
              >
                <X className='h-4 w-4' />
              </Button>
            )}
          </div>
          {devices.length > 1 && (
            <DeviceFilter devices={devices} value={deviceIds} onChange={setDeviceIds} />
          )}
        </div>
        <div className='min-h-0 flex-1 md:overflow-y-auto'>
          <ConversationList
            conversations={conversations}
            status={list.status}
            errorMessage={list.error?.message}
            onRetry={() => void list.refetch()}
            hasMore={Boolean(list.hasNextPage)}
            isLoadingMore={list.isFetchingNextPage}
            onLoadMore={() => void list.fetchNextPage()}
            selected={contact}
            onSelect={openConversation}
            search={search}
            onClearSearch={() => {
              setSearchInput('')
              setSearch('')
            }}
            filteredByDevice={deviceIds.length > 0}
            onShowAllDevices={() => setDeviceIds([])}
          />
        </div>
      </aside>

      <section
        className={cn(
          'min-h-0 flex-col bg-background',
          contact
            ? 'fixed inset-x-0 bottom-0 top-14 z-[45] flex md:static md:z-auto'
            : 'hidden md:flex'
        )}
        aria-label={contact ? `Conversation with ${contact}` : 'Conversation'}
      >
        {contact ? (
          <ConversationThread
            key={contact}
            contact={contact}
            devices={devices}
            onBack={closeConversation}
          />
        ) : (
          <div className='flex flex-1 items-center justify-center p-6'>
            <EmptyState
              icon={MessagesSquare}
              title='Select a conversation'
              hint='Pick a contact on the left to read and reply.'
            />
          </div>
        )}
      </section>
    </div>
  )
}
