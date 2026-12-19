'use client'

import {
  AlertCircle,
  Download,
  FileSpreadsheet,
  Upload,
  X,
} from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Spinner } from '@/components/ui/spinner'
import { cn } from '@/lib/utils'
import StepShell from './step-shell'
import { formatFileSize } from './bulk-csv'
import { FILE_MESSAGES } from './bulk-file'
import { MAX_FILE_SIZE, PREVIEW_ROWS, SAMPLE_CSV, SAMPLE_XLSX } from './constants'
import type { BulkSendState } from './use-bulk-send'

export default function UploadStep({ bulk }: { bulk: BulkSendState }) {
  const {
    getRootProps,
    getInputProps,
    rows,
    columns,
    fileName,
    fileError,
    fileWarning,
    maxRows,
    paymentHold,
    hasPaymentIssue,
    resetFile,
    rowCapExceeded,
    recipientCount,
    isDragActive,
    plan,
    hasFile,
    parsedFile,
    sheetName,
    selectSheet,
    isReading,
    lostPrefix,
    brokenCharacters,
    draft,
    discardDraft,
  } = bulk
  const sheets = parsedFile?.kind === 'xlsx' ? parsedFile.sheets : []
  const draftKept = !hasFile && Boolean(draft?.template || draft?.recipientColumn)

  return (
    <>
      {/* 1. Upload */}
      <StepShell
        step={1}
        title='Upload your file'
        description='CSV or Excel (.xlsx). One row per recipient, with a header row'
        complete={hasFile}
      >
        {hasFile ? (
          <div className='space-y-3'>
            <div className='flex items-center gap-3 rounded-lg border border-border bg-muted/40 px-3 py-2'>
              <FileSpreadsheet className='h-4 w-4 shrink-0 text-primary' />
              <div className='min-w-0 flex-1'>
                <p className='truncate text-sm font-medium'>{fileName}</p>
                <p className='text-xs text-muted-foreground'>
                  {rows.length.toLocaleString()} rows, {columns.length} columns
                </p>
              </div>
              <Button
                variant='ghost'
                size='icon'
                onClick={resetFile}
                aria-label='Remove file'
              >
                <X className='h-4 w-4' />
              </Button>
            </div>

            {sheets.length > 1 && (
              <div className='space-y-1.5 sm:max-w-xs'>
                <Label htmlFor='sheet-select'>Sheet</Label>
                <Select value={sheetName} onValueChange={selectSheet}>
                  <SelectTrigger id='sheet-select'>
                    <SelectValue placeholder='Select a sheet' />
                  </SelectTrigger>
                  <SelectContent>
                    {sheets.map((sheet) => (
                      <SelectItem key={sheet.name} value={sheet.name}>
                        {sheet.name} ({sheet.rows.length.toLocaleString()} rows)
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            {/* Show what was actually parsed, so a mis-delimited file is
                obvious before anything is sent. */}
            <div className='overflow-x-auto rounded-lg border border-border'>
              <table className='w-full text-left text-xs'>
                <thead className='bg-muted/50'>
                  <tr>
                    {columns.map((c) => (
                      <th key={c} className='whitespace-nowrap px-3 py-2 font-medium'>
                        {c}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className='divide-y divide-border'>
                  {rows.slice(0, PREVIEW_ROWS).map((row, i) => (
                    <tr key={i}>
                      {columns.map((c) => (
                        <td
                          key={c}
                          className='whitespace-nowrap px-3 py-1.5 text-muted-foreground'
                        >
                          {row[c] || '-'}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {rows.length > PREVIEW_ROWS && (
              <p className='text-xs text-muted-foreground'>
                Showing the first {PREVIEW_ROWS} of{' '}
                {rows.length.toLocaleString()} rows.
              </p>
            )}
          </div>
        ) : (
          <>
            {draftKept && (
              <div className='flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm'>
                <p className='text-muted-foreground'>
                  Your message and choices are kept
                  {draft?.fileName ? ` from ${draft.fileName}` : ''}. Upload
                  the file again to continue.
                </p>
                <Button variant='ghost' size='sm' onClick={discardDraft}>
                  Start over
                </Button>
              </div>
            )}

            <div
              {...getRootProps()}
              className={cn(
                'cursor-pointer rounded-lg border-2 border-dashed p-6 text-center transition-colors sm:p-8',
                isDragActive
                  ? 'border-primary bg-primary/5'
                  : 'border-border hover:border-primary/50 hover:bg-muted/30'
              )}
            >
              <input {...getInputProps()} />
              {isReading ? (
                <Spinner size='lg' className='mx-auto' />
              ) : (
                <Upload className='mx-auto h-8 w-8 text-muted-foreground' />
              )}
              <p className='mt-2 text-sm font-medium'>
                {isReading
                  ? 'Reading the file...'
                  : 'Drop a CSV or Excel file here, or tap to choose one'}
              </p>
              <p className='mt-1 text-xs text-muted-foreground'>
                Up to {formatFileSize(MAX_FILE_SIZE)}
                {maxRows !== undefined && maxRows !== Number.POSITIVE_INFINITY
                  ? ` and ${maxRows.toLocaleString()} rows on your plan`
                  : ''}
              </p>
            </div>

            <div className='flex flex-wrap gap-x-4 gap-y-1'>
              <a
                href={SAMPLE_CSV}
                download
                className='inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline'
              >
                <Download className='h-3.5 w-3.5' />
                Download a sample CSV
              </a>
              <a
                href={SAMPLE_XLSX}
                download
                className='inline-flex items-center gap-1.5 text-sm font-medium text-primary hover:underline'
              >
                <Download className='h-3.5 w-3.5' />
                Download a sample Excel file
              </a>
            </div>
          </>
        )}

        {fileError && (
          <Alert variant='destructive'>
            <AlertCircle className='h-4 w-4' />
            <AlertTitle>That file could not be used</AlertTitle>
            <AlertDescription>{fileError}</AlertDescription>
          </Alert>
        )}

        {rowCapExceeded && (
          <Alert variant='destructive'>
            <AlertCircle className='h-4 w-4' />
            <AlertTitle>That file is over your plan limit</AlertTitle>
            <AlertDescription>
              It has {recipientCount.toLocaleString()} usable recipient
              {recipientCount === 1 ? '' : 's'} and your plan allows{' '}
              {maxRows!.toLocaleString()} per bulk send. Remove the extra rows
              or split the file into smaller batches
              {paymentHold
                ? '. Your limits are reduced until your subscription payment goes through.'
                : hasPaymentIssue
                  ? '.'
                  : ', or upgrade your plan.'}
            </AlertDescription>
          </Alert>
        )}

        {brokenCharacters && !fileError && (
          <Alert>
            <AlertCircle className='h-4 w-4' />
            <AlertTitle>Some characters could not be read</AlertTitle>
            <AlertDescription>{FILE_MESSAGES.brokenCharacters}</AlertDescription>
          </Alert>
        )}

        {lostPrefix && !fileError && (
          <Alert>
            <AlertCircle className='h-4 w-4' />
            <AlertTitle>Check the phone numbers</AlertTitle>
            <AlertDescription>{FILE_MESSAGES.lostPrefix}</AlertDescription>
          </Alert>
        )}

        {fileWarning && !fileError && (
          <Alert>
            <AlertCircle className='h-4 w-4' />
            <AlertTitle>Some rows did not parse cleanly</AlertTitle>
            <AlertDescription>{fileWarning}</AlertDescription>
          </Alert>
        )}
      </StepShell>

    </>
  )
}
