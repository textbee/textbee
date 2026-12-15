import type { BulkJob } from './use-bulk-jobs'

/** Queued, sent, delivered and failed counts of one bulk send. */
export default function JobCounts({ job }: { job: BulkJob }) {
  const counts = [
    { label: 'Queued', value: job.queuedCount },
    { label: 'Sent', value: job.sentCount },
    { label: 'Delivered', value: job.deliveredCount },
    { label: 'Failed', value: job.failedCount },
    ...(job.cancelledCount > 0
      ? [{ label: 'Cancelled', value: job.cancelledCount }]
      : []),
  ]
  return (
    <dl className='flex flex-wrap gap-x-6 gap-y-2'>
      {counts.map((count) => (
        <div key={count.label}>
          <dt className='text-xs text-muted-foreground'>{count.label}</dt>
          <dd className='text-lg font-semibold tabular-nums'>
            {count.value.toLocaleString()}
          </dd>
        </div>
      ))}
    </dl>
  )
}
