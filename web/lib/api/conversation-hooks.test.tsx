import { describe, expect, it } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { QueryClient } from '@tanstack/react-query'
import { http, HttpResponse } from 'msw'
import { TestProviders } from '@/test/render'
import { API_BASE_URL } from '@/test/fixtures'
import { server } from '@/test/msw/server'
import { ApiEndpoints } from '@/config/api'
import {
  useConversations,
  useConversationThread,
  useMarkConversationRead,
} from './hooks'
import { queryKeys } from './query-keys'
import type { Conversation } from './types'

const url = (path: string) => `${API_BASE_URL}${path}`

const row = (contact: string, unread: boolean): Conversation => ({
  contact,
  lastMessage: {
    id: `id-${contact}`,
    message: 'Hi',
    direction: 'received',
    status: 'received',
    createdAt: '2026-12-14T10:00:00.000Z',
    deviceId: 'd1',
  },
  unread,
})

const makeClient = () =>
  new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })

describe('conversation hooks', () => {
  it('useConversations follows nextCursor and sends the filters', async () => {
    const seen: URLSearchParams[] = []
    server.use(
      http.get(url(ApiEndpoints.gateway.getConversations()), ({ request }) => {
        const params = new URL(request.url).searchParams
        seen.push(params)
        return params.get('cursor')
          ? HttpResponse.json({ data: [row('+15555550102', false)], nextCursor: null, hasMore: false })
          : HttpResponse.json({ data: [row('+15555550101', true)], nextCursor: 'c1', hasMore: true })
      })
    )
    const queryClient = makeClient()
    const { result } = renderHook(() => useConversations(['b', 'a'], 'bank'), {
      wrapper: ({ children }) => <TestProviders queryClient={queryClient}>{children}</TestProviders>,
    })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(result.current.hasNextPage).toBe(true)
    expect(seen[0].get('deviceIds')).toBe('a,b')
    expect(seen[0].get('search')).toBe('bank')
    expect(seen[0].get('limit')).toBe('30')

    await act(() => result.current.fetchNextPage())
    await waitFor(() => expect(result.current.data?.pages).toHaveLength(2))
    expect(seen[1].get('cursor')).toBe('c1')
    expect(result.current.hasNextPage).toBe(false)
  })

  it('useConversationThread asks for one contact and walks back by cursor', async () => {
    const seen: URLSearchParams[] = []
    server.use(
      http.get(url(ApiEndpoints.gateway.getMessages()), ({ request }) => {
        const params = new URL(request.url).searchParams
        seen.push(params)
        return HttpResponse.json({
          data: [{ _id: params.get('cursor') ? 'old' : 'new' }],
          meta: params.get('cursor')
            ? { nextCursor: null, hasMore: false }
            : { nextCursor: 'm1', hasMore: true },
        })
      })
    )
    const queryClient = makeClient()
    const { result } = renderHook(() => useConversationThread('+15555550101'), {
      wrapper: ({ children }) => <TestProviders queryClient={queryClient}>{children}</TestProviders>,
    })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(seen[0].get('contact')).toBe('+15555550101')
    expect(result.current.hasNextPage).toBe(true)
    expect(result.current.data?.pages).toHaveLength(1)
    await act(() => result.current.fetchNextPage())
    await waitFor(() => expect(result.current.data?.pages).toHaveLength(2))
    expect(seen[1].get('cursor')).toBe('m1')
  })

  it('useConversationThread waits for a contact', () => {
    const { result } = renderHook(() => useConversationThread(null), { wrapper: TestProviders })
    expect(result.current.fetchStatus).toBe('idle')
  })

  it('useMarkConversationRead clears the dot in cached lists and refreshes the count', async () => {
    let body: unknown
    server.use(
      http.post(url(ApiEndpoints.gateway.markConversationRead()), async ({ request }) => {
        body = await request.json()
        return new HttpResponse(null, { status: 204 })
      })
    )
    const queryClient = makeClient()
    const listKey = queryKeys.conversations('all', '')
    queryClient.setQueryData(listKey, {
      pages: [{ data: [row('+15555550101', true), row('+15555550102', true)], nextCursor: null, hasMore: false }],
      pageParams: [''],
    })
    queryClient.setQueryData(queryKeys.conversationUnreadCount, { count: 2 })

    const { result } = renderHook(() => useMarkConversationRead(), {
      wrapper: ({ children }) => <TestProviders queryClient={queryClient}>{children}</TestProviders>,
    })
    await act(() =>
      result.current.mutateAsync({ contact: '+15555550101', readAt: '2026-12-14T10:00:00.000Z' })
    )

    expect(body).toEqual({ contact: '+15555550101', readAt: '2026-12-14T10:00:00.000Z' })
    const cached = queryClient.getQueryData<{ pages: { data: Conversation[] }[] }>(listKey)
    expect(cached?.pages[0].data.map((c) => c.unread)).toEqual([false, true])
    expect(queryClient.getQueryState(queryKeys.conversationUnreadCount)?.isInvalidated).toBe(true)
  })

  it('useMarkConversationRead keeps the dot when a newer message came in', async () => {
    server.use(
      http.post(url(ApiEndpoints.gateway.markConversationRead()), () =>
        new HttpResponse(null, { status: 204 })
      )
    )
    const queryClient = makeClient()
    const listKey = queryKeys.conversations('all', '')
    queryClient.setQueryData(listKey, {
      pages: [{ data: [row('+15555550101', true)], nextCursor: null, hasMore: false }],
      pageParams: [''],
    })
    const { result } = renderHook(() => useMarkConversationRead(), {
      wrapper: ({ children }) => <TestProviders queryClient={queryClient}>{children}</TestProviders>,
    })
    await act(() =>
      result.current.mutateAsync({ contact: '+15555550101', readAt: '2026-12-14T09:59:00.000Z' })
    )
    const cached = queryClient.getQueryData<{ pages: { data: Conversation[] }[] }>(listKey)
    expect(cached?.pages[0].data[0].unread).toBe(true)
  })

  it('useConversationThread polls its newest page and merges a new message', async () => {
    let newestPage = [{ _id: 'm2' }, { _id: 'm1' }]
    server.use(
      http.get(url(ApiEndpoints.gateway.getMessages()), () =>
        HttpResponse.json({ data: newestPage, meta: { nextCursor: null, hasMore: false } })
      )
    )
    const queryClient = makeClient()
    const { result } = renderHook(() => useConversationThread('+15555550101'), {
      wrapper: ({ children }) => <TestProviders queryClient={queryClient}>{children}</TestProviders>,
    })
    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    const newestKey = queryKeys.newestPage(queryKeys.conversationThread('+15555550101'))
    await waitFor(() => expect(queryClient.getQueryData(newestKey)).toBeDefined())
    newestPage = [{ _id: 'm3' }, ...newestPage]
    await act(() => queryClient.refetchQueries({ queryKey: newestKey }))
    await waitFor(() =>
      expect(
        (result.current.data?.pages[0].data as Array<{ _id: string }>).map((m) => m._id)
      ).toEqual(['m3', 'm2', 'm1'])
    )
  })

  describe('newest page poll', () => {
    // A list endpoint whose first page can change between requests
    let first: Conversation[]
    let seen: URLSearchParams[]
    const firstPageRequests = () => seen.filter((p) => !p.get('cursor')).length
    const cursorRequests = () => seen.filter((p) => p.get('cursor')).length
    const listKey = queryKeys.conversations('all', '')

    const setup = async (pages: number) => {
      first = [row('+15555550101', false)]
      seen = []
      server.use(
        http.get(url(ApiEndpoints.gateway.getConversations()), ({ request }) => {
          const params = new URL(request.url).searchParams
          seen.push(params)
          return params.get('cursor')
            ? HttpResponse.json({ data: [row('+15555550109', false)], nextCursor: null, hasMore: false })
            : HttpResponse.json({ data: first, nextCursor: 'c1', hasMore: true })
        })
      )
      const queryClient = makeClient()
      const { result } = renderHook(() => useConversations([], ''), {
        wrapper: ({ children }) => <TestProviders queryClient={queryClient}>{children}</TestProviders>,
      })
      await waitFor(() => expect(result.current.isSuccess).toBe(true))
      if (pages > 1) {
        await act(() => result.current.fetchNextPage())
        await waitFor(() => expect(result.current.data?.pages).toHaveLength(2))
      }
      // The poll starts from the page the list loaded, without a request
      await waitFor(() =>
        expect(queryClient.getQueryData(queryKeys.newestPage(listKey))).toBeDefined()
      )
      expect(firstPageRequests()).toBe(1)
      const poll = () =>
        act(() => queryClient.refetchQueries({ queryKey: queryKeys.newestPage(listKey) }))
      return { result, poll }
    }

    it('merges a changed newest page and reloads the other pages once', async () => {
      const { result, poll } = await setup(2)
      first = [row('+15555550199', true), row('+15555550101', false)]
      await poll()
      await waitFor(() =>
        expect(result.current.data?.pages[0].data.map((c) => c.contact)).toEqual([
          '+15555550199',
          '+15555550101',
        ])
      )
      // The poll and one reload of both pages
      await waitFor(() => expect(cursorRequests()).toBe(2))
      expect(firstPageRequests()).toBe(3)
      expect(result.current.data?.pages).toHaveLength(2)
    })

    it('sends one request per poll while nothing changes', async () => {
      const { poll } = await setup(2)
      await poll()
      await poll()
      expect(firstPageRequests()).toBe(3)
      expect(cursorRequests()).toBe(1)
    })

    it('merges into a single loaded page without another request', async () => {
      const { result, poll } = await setup(1)
      first = [row('+15555550101', true)]
      await poll()
      await waitFor(() => expect(result.current.data?.pages[0].data[0].unread).toBe(true))
      expect(firstPageRequests()).toBe(2)
      expect(cursorRequests()).toBe(0)
    })
  })
})
