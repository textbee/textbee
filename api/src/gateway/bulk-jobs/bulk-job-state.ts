import { HttpException, HttpStatus } from '@nestjs/common'

export const BULK_JOB_STATUSES = [
  'draft',
  'queued',
  'running',
  'paused',
  'completed',
  'cancelled',
  'failed',
] as const
export type BulkJobStatus = (typeof BULK_JOB_STATUSES)[number]

export const FINISHED_STATUSES: readonly BulkJobStatus[] = [
  'completed',
  'cancelled',
  'failed',
]
// Started and not finished: waves may still go out
export const ACTIVE_STATUSES: readonly BulkJobStatus[] = [
  'queued',
  'running',
  'paused',
]

export type BulkJobAction = 'rows' | 'start' | 'pause' | 'resume' | 'cancel'

// The statuses each action may start from
const ALLOWED_FROM: Record<BulkJobAction, readonly BulkJobStatus[]> = {
  rows: ['draft'],
  start: ['draft'],
  pause: ['queued', 'running', 'paused'],
  resume: ['paused'],
  cancel: ['draft', 'queued', 'running', 'paused'],
}

export const BULK_JOB_ERRORS = {
  notFound: 'Job not found',
  notDraft: 'Job is not a draft',
  finished: 'Job is already finished',
  notStarted: 'Job has not started',
  notPaused: 'Job is not paused',
  noValidRows: 'Job has no valid rows',
  rowsChanged: 'Rows were added while the job was starting. Start it again.',
  rowsBusy:
    'Another rows call for this job is still running. Send the rows again when it ends.',
} as const

export function allowedFrom(action: BulkJobAction): readonly BulkJobStatus[] {
  return ALLOWED_FROM[action]
}

export function isFinished(status: string | undefined): boolean {
  return FINISHED_STATUSES.includes(status as BulkJobStatus)
}

/** The 409 an action gets from a job in this status, or null when allowed. */
export function transitionError(
  action: BulkJobAction,
  status: string,
): string | null {
  if (ALLOWED_FROM[action].includes(status as BulkJobStatus)) return null
  if (action === 'rows' || action === 'start') return BULK_JOB_ERRORS.notDraft
  if (isFinished(status)) return BULK_JOB_ERRORS.finished
  if (action === 'pause') return BULK_JOB_ERRORS.notStarted
  return BULK_JOB_ERRORS.notPaused
}

export function assertTransition(action: BulkJobAction, status: string): void {
  const error = transitionError(action, status)
  if (error) throw new HttpException({ message: error }, HttpStatus.CONFLICT)
}
