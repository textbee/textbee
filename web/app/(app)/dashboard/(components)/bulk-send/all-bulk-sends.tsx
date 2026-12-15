'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { formatDistanceToNow } from 'date-fns'
import { ChevronLeft } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useDevices } from '@/lib/api'
import { formatDeviceName } from '@/lib/utils'
import JobActions from './job-actions'
import { progressText } from './recent-bulk-sends'
import {
  FILTERABLE_STATUSES,
  STATUS_LABEL,
  historyLink,
  useBulkJobsPage,
} from './use-bulk-jobs'

const ALL = 'all'

/** Every past bulk send, one page at a time, with a status filter. */
export default function AllBulkSends() {
  const [page, setPage] = useState(1)
  const [status, setStatus] = useState(ALL)
  const { data, isPending, isError, isFetching, refetch } = useBulkJobsPage(
    page,
    status === ALL ? '' : status
  )
  const { data: devices } = useDevices()
  const deviceName = (id?: string) => {
    const device = devices?.find((d) => d._id === id)
    return device ? formatDeviceName(device) : null
  }

  const jobs = data?.jobs ?? []
  const totalPages = data?.meta?.totalPages ?? 1
  const total = data?.meta?.total ?? jobs.length
  const filtered = status !== ALL
  // After a resume or cancel the last page can vanish: go to the new last page
  const pastLastPage = Boolean(data?.meta) && page > totalPages && totalPages >= 1
  useEffect(() => {
    if (pastLastPage) setPage(totalPages)
  }, [pastLastPage, totalPages])

  return (
    <section className='space-y-4' aria-labelledby='all-bulk-sends'>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <div className='space-y-1'>
          <Button asChild variant='link' size='sm' className='h-auto p-0'>
            <Link href='/dashboard/messaging/bulk'>
              <ChevronLeft className='mr-1 h-3.5 w-3.5' />
              Back to Bulk Send
            </Link>
          </Button>
          <h2 id='all-bulk-sends' className='text-lg font-semibold'>
            All bulk sends
          </h2>
        </div>
        <Select
          value={status}
          onValueChange={(value) => {
            setStatus(value)
            setPage(1)
          }}
        >
          <SelectTrigger className='w-44' aria-label='Filter by status'>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All statuses</SelectItem>
            {FILTERABLE_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {STATUS_LABEL[s]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className='frame rounded-lg border border-border bg-card'>
        {isPending || pastLastPage ? (
          <div className='space-y-3 p-4' aria-label='Loading bulk sends'>
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className='h-10 w-full' />
            ))}
          </div>
        ) : isError ? (
          <div className='flex items-center gap-2 p-4 text-sm text-muted-foreground'>
            Bulk sends could not be loaded.
            <Button variant='link' size='sm' className='h-auto p-0' onClick={() => refetch()}>
              Try again
            </Button>
          </div>
        ) : jobs.length === 0 ? (
          <div className='space-y-2 p-6 text-sm text-muted-foreground'>
            {filtered ? (
              <>
                <p>No {STATUS_LABEL[status as keyof typeof STATUS_LABEL].toLowerCase()} bulk sends.</p>
                <Button variant='outline' size='sm' onClick={() => {
                    setStatus(ALL)
                    setPage(1)
                  }}>
                  Show all statuses
                </Button>
              </>
            ) : page > 1 ? (
              <>
                <p>There is nothing on this page.</p>
                <Button variant='outline' size='sm' onClick={() => setPage(1)}>
                  Go to the first page
                </Button>
              </>
            ) : (
              <>
                <p>You have no bulk sends yet.</p>
                <Button asChild size='sm'>
                  <Link href='/dashboard/messaging/bulk'>Start a bulk send</Link>
                </Button>
              </>
            )}
          </div>
        ) : (
          <ul className='divide-y divide-border'>
            {jobs.map((job) => (
              <li
                key={job.id}
                className='flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between'
              >
                <div className='min-w-0'>
                  <p className='text-sm'>
                    <span className='font-medium'>{STATUS_LABEL[job.status]}</span>
                    <span className='text-muted-foreground'>
                      {' '}
                      · {formatDistanceToNow(new Date(job.createdAt), { addSuffix: true })}
                      {deviceName(job.deviceId) ? ` · ${deviceName(job.deviceId)}` : ''}
                    </span>
                  </p>
                  <p className='text-xs text-muted-foreground'>{progressText(job)}</p>
                </div>
                <div className='flex flex-wrap items-center gap-2'>
                  <JobActions job={job} />
                  <Button asChild variant='link' size='sm' className='h-auto px-1'>
                    <a href={historyLink(job)}>View</a>
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {jobs.length > 0 && (
        <div className='flex items-center justify-between gap-2 text-sm'>
          <span className='text-muted-foreground'>
            Page {page.toLocaleString()} of {totalPages.toLocaleString()} ·{' '}
            {total.toLocaleString()} bulk send{total === 1 ? '' : 's'}
            {page >= totalPages && totalPages > 1 ? ' · This is the last page' : ''}
          </span>
          <div className='flex gap-2'>
            <Button
              variant='outline'
              size='sm'
              disabled={page <= 1 || isFetching}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
            >
              Previous
            </Button>
            <Button
              variant='outline'
              size='sm'
              disabled={page >= totalPages || isFetching}
              onClick={() => setPage((p) => p + 1)}
            >
              Next
            </Button>
          </div>
        </div>
      )}
    </section>
  )
}
