import { describe, expect, it } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { server } from '@/test/msw/server'
import { TestProviders } from '@/test/render'
import { API_BASE_URL } from '@/test/fixtures'
import { ApiEndpoints } from '@/config/api'
import RecentBulkSends from './recent-bulk-sends'
import { actionsFor, historyLink, type BulkJob } from './use-bulk-jobs'

const url = (path: string) => `${API_BASE_URL}${path.split('?')[0]}`

const job = (fields: Partial<BulkJob> = {}): BulkJob => ({
  id: 'job-1',
  status: 'running',
  totalRows: 12,
  validRows: 10,
  queuedCount: 6,
  sentCount: 3,
  deliveredCount: 1,
  failedCount: 0,
  cancelledCount: 0,
  createdAt: new Date().toISOString(),
  smsBatchId: '0123456789abcdef01234567',
  ...fields,
})

describe('bulk job actions', () => {
  it.each([
    ['queued', ['pause', 'cancel']],
    ['running', ['pause', 'cancel']],
    ['paused', ['resume', 'cancel']],
    ['completed', []],
    ['cancelled', []],
    ['failed', []],
  ] as const)('a %s job offers %j', (status, actions) => {
    expect(actionsFor(status)).toEqual(actions)
  })

  it('links to the history of the batch', () => {
    expect(historyLink(job())).toBe(
      '/dashboard/messaging/history?batch=0123456789abcdef01234567'
    )
  })
})

describe('RecentBulkSends', () => {
  it('shows nothing before the first bulk send', async () => {
    server.use(http.get(url(ApiEndpoints.gateway.bulkJobs()), () => HttpResponse.json({ data: [] })))
    const { container } = render(
      <TestProviders>
        <RecentBulkSends />
      </TestProviders>
    )
    await waitFor(() => expect(container).toBeEmptyDOMElement())
  })

  it('lists sends with progress and pauses one', async () => {
    let paused = false
    server.use(
      http.get(url(ApiEndpoints.gateway.bulkJobs()), () =>
        HttpResponse.json({ data: [job({ status: paused ? 'paused' : 'running' })] })
      ),
      http.post(url(ApiEndpoints.gateway.bulkJobAction('job-1', 'pause')), () => {
        paused = true
        return HttpResponse.json({ data: job({ status: 'paused' }) })
      })
    )
    render(
      <TestProviders>
        <RecentBulkSends />
      </TestProviders>
    )

    expect(await screen.findByText('Recent bulk sends')).toBeInTheDocument()
    expect(screen.getByText('3 sent, 1 delivered of 10')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'View' })).toHaveAttribute(
      'href',
      '/dashboard/messaging/history?batch=0123456789abcdef01234567'
    )

    await userEvent.click(screen.getByRole('button', { name: 'Pause' }))
    expect(await screen.findByRole('button', { name: 'Resume' })).toBeInTheDocument()
    expect(screen.getByText('Paused')).toBeInTheDocument()
  })

  it('asks before it cancels', async () => {
    let cancelled = false
    server.use(
      http.get(url(ApiEndpoints.gateway.bulkJobs()), () =>
        HttpResponse.json({ data: [job({ status: cancelled ? 'cancelled' : 'running' })] })
      ),
      http.post(url(ApiEndpoints.gateway.bulkJobAction('job-1', 'cancel')), () => {
        cancelled = true
        return HttpResponse.json({ data: job({ status: 'cancelled', cancelledCount: 6 }) })
      })
    )
    render(
      <TestProviders>
        <RecentBulkSends />
      </TestProviders>
    )

    await userEvent.click(await screen.findByRole('button', { name: 'Cancel send' }))
    expect(cancelled).toBe(false)
    expect(screen.getByText('Cancel this bulk send?')).toBeInTheDocument()
    await userEvent.click(screen.getAllByRole('button', { name: 'Cancel send' }).at(-1)!)

    await waitFor(() => expect(screen.getByText('Cancelled')).toBeInTheDocument())
    expect(cancelled).toBe(true)
    expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull()
  })
})

describe('RecentBulkSends view all', () => {
  it('links to the full list', async () => {
    server.use(
      http.get(url(ApiEndpoints.gateway.bulkJobs()), () => HttpResponse.json({ data: [job()] }))
    )
    render(
      <TestProviders>
        <RecentBulkSends />
      </TestProviders>
    )
    expect(await screen.findByRole('link', { name: 'View all' })).toHaveAttribute(
      'href',
      '/dashboard/messaging/bulk/history'
    )
  })
})
