'use client'

import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import httpBrowserClient from '@/lib/httpBrowserClient'
import { ApiEndpoints } from '@/config/api'
import { invalidateAfterSend } from '@/lib/api'
import { queryKeys } from '@/lib/api/query-keys'

export type BulkJobStatus =
  | 'draft'
  | 'queued'
  | 'running'
  | 'paused'
  | 'completed'
  | 'cancelled'
  | 'failed'

export type BulkJob = {
  id: string
  status: BulkJobStatus
  deviceId?: string
  totalRows: number
  validRows: number
  queuedCount: number
  sentCount: number
  deliveredCount: number
  failedCount: number
  cancelledCount: number
  createdAt: string
  startedAt?: string | null
  pausedAt?: string | null
  completedAt?: string | null
  smsBatchId?: string | null
}

export type BulkJobAction = 'pause' | 'resume' | 'cancel'

export const RECENT_BULK_JOBS = 10
export const BULK_JOB_POLL_MS = 10_000

const FINISHED: BulkJobStatus[] = ['completed', 'cancelled', 'failed']
export const isFinished = (status: BulkJobStatus) => FINISHED.includes(status)

export const STATUS_LABEL: Record<BulkJobStatus, string> = {
  draft: 'Draft',
  queued: 'Queued',
  running: 'Sending',
  paused: 'Paused',
  completed: 'Completed',
  cancelled: 'Cancelled',
  failed: 'Failed',
}

/** The actions a job in this status offers. */
export function actionsFor(status: BulkJobStatus): BulkJobAction[] {
  if (status === 'paused') return ['resume', 'cancel']
  if (status === 'queued' || status === 'running') return ['pause', 'cancel']
  return []
}

export type BulkJobsMeta = {
  page: number
  limit: number
  total: number
  totalPages: number
}

export const BULK_HISTORY_PAGE_SIZE = 20
export const FILTERABLE_STATUSES: BulkJobStatus[] = [
  'queued',
  'running',
  'paused',
  'completed',
  'cancelled',
  'failed',
]

/** Messages no result is known for yet, as one number per status. */
export function waitingCount(job: BulkJob) {
  return Math.max(
    job.queuedCount,
    job.validRows -
      job.sentCount -
      job.deliveredCount -
      job.failedCount -
      job.cancelledCount
  )
}

export type JobCount = { label: string; value: number; hint?: string }

/**
 * The counts to show for a job. A paused job shows the messages still waiting
 * for a resume, and a cancelled or failed job labels the messages the device
 * already holds, as those still go out.
 */
export function jobCounts(job: BulkJob): JobCount[] {
  const counts: JobCount[] = []
  if (job.status === 'paused') {
    counts.push({
      label: 'Waiting',
      value: waitingCount(job),
      hint: 'These messages wait until you resume.',
    })
  } else if (job.status === 'cancelled' || job.status === 'failed') {
    if (job.queuedCount > 0) {
      counts.push({
        label: 'With the device',
        value: job.queuedCount,
        hint: 'The device already has these messages. They still go out.',
      })
    }
  } else {
    counts.push({ label: 'Queued', value: job.queuedCount })
  }
  counts.push(
    { label: 'Sent', value: job.sentCount },
    { label: 'Delivered', value: job.deliveredCount },
    { label: 'Failed', value: job.failedCount }
  )
  if (job.cancelledCount > 0) {
    counts.push({ label: 'Cancelled', value: job.cancelledCount })
  }
  return counts
}

/** Headline for the status panel, following the real status. */
export function jobTitle(status: BulkJobStatus | undefined, accepted: number) {
  const messages = `${accepted.toLocaleString()} message${accepted === 1 ? '' : 's'}`
  switch (status) {
    case 'running':
      return `Sending ${messages}`
    case 'paused':
      return `Paused: ${messages}`
    case 'cancelled':
      return `Cancelled: ${messages}`
    case 'completed':
      return `Completed: ${messages}`
    case 'failed':
      return `Failed: ${messages}`
    default:
      return `${messages} queued`
  }
}

export function historyLink(job: Pick<BulkJob, 'smsBatchId'>) {
  return job.smsBatchId
    ? `/dashboard/messaging/history?batch=${job.smsBatchId}`
    : '/dashboard/messaging/history'
}

export function useRecentBulkJobs() {
  return useQuery({
    queryKey: queryKeys.bulkJobs,
    queryFn: async () => {
      const res = await httpBrowserClient.get(
        ApiEndpoints.gateway.bulkJobs(RECENT_BULK_JOBS)
      )
      return (res.data?.data ?? []) as BulkJob[]
    },
    // Poll only while a job can still change
    refetchInterval: (query) =>
      (query.state.data ?? []).some((job) => !isFinished(job.status))
        ? BULK_JOB_POLL_MS
        : false,
  })
}

export function useBulkJobsPage(page: number, status: string) {
  return useQuery({
    queryKey: queryKeys.bulkJobsPage(page, status),
    queryFn: async () => {
      const res = await httpBrowserClient.get(
        ApiEndpoints.gateway.bulkJobs(BULK_HISTORY_PAGE_SIZE, page, status)
      )
      return {
        jobs: (res.data?.data ?? []) as BulkJob[],
        meta: res.data?.meta as BulkJobsMeta | undefined,
      }
    },
    placeholderData: keepPreviousData,
    refetchInterval: (query) =>
      (query.state.data?.jobs ?? []).some((job) => !isFinished(job.status))
        ? BULK_JOB_POLL_MS
        : false,
  })
}

export function useBulkJob(id: string | null) {
  return useQuery({
    queryKey: queryKeys.bulkJob(id ?? ''),
    enabled: Boolean(id),
    queryFn: async () => {
      const res = await httpBrowserClient.get(ApiEndpoints.gateway.bulkJob(id!))
      return res.data.data as BulkJob
    },
    refetchInterval: (query) =>
      query.state.data && isFinished(query.state.data.status)
        ? false
        : BULK_JOB_POLL_MS,
  })
}

export function useBulkJobAction() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, action }: { id: string; action: BulkJobAction }) => {
      const res = await httpBrowserClient.post(
        ApiEndpoints.gateway.bulkJobAction(id, action)
      )
      return res.data.data as BulkJob
    },
    onSuccess: (job) => {
      queryClient.setQueryData(queryKeys.bulkJob(job.id), job)
      void queryClient.invalidateQueries({ queryKey: queryKeys.bulkJobs })
      // A cancel gives back allowance
      if (job.status === 'cancelled') invalidateAfterSend(queryClient)
    },
  })
}
