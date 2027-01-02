import { jobCounts, type BulkJob } from './use-bulk-jobs'

/** Counts of one bulk send, worded for its status. */
export default function JobCounts({ job }: { job: BulkJob }) {
  const counts = jobCounts(job)
  const hints = counts.filter((count) => count.hint && count.value > 0)
  return (
    <>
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
      {hints.map((count) => (
        <p key={count.label} className='mt-2 text-xs text-muted-foreground'>
          {count.label}: {count.hint}
        </p>
      ))}
    </>
  )
}
