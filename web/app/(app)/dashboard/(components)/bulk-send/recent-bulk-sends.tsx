'use client'

import Link from 'next/link'
import { formatDistanceToNow } from 'date-fns'
import { Button } from '@/components/ui/button'
import JobActions from './job-actions'
import {
  STATUS_LABEL,
  historyLink,
  useRecentBulkJobs,
  waitingCount,
  type BulkJob,
} from './use-bulk-jobs'

export function progressText(job: BulkJob) {
  const parts = [`${job.sentCount.toLocaleString()} sent`]
  if (job.deliveredCount > 0) parts.push(`${job.deliveredCount.toLocaleString()} delivered`)
  if (job.failedCount > 0) parts.push(`${job.failedCount.toLocaleString()} failed`)
  if (job.cancelledCount > 0) parts.push(`${job.cancelledCount.toLocaleString()} cancelled`)
  if (job.status === 'paused') parts.push(`${waitingCount(job).toLocaleString()} waiting`)
  if ((job.status === 'cancelled' || job.status === 'failed') && job.queuedCount > 0) {
    parts.push(`${job.queuedCount.toLocaleString()} with the device`)
  }
  return `${parts.join(', ')} of ${job.validRows.toLocaleString()}`
}

/** The last 10 bulk sends with their progress. Hidden until there is one. */
export default function RecentBulkSends() {
  const { data: jobs, isError, refetch } = useRecentBulkJobs()

  if (isError) {
    return (
      <div className='flex items-center gap-2 text-sm text-muted-foreground'>
        Recent bulk sends could not be loaded.
        <Button variant='link' size='sm' className='h-auto p-0' onClick={() => refetch()}>
          Try again
        </Button>
      </div>
    )
  }
  if (!jobs || jobs.length === 0) return null

  return (
    <section className='frame rounded-lg border border-border bg-card' aria-labelledby='recent-bulk-sends'>
      <h2 id='recent-bulk-sends' className='border-b border-border px-4 py-3 text-sm font-semibold'>
        Recent bulk sends
      </h2>
      <ul className='divide-y divide-border'>
        {jobs.map((job) => (
          <li key={job.id} className='flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between'>
            <div className='min-w-0'>
              <p className='text-sm'>
                <span className='font-medium'>{STATUS_LABEL[job.status]}</span>
                <span className='text-muted-foreground'>
                  {' '}
                  · {formatDistanceToNow(new Date(job.createdAt), { addSuffix: true })}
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
      <div className='border-t border-border px-4 py-2'>
        <Button asChild variant='link' size='sm' className='h-auto px-0'>
          <Link href='/dashboard/messaging/bulk/history'>View all</Link>
        </Button>
      </div>
    </section>
  )
}
