import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Conversation } from '@/lib/api'
import ConversationList from './conversation-list'

vi.mock('next/link', () => ({
  default: ({ children, href, ...rest }: any) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}))

const row = (contact: string, over: Partial<Conversation> = {}): Conversation => ({
  contact,
  lastMessage: {
    id: `id-${contact}`,
    message: `Hello from ${contact}`,
    direction: 'received',
    status: 'received',
    createdAt: new Date().toISOString(),
    deviceId: 'd1',
  },
  unread: false,
  ...over,
})

const props = (over: Partial<Parameters<typeof ConversationList>[0]> = {}) => ({
  conversations: [],
  status: 'success' as const,
  onRetry: vi.fn(),
  hasMore: false,
  isLoadingMore: false,
  onLoadMore: vi.fn(),
  selected: null,
  onSelect: vi.fn(),
  search: '',
  onClearSearch: vi.fn(),
  filteredByDevice: false,
  onShowAllDevices: vi.fn(),
  ...over,
})

describe('ConversationList', () => {
  it('shows the empty state with a way to send', () => {
    render(<ConversationList {...props()} />)
    expect(screen.getByText('No conversations yet.')).toBeInTheDocument()
    expect(
      screen.getByText('Send a message or receive one to start a conversation.')
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Send a message' })).toHaveAttribute(
      'href',
      '/dashboard/messaging'
    )
  })

  it('says what the search did not match and clears it', async () => {
    const onClearSearch = vi.fn()
    render(<ConversationList {...props({ search: '555', onClearSearch })} />)
    expect(screen.getByText('No conversations match "555".')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(onClearSearch).toHaveBeenCalled()
  })

  it('offers all devices when the device filter matches nothing', async () => {
    const onShowAllDevices = vi.fn()
    render(<ConversationList {...props({ filteredByDevice: true, onShowAllDevices })} />)
    await userEvent.click(screen.getByRole('button', { name: 'Show all devices' }))
    expect(onShowAllDevices).toHaveBeenCalled()
  })

  it('retries after an error', async () => {
    const onRetry = vi.fn()
    render(<ConversationList {...props({ status: 'error', errorMessage: 'Network Error', onRetry })} />)
    expect(screen.getByText('Could not load conversations.')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(onRetry).toHaveBeenCalled()
  })

  it('marks unread rows, except the one that is open', () => {
    render(
      <ConversationList
        {...props({
          conversations: [
            row('+15555550101', { unread: true }),
            row('+15555550102', { unread: true }),
          ],
          selected: '+15555550102',
        })}
      />
    )
    expect(screen.getAllByText('Unread')).toHaveLength(1)
    expect(screen.getByRole('button', { name: /\+15555550102/ })).toHaveAttribute(
      'aria-current',
      'true'
    )
  })

  it('opens a conversation and loads more rows', async () => {
    const onSelect = vi.fn()
    const onLoadMore = vi.fn()
    render(
      <ConversationList
        {...props({
          conversations: [row('+15555550101')],
          hasMore: true,
          onSelect,
          onLoadMore,
        })}
      />
    )
    await userEvent.click(screen.getByRole('button', { name: /\+15555550101/ }))
    expect(onSelect).toHaveBeenCalledWith('+15555550101')
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }))
    expect(onLoadMore).toHaveBeenCalled()
  })

  it('shows a row without text as No text', () => {
    const empty = row('mybank')
    empty.lastMessage.message = undefined
    render(<ConversationList {...props({ conversations: [empty] })} />)
    expect(screen.getByText('No text')).toBeInTheDocument()
  })
})
