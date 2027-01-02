import { describe, expect, it } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { server } from '@/test/msw/server'
import { TestProviders } from '@/test/render'
import { API_BASE_URL } from '@/test/fixtures'
import { ApiEndpoints } from '@/config/api'
import AllBulkSends from './all-bulk-sends'
import SuccessPanel from './success-panel'
import { jobCounts, jobTitle, type BulkJob } from './use-bulk-jobs'
import { progressText } from './recent-bulk-sends'
import type { BulkSendState } from './use-bulk-send'

const url = (path: string) => `${API_BASE_URL}${path.split('?')[0]}`

const job = (fields: Partial<BulkJob> = {}): BulkJob => ({
  id: 'job-1',
  status: 'completed',
  totalRows: 300,
  validRows: 300,
  queuedCount: 0,
  sentCount: 300,
  deliveredCount: 0,
  failedCount: 0,
  cancelledCount: 0,
  createdAt: new Date().toISOString(),
  smsBatchId: '0123456789abcdef01234567',
  ...fields,
})

const meta = (page: number, totalPages: number, total: number) => ({
  page,
  limit: 20,
  total,
  totalPages,
})

describe('status panel wording', () => {
  it('titles follow the status', () => {
    expect(jobTitle(undefined, 300)).toBe('300 messages queued')
    expect(jobTitle('queued', 1)).toBe('1 message queued')
    expect(jobTitle('running', 300)).toBe('Sending 300 messages')
    expect(jobTitle('paused', 300)).toBe('Paused: 300 messages')
    expect(jobTitle('cancelled', 300)).toBe('Cancelled: 300 messages')
    expect(jobTitle('completed', 300)).toBe('Completed: 300 messages')
    expect(jobTitle('failed', 300)).toBe('Failed: 300 messages')
  })

  it('a paused job shows what waits, not a queued 0', () => {
    const counts = jobCounts(
      job({ status: 'paused', queuedCount: 300, sentCount: 0, validRows: 300 })
    )
    expect(counts[0]).toMatchObject({ label: 'Waiting', value: 300 })
    expect(counts.find((c) => c.label === 'Queued')).toBeUndefined()
  })

  it('a cancelled job labels messages the device holds', () => {
    const counts = jobCounts(
      job({ status: 'cancelled', queuedCount: 50, sentCount: 0, cancelledCount: 250 })
    )
    expect(counts[0]).toMatchObject({ label: 'With the device', value: 50 })
    expect(counts[0].hint).toMatch(/may still go out/)
  })

  it('a failed job words it the same way', () => {
    const counts = jobCounts(job({ status: 'failed', queuedCount: 5, sentCount: 0 }))
    expect(counts[0].hint).toMatch(/may still go out/)
  })

  it('a cancelled job with nothing on the device shows no such count', () => {
    expect(
      jobCounts(job({ status: 'cancelled', cancelledCount: 300, sentCount: 0 })).map((c) => c.label)
    ).not.toContain('With the device')
  })

  it('list rows use the same words', () => {
    expect(progressText(job({ status: 'paused', sentCount: 100, queuedCount: 200, validRows: 300 }))).toBe(
      '100 sent, 200 waiting of 300'
    )
    expect(
      progressText(job({ status: 'cancelled', queuedCount: 50, sentCount: 0, cancelledCount: 250 }))
    ).toBe('0 sent, 250 cancelled, 50 with the device of 300')
  })

  it('the panel shows the real status once the job loads', async () => {
    server.use(
      http.get(url(ApiEndpoints.gateway.bulkJob('job-1')), () =>
        HttpResponse.json({ data: job({ status: 'paused', queuedCount: 300, sentCount: 0 }) })
      )
    )
    const bulk = {
      startedJob: { id: 'job-1', accepted: 300 },
      resetSend: () => {},
      resetFile: () => {},
      setTemplate: () => {},
    } as unknown as BulkSendState
    render(
      <TestProviders>
        <SuccessPanel bulk={bulk} />
      </TestProviders>
    )
    expect(await screen.findByText('Paused: 300 messages')).toBeInTheDocument()
    expect(screen.getByText('Waiting')).toBeInTheDocument()
  })
})

describe('AllBulkSends', () => {
  it('shows a next step when there are no bulk sends', async () => {
    server.use(
      http.get(url(ApiEndpoints.gateway.bulkJobs()), () =>
        HttpResponse.json({ data: [], meta: meta(1, 0, 0) })
      )
    )
    render(
      <TestProviders>
        <AllBulkSends />
      </TestProviders>
    )
    expect(await screen.findByText('You have no bulk sends yet.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Start a bulk send' })).toHaveAttribute(
      'href',
      '/dashboard/messaging/bulk'
    )
  })

  it('offers a retry on error', async () => {
    let fail = true
    server.use(
      http.get(url(ApiEndpoints.gateway.bulkJobs()), () =>
        fail
          ? HttpResponse.json({ message: 'x' }, { status: 500 })
          : HttpResponse.json({ data: [job()], meta: meta(1, 1, 1) })
      )
    )
    render(
      <TestProviders>
        <AllBulkSends />
      </TestProviders>
    )
    const retry = await screen.findByRole('button', { name: 'Try again' })
    fail = false
    await userEvent.click(retry)
    expect(await screen.findByText('Completed')).toBeInTheDocument()
  })

  it('pages forward, reaches the last page and filters by status', async () => {
    const seen: string[] = []
    server.use(
      http.get(url(ApiEndpoints.gateway.bulkJobs()), ({ request }) => {
        const q = new URL(request.url).searchParams
        seen.push(`${q.get('page') ?? '1'}:${q.get('status') ?? ''}`)
        if (q.get('status') === 'paused') {
          return HttpResponse.json({ data: [], meta: meta(1, 0, 0) })
        }
        const page = Number(q.get('page') ?? 1)
        return HttpResponse.json({
          data: [job({ id: `job-${page}` })],
          meta: meta(page, 2, 21),
        })
      })
    )
    render(
      <TestProviders>
        <AllBulkSends />
      </TestProviders>
    )
    expect(await screen.findByText(/Page 1 of 2/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled()

    await userEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(await screen.findByText(/Page 2 of 2/)).toBeInTheDocument()
    expect(screen.getByText(/This is the last page/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled()
    expect(seen).toContain('2:')

    await userEvent.click(screen.getByRole('combobox', { name: 'Filter by status' }))
    await userEvent.click(await screen.findByRole('option', { name: 'Paused' }))
    expect(await screen.findByText('No paused bulk sends.')).toBeInTheDocument()
    await waitFor(() => expect(seen).toContain('1:paused'))
    await userEvent.click(screen.getByRole('button', { name: 'Show all statuses' }))
    expect(await screen.findByText(/Page 1 of 2/)).toBeInTheDocument()
  })

  it('moves to the last page when the current page is gone', async () => {
    let jobsLeft = 21
    server.use(
      http.get(url(ApiEndpoints.gateway.bulkJobs()), ({ request }) => {
        const page = Number(new URL(request.url).searchParams.get('page') ?? 1)
        const totalPages = Math.ceil(jobsLeft / 20)
        return HttpResponse.json({
          data: page <= totalPages ? [job({ id: `job-${page}` })] : [],
          meta: meta(page, totalPages, jobsLeft),
        })
      })
    )
    render(
      <TestProviders>
        <AllBulkSends />
      </TestProviders>
    )
    await screen.findByText(/Page 1 of 2/)
    // The second page disappears before the user opens it
    jobsLeft = 20
    await userEvent.click(screen.getByRole('button', { name: 'Next' }))
    await screen.findByText(/Page 1 of 1/)
    expect(screen.queryByText(/There is nothing on this page/)).toBeNull()
    expect(screen.getByText('Completed')).toBeInTheDocument()
  })
})
