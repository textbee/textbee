'use client'

import { CheckCircle2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import JobActions from './job-actions'
import JobCounts from './job-counts'
import { STATUS_LABEL, historyLink, isFinished, useBulkJob } from './use-bulk-jobs'
import type { BulkSendState } from './use-bulk-send'

export default function SuccessPanel({ bulk }: { bulk: BulkSendState }) {
  const { startedJob, resetSend, resetFile, setTemplate } = bulk
  const { data: job, isError, refetch } = useBulkJob(startedJob?.id ?? null)
  const accepted = job?.validRows ?? startedJob?.accepted ?? 0

  const status = job
    ? job.status === 'completed'
      ? 'Every message has a result. Delivery reports can still arrive.'
      : job.status === 'paused'
        ? 'Paused. Messages the device already has still go out.'
        : isFinished(job.status)
          ? `${STATUS_LABEL[job.status]}.`
          : 'The counts update every 10 seconds.'
    : null

  return (
    <div className='frame rounded-lg border border-border bg-card p-6 sm:p-8'>
      <div className='flex items-start gap-3'>
        <div className='w-fit rounded-full bg-success/10 p-2.5'>
          <CheckCircle2 className='h-5 w-5 text-success' />
        </div>
        <div className='min-w-0'>
          <h3 className='text-lg font-semibold'>
            {accepted.toLocaleString()} message{accepted === 1 ? '' : 's'} queued
          </h3>
          {status && <p className='mt-0.5 text-sm text-muted-foreground'>{status}</p>}
        </div>
      </div>

      <div className='mt-5'>
        {job ? (
          <JobCounts job={job} />
        ) : isError ? (
          <div className='flex items-center gap-2 text-sm text-muted-foreground'>
            The progress could not be loaded.
            <Button variant='link' size='sm' className='h-auto p-0' onClick={() => refetch()}>
              Try again
            </Button>
          </div>
        ) : (
          <Skeleton className='h-12 w-full max-w-sm' />
        )}
      </div>

      <div className='mt-5 flex flex-wrap items-center gap-2'>
        {job && <JobActions job={job} />}
        <Button asChild size='sm' variant='outline'>
          <a href={historyLink({ smsBatchId: job?.smsBatchId ?? startedJob?.smsBatchId })}>
            View in history
          </a>
        </Button>
        <Button
          variant='outline'
          size='sm'
          onClick={() => {
            resetSend()
            resetFile()
            setTemplate('')
          }}
        >
          Send another batch
        </Button>
      </div>
    </div>
  )
}
