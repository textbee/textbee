'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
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
