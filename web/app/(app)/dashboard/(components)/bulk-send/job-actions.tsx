'use client'

import { useState } from 'react'
import { Pause, Play, X } from 'lucide-react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { apiErrorMessage } from '@/lib/utils/errorHandler'
import { actionsFor, useBulkJobAction, type BulkJob } from './use-bulk-jobs'

/** Pause, resume and cancel for one bulk send. Cancel asks first. */
export default function JobActions({ job }: { job: BulkJob }) {
  const [confirmCancel, setConfirmCancel] = useState(false)
  const { mutate, isPending, error, variables } = useBulkJobAction()
  const actions = actionsFor(job.status)
  if (actions.length === 0) return null

  const run = (action: 'pause' | 'resume' | 'cancel') =>
    mutate(
      { id: job.id, action },
      { onSuccess: () => setConfirmCancel(false) }
    )

  return (
    <div className='flex flex-wrap items-center gap-2'>
      {actions.includes('pause') && (
        <Button variant='outline' size='sm' disabled={isPending} onClick={() => run('pause')}>
          <Pause className='mr-1.5 h-3.5 w-3.5' />
          {isPending && variables?.action === 'pause' ? 'Pausing...' : 'Pause'}
        </Button>
      )}
      {actions.includes('resume') && (
        <Button variant='outline' size='sm' disabled={isPending} onClick={() => run('resume')}>
          <Play className='mr-1.5 h-3.5 w-3.5' />
          {isPending && variables?.action === 'resume' ? 'Resuming...' : 'Resume'}
        </Button>
      )}
      <Button
        variant='ghost'
        size='sm'
        disabled={isPending}
        onClick={() => setConfirmCancel(true)}
      >
        <X className='mr-1.5 h-3.5 w-3.5' />
        Cancel send
      </Button>
      {error && !confirmCancel && (
        <p className='w-full text-xs text-destructive'>
          {apiErrorMessage(error) ?? 'That did not work. Try again.'}
        </p>
      )}

      <AlertDialog open={confirmCancel} onOpenChange={setConfirmCancel}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Cancel this bulk send?</AlertDialogTitle>
            <AlertDialogDescription>
              Messages not yet sent to the device are cancelled and do not count
              against your plan. Messages the device may already have can still go out.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {error && (
            <p className='text-sm text-destructive'>
              {apiErrorMessage(error) ?? 'That did not work. Try again.'}
            </p>
          )}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isPending}>Keep sending</AlertDialogCancel>
            <AlertDialogAction
              onClick={(event) => {
                event.preventDefault()
                run('cancel')
              }}
              disabled={isPending}
              className='bg-destructive text-destructive-foreground hover:bg-destructive/90'
            >
              {isPending ? 'Cancelling...' : 'Cancel send'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
