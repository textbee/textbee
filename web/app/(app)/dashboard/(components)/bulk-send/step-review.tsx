'use client'

import { AlertCircle, Clock, Send } from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { RateLimitError } from '@/components/shared/rate-limit-error'
import { formatError } from '@/lib/utils/errorHandler'
import { formatDeviceName } from '@/lib/utils'
import StepShell from './step-shell'
import { formatSendDuration } from './bulk-csv'
import { REASON_LABEL } from './constants'
import type { BulkSendState } from './use-bulk-send'

export default function ReviewStep({ bulk }: { bulk: BulkSendState }) {
  const {
    plan,
    hasFile,
    selectedDevice,
    composed,
    sendBulk,
    isSending,
    sendError,
    recipientCount,
    estimatedSendMs,
    overWarnThreshold,
    simIdInvalid,
    uploadProgress,
    stoppedUpload,
  } = bulk
  const { summary: parts, done: partsDone } = bulk.partsState
  // A failed row upload resumes where it stopped
  const resumable = stoppedUpload && !stoppedUpload.rowsDone
  const progressPercent = uploadProgress?.total
    ? Math.round((uploadProgress.sent / uploadProgress.total) * 100)
    : 0

  return (
    <>
      {/* 4. Review and send */}
      <StepShell
        step={4}
        title='Review and send'
        description='Nothing is sent until you confirm'
        locked={!composed}
      >
        <div className='rounded-lg border border-border bg-muted/30 p-3 text-sm'>
          {plan.valid.length > 0 ? (
            <p>
              Sending{' '}
              <strong>{plan.valid.length.toLocaleString()} messages</strong>{' '}
              from{' '}
              <strong>
                {selectedDevice
                  ? formatDeviceName(selectedDevice)
                  : 'your device'}
              </strong>
              .
              {!partsDone && parts.recipients > 0 && (
                <span className='text-muted-foreground'> Checking SMS parts...</span>
              )}
              {partsDone && parts.totalParts > parts.recipients && (
                <>
                  {' '}
                  That is about{' '}
                  <strong>{parts.totalParts.toLocaleString()} SMS parts</strong>{' '}
                  in total. Your carrier may charge each part as one SMS.
                </>
              )}
            </p>
          ) : (
            <p className='text-muted-foreground'>
              {hasFile
                ? 'No usable phone numbers yet. Check the phone column in step 2.'
                : 'No recipients yet. Upload your file in step 1.'}
            </p>
          )}
          {plan.excluded.length > 0 && (
            <details className='mt-2'>
              <summary className='cursor-pointer text-xs text-muted-foreground hover:text-foreground'>
                {plan.excluded.length} row
                {plan.excluded.length === 1 ? '' : 's'} skipped
              </summary>
              <ul className='mt-2 space-y-1 text-xs text-muted-foreground'>
                {plan.excluded.slice(0, 10).map((row) => (
                  <li key={`${row.rowNumber}-${row.reason}`}>
                    Row {row.rowNumber}
                    {row.raw ? ` ("${row.raw}")` : ''}:{' '}
                    {REASON_LABEL[row.reason]}
                  </li>
                ))}
                {plan.excluded.length > 10 && (
                  <li>and {plan.excluded.length - 10} more</li>
                )}
              </ul>
            </details>
          )}
        </div>

        {/* Product physics, not a limit: the phone is the bottleneck, so a
            large batch is quoted in time before it is started. Advisory only,
            the send is never blocked. */}
        {overWarnThreshold && (
          <Alert>
            <Clock className='h-4 w-4' />
            <AlertTitle>This is a large send</AlertTitle>
            <AlertDescription>
              Your phone sends these one at a time, so{' '}
              {recipientCount.toLocaleString()} messages will take{' '}
              {formatSendDuration(estimatedSendMs)} to go out. Keep the phone
              awake, on power, and on a stable connection until it finishes. You
              can watch progress on the messages page.
            </AlertDescription>
          </Alert>
        )}

        {sendError &&
          (() => {
            const formatted = formatError(sendError)
            if (formatted.isRateLimit) {
              return (
                <RateLimitError
                  errorData={formatted.rateLimitData}
                  variant='alert'
                />
              )
            }
            return (
              <Alert variant='destructive'>
                <AlertCircle className='h-4 w-4' />
                <AlertTitle>
                  {resumable ? 'The upload stopped' : 'Could not send'}
                </AlertTitle>
                <AlertDescription>
                  {resumable &&
                    `${stoppedUpload.sent.toLocaleString()} of ${stoppedUpload.total.toLocaleString()} rows are uploaded. Retry to upload the rest. `}
                  {formatted.message}
                </AlertDescription>
              </Alert>
            )
          })()}

        {simIdInvalid && (
          <p className='text-sm text-destructive'>
            Fix the SIM subscription ID in step 2 before you send.
          </p>
        )}

        {uploadProgress && (
          <div className='space-y-1.5'>
            <div
              className='h-1.5 overflow-hidden rounded-full bg-muted'
              role='progressbar'
              aria-label='Upload progress'
              aria-valuenow={progressPercent}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div
                className='h-full bg-primary transition-[width]'
                style={{ width: `${progressPercent}%` }}
              />
            </div>
            <p className='text-xs text-muted-foreground'>
              Uploaded {uploadProgress.sent.toLocaleString()} of{' '}
              {uploadProgress.total.toLocaleString()} rows
            </p>
          </div>
        )}

        <Button
          className='w-full'
          disabled={!composed || isSending || plan.valid.length === 0 || simIdInvalid}
          onClick={() => sendBulk()}
        >
          {isSending ? (
            <>
              <Spinner size='sm' className='mr-2 text-primary-foreground' />
              Sending...
            </>
          ) : resumable ? (
            'Retry upload'
          ) : (
            <>
              <Send className='mr-2 h-4 w-4' />
              Send {plan.valid.length.toLocaleString()} message
              {plan.valid.length === 1 ? '' : 's'}
            </>
          )}
        </Button>
      </StepShell>
    </>
  )
}
