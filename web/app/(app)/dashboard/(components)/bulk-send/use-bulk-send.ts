'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useDropzone, type FileRejection } from 'react-dropzone'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useSession } from 'next-auth/react'
import httpBrowserClient from '@/lib/httpBrowserClient'
import { ApiEndpoints } from '@/config/api'
import { invalidateAfterSend, useDevices, useSubscription } from '@/lib/api'
import { deriveBillingState } from '@/lib/billing'
import { getSegmentInfo } from '@/lib/sms'
import {
  buildRecipientPlan,
  detectRecipientColumn,
  extractTemplateVariables,
  formatFileSize,
  findUnknownVariables,
  renderTemplate,
  type CsvRow,
} from './bulk-csv'
import {
  BULK_RECIPIENT_WARN_THRESHOLD,
  DEFAULT_SEND_DELAY_SECONDS,
  FALLBACK_MAX_ROWS,
  MAX_FILE_SIZE,
} from './constants'
import { usePartsSummary } from './use-parts-summary'
import { SIM_ID_ERROR } from '@/lib/sim-id'
import { queryKeys } from '@/lib/api/query-keys'
import {
  FILE_MESSAGES,
  FileReadError,
  mayHaveLostPrefix,
  type ParsedFile,
  type ParsedSheet,
} from './bulk-file'
import { fileDigest, readBulkFile } from './read-file'
import { buildJobRows, chunkRows, type JobRow } from './bulk-upload'
import { clearDraft, loadDraft, saveDraft, type BulkDraft } from './bulk-draft'

// A job being filled: kept between tries so a retry resumes at the failed call
type Upload = {
  key: string
  jobId: string
  chunks: JobRow[][]
  done: number
  sentRows: number
  totalRows: number
  accepted: number
}

export type StartedJob = { id: string; smsBatchId?: string; accepted: number }

// Sends the rows still to send, then starts the job. A failed call stops
// here, and the next try resumes at the same call. Returns the batch id.
async function uploadAndStart(
  upload: Upload,
  onProgress: (sent: number, total: number) => void
): Promise<string | undefined> {
  while (upload.done < upload.chunks.length) {
    const chunk = upload.chunks[upload.done]
    const added = await httpBrowserClient.post(
      ApiEndpoints.gateway.bulkJobAction(upload.jobId, 'rows'),
      { rows: chunk }
    )
    upload.done += 1
    upload.sentRows += chunk.length
    upload.accepted += added.data?.accepted ?? 0
    onProgress(upload.sentRows, upload.totalRows)
  }
  const started = await httpBrowserClient.post(
    ApiEndpoints.gateway.bulkJobAction(upload.jobId, 'start')
  )
  return started.data?.smsBatchId
}

/**
 * After a 409 or 404 on an upload call, reads the job. A job past draft
 * started, so its progress shows. 'gone' means the job no longer exists, so
 * the next try makes a new one. null means try the same job again.
 */
async function jobAfterError(
  jobId: string,
  error: unknown
): Promise<{ smsBatchId?: string } | 'gone' | null> {
  const status = (error as any)?.response?.status
  if (status !== 409 && status !== 404) return null
  try {
    const res = await httpBrowserClient.get(ApiEndpoints.gateway.bulkJob(jobId))
    const job = res.data?.data
    if (!job || job.status === 'draft') return null
    return { smsBatchId: job.smsBatchId ?? undefined }
  } catch (readError) {
    return (readError as any)?.response?.status === 404 ? 'gone' : null
  }
}

const ACCEPT = {
  'text/csv': ['.csv'],
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'],
  // Accepted so an old Excel file gets its own message
  'application/vnd.ms-excel': ['.xls'],
}

// All bulk-send state in one place, mirroring get-started/use-onboarding.
// The steps are presentation only and read this through a single prop.
export function useBulkSend() {
  const [rows, setRows] = useState<CsvRow[]>([])
  const [columns, setColumns] = useState<string[]>([])
  const [fileName, setFileName] = useState<string | null>(null)
  // SHA-256 of the file's content: with the sheet, it names one upload
  const [fileHash, setFileHash] = useState<string | null>(null)
  const [recipientColumn, setRecipientColumn] = useState('')
  const [template, setTemplate] = useState('')
  const [chosenDeviceId, setDeviceId] = useState<string | null>(null)
  // Zero-based slot, or the older subscription ID. Only one is ever set.
  const [simSlotIndex, setSimSlotIndex] = useState<number>()
  const [simSubscriptionId, setSimSubscriptionId] = useState<number>()
  const [previewIndex, setPreviewIndex] = useState(0)
  const [fileError, setFileError] = useState<string | null>(null)
  const [fileWarning, setFileWarning] = useState<string | null>(null)
  const [parsedFile, setParsedFile] = useState<ParsedFile | null>(null)
  const [sheetName, setSheetName] = useState('')
  const [isReading, setIsReading] = useState(false)
  const [draft, setDraft] = useState<BulkDraft | null>(null)
  const [draftLoaded, setDraftLoaded] = useState(false)
  const [uploadProgress, setUploadProgress] = useState<{
    sent: number
    total: number
  } | null>(null)
  const uploadRef = useRef<Upload | null>(null)
  // Where the last failed try stopped
  const [stopped, setStopped] = useState<{
    key: string
    sent: number
    total: number
    rowsDone: boolean
  } | null>(null)
  const templateRef = useRef<HTMLTextAreaElement>(null)

  // Drafts are kept per account, so nothing is read before the account is known
  const { data: session } = useSession()
  const userId = session?.user?.id ?? ''

  // Restore the choices of a send that was not started. Storage exists only in
  // the browser, so this runs after hydration.
  useEffect(() => {
    if (!userId) return
    const saved = loadDraft(window.localStorage, userId)
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setDraftLoaded(true)
    if (!saved) return
    setDraft(saved)
    setTemplate(saved.template)
    setDeviceId(saved.deviceId)
    setSimSlotIndex(saved.simSlotIndex)
    setSimSubscriptionId(saved.simSubscriptionId)
  }, [userId])

  const queryClient = useQueryClient()
  const { data: devices } = useDevices()
  // A restored device that is gone is not offered
  const deviceId =
    chosenDeviceId && devices && !devices.some((d) => d._id === chosenDeviceId)
      ? null
      : chosenDeviceId
  const { data: subscription, isPending: subscriptionPending } =
    useSubscription()

  // Only enforce a row cap once the real limit is known. The old version
  // defaulted to 50 while the subscription was still loading, so an unlimited
  // plan could be told its file was too big.
  const maxRows = useMemo(() => {
    const limit =
      subscription?.usage?.bulkSendLimit ?? subscription?.plan?.bulkSendLimit
    if (subscriptionPending) return undefined
    if (limit === -1) return Number.POSITIVE_INFINITY
    return limit || FALLBACK_MAX_ROWS
  }, [subscription, subscriptionPending])

  const resetFile = () => {
    setRows([])
    setColumns([])
    setFileName(null)
    setRecipientColumn('')
    setPreviewIndex(0)
    setFileWarning(null)
    setParsedFile(null)
    setSheetName('')
    setFileHash(null)
    uploadRef.current = null
  }

  const showSheet = (sheet: ParsedSheet, name: string, restoreColumn = '') => {
    setRows(sheet.rows)
    setColumns(sheet.columns)
    setFileName(name)
    setSheetName(sheet.name)
    setRecipientColumn(
      sheet.columns.includes(restoreColumn)
        ? restoreColumn
        : (detectRecipientColumn(sheet.columns) ?? '')
    )
    setPreviewIndex(0)
    setFileError(null)

    // A mis-delimited file parses "successfully" into one mangled column, so
    // row-level problems are worth saying.
    const problems = sheet.problems
    setFileWarning(
      problems.length > 0
        ? `${problems.length} row${problems.length === 1 ? '' : 's'} did not parse cleanly (first problem on row ${
            problems[0].row
          }: ${problems[0].message}). Check the delimiter and quoting if the columns below look wrong.`
        : null
    )
  }

  const selectSheet = (name: string) => {
    const sheet = parsedFile?.sheets.find((s) => s.name === name)
    if (!sheet || !fileName) return
    // Another sheet is another upload
    uploadRef.current = null
    showSheet(sheet, fileName)
  }

  const rowCapUnknown = rows.length > 0 && maxRows === undefined

  const handleRecipientColumnChange = (value: string) => {
    setRecipientColumn(value)
    // plan.valid is rebuilt from the new column, so an index into the old
    // list can point past the end of the new one.
    setPreviewIndex(0)
  }

  // The column a restored draft mapped, read when its file is dropped again
  const draftColumn = useRef('')
  useEffect(() => {
    draftColumn.current = draft?.recipientColumn ?? ''
  }, [draft])

  const onDrop = useCallback((accepted: File[], rejections: FileRejection[]) => {
    // react-dropzone 20 keeps the first valid file of a multi-file drop, so
    // count every dropped file before taking accepted[0].
    if (accepted.length + rejections.length > 1) {
      setFileError('Drop one file at a time.')
      return
    }

    const file = accepted[0]

    // react-dropzone still calls onDrop when every file was filtered out by
    // `accept`, so returning silently here left a rejected drop with no
    // feedback at all: nothing happened and nothing said why.
    if (!file) {
      const rejected = rejections[0]
      if (rejected) {
        setFileError(
          rejections.length > 1
            ? 'Drop one file at a time.'
            : `"${rejected.file.name}" is not a CSV or Excel file. Save it as .csv or .xlsx and upload it again.`
        )
      }
      return
    }

    if (file.size > MAX_FILE_SIZE) {
      setFileError(
        `That file is ${formatFileSize(file.size)}. The limit is ${formatFileSize(MAX_FILE_SIZE)}.`
      )
      return
    }

    // A new file is a new upload, even if a try of the old one stopped
    uploadRef.current = null
    setIsReading(true)
    Promise.all([readBulkFile(file), fileDigest(file)])
      .then(([parsed, hash]) => {
        const sheets = parsed.sheets.filter((sheet) => sheet.rows.length > 0)
        if (sheets.length === 0) {
          setFileError('That file has no rows. Check it has a header row.')
          resetFile()
          return
        }
        if (sheets[0].columns.length === 0) {
          setFileError('That file has no header row, so columns cannot be mapped.')
          resetFile()
          return
        }
        setParsedFile({ ...parsed, sheets })
        setFileHash(hash)
        showSheet(sheets[0], file.name, draftColumn.current)
      })
      .catch((error) => {
        resetFile()
        setFileError(
          error instanceof FileReadError ? error.message : FILE_MESSAGES.unreadableCsv
        )
      })
      .finally(() => setIsReading(false))
  }, [])

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    accept: ACCEPT,
    multiple: false,
  })

  const plan = useMemo(
    () =>
      recipientColumn
        ? buildRecipientPlan(rows, recipientColumn)
        : { valid: [], excluded: [], counts: null },
    [rows, recipientColumn]
  )

  const currentSheet = parsedFile?.sheets.find((sheet) => sheet.name === sheetName)
  const lostPrefix = Boolean(
    currentSheet && mayHaveLostPrefix(currentSheet, recipientColumn)
  )
  const brokenCharacters = parsedFile?.brokenCharacters === true

  // Columns are known only once a file is loaded. A restored draft has a
  // template but no file yet, so nothing is unknown until it comes back.
  const unknownVariables = useMemo(
    () => (columns.length > 0 ? findUnknownVariables(template, columns) : []),
    [template, columns]
  )

  // The number that is actually sent, after blanks, invalid numbers, and
  // duplicates are dropped. The plan cap is measured against this rather than
  // the raw row count: a 60-row file with 15 unusable rows is 45 recipients,
  // and charging the user for rows that are never sent blocked legal sends.
  const recipientCount = plan.valid.length

  // Derived rather than checked once at drop time. The subscription can still
  // be loading when a file lands, in which case maxRows is undefined and the
  // old imperative check was skipped entirely and never revisited, so an
  // over-cap file sailed through on a limited plan.
  const rowCapExceeded = maxRows !== undefined && recipientCount > maxRows

  const selectedDevice = devices?.find((d) => d._id === deviceId)
  // NaN while the typed SIM ID is not a whole number; the send waits for a fix
  const simIdInvalid =
    simSubscriptionId !== undefined && Number.isNaN(simSubscriptionId)

  // A phone sends one message at a time with a configurable pause between
  // each, so a batch takes as long as the pacing says it will. The device
  // already reports its own delay, so this is the real figure, not a guess.
  const sendDelaySeconds =
    (selectedDevice as any)?.smsSendDelaySeconds || DEFAULT_SEND_DELAY_SECONDS
  const estimatedSendMs = recipientCount * sendDelaySeconds * 1000

  // Advisory only. Suppressed when the hard cap already blocks the send, so a
  // user never gets a warning and an error about the same file. This covers a
  // high finite cap too, not just an uncapped plan: a 10,000 limit still lets
  // someone start a multi-hour send with nothing said about it.
  const overWarnThreshold =
    !rowCapExceeded && recipientCount > BULK_RECIPIENT_WARN_THRESHOLD

  // Clamped, so the preview can never be stranded past the end of a shorter
  // list. Anything that shrinks plan.valid (changing the phone column, most
  // obviously) would otherwise hide the preview and disable its own Next
  // button, leaving Previous as the only way back.
  const safePreviewIndex = Math.min(
    previewIndex,
    Math.max(0, plan.valid.length - 1)
  )
  const previewRow = plan.valid[safePreviewIndex]
  const previewMessage = previewRow
    ? renderTemplate(template, previewRow.data)
    : ''
  // Counted from the rendered message when a row exists, as the raw template
  // counts the literal "{{ name }}" placeholders and misstates the segment
  // cost. With no row yet (no file, as after a reload), the count is of the
  // text in the box, so it never says 0 under a filled box.
  const segments = getSegmentInfo(previewRow ? previewMessage : template)
  // Parts per recipient, advisory only
  const partsState = usePartsSummary(plan.valid, template)

  const hasFile = rows.length > 0
  const mapped =
    hasFile &&
    !rowCapExceeded &&
    !rowCapUnknown &&
    Boolean(recipientColumn) &&
    plan.valid.length > 0
  const composed = mapped && template.trim().length > 0 && Boolean(deviceId)

  // Choices that make up one job. A change after a failed try starts a new one.
  const uploadKey = JSON.stringify([
    fileHash,
    sheetName,
    recipientColumn,
    template,
    deviceId,
    simSlotIndex,
    simSubscriptionId,
  ])

  const {
    mutate: sendBulk,
    isPending: isSending,
    isSuccess,
    data: startedJob,
    error: sendError,
    reset: resetSendMutation,
  } = useMutation({
    mutationFn: async (): Promise<StartedJob> => {
      if (simIdInvalid) throw new Error(SIM_ID_ERROR)

      let upload = uploadRef.current
      if (!upload || upload.key !== uploadKey) {
        const jobRows = buildJobRows(plan.valid, template, columns)
        const created = await httpBrowserClient.post(
          ApiEndpoints.gateway.bulkJobs(),
          {
            deviceId,
            messageTemplate: template,
            ...(simSlotIndex !== undefined && { simSlotIndex }),
            ...(simSubscriptionId !== undefined && { simSubscriptionId }),
          }
        )
        upload = {
          key: uploadKey,
          jobId: created.data.id,
          chunks: chunkRows(jobRows),
          done: 0,
          sentRows: 0,
          totalRows: jobRows.length,
          accepted: 0,
        }
        uploadRef.current = upload
      }
      setUploadProgress({ sent: upload.sentRows, total: upload.totalRows })

      try {
        const smsBatchId = await uploadAndStart(upload, (sent, total) =>
          setUploadProgress({ sent, total })
        )
        uploadRef.current = null
        return { id: upload.jobId, smsBatchId, accepted: upload.accepted }
      } catch (error) {
        // A start whose answer was lost: the job may already run
        const found = await jobAfterError(upload.jobId, error)
        if (found === 'gone') uploadRef.current = null
        if (!found || found === 'gone') throw error
        uploadRef.current = null
        return { id: upload.jobId, smsBatchId: found.smsBatchId, accepted: upload.accepted }
      }
    },
    onSuccess: () => {
      clearDraft(window.localStorage, userId)
      setDraft(null)
      // A campaign moves the quota bar the most, so it invalidates the same
      // keys as a single send.
      invalidateAfterSend(queryClient)
      void queryClient.invalidateQueries({ queryKey: queryKeys.bulkJobs })
    },
    onError: () => {
      const upload = uploadRef.current
      setStopped(
        upload && {
          key: upload.key,
          sent: upload.sentRows,
          total: upload.totalRows,
          rowsDone: upload.done >= upload.chunks.length,
        }
      )
    },
    onSettled: () => setUploadProgress(null),
  })

  // Where a failed try stopped, for the retry message
  const stoppedUpload = sendError && stopped?.key === uploadKey ? stopped : null

  const resetSend = () => {
    uploadRef.current = null
    setStopped(null)
    resetSendMutation()
  }

  // Keep the choices for 24 hours until the send starts. Before the file is
  // dropped again, the draft's file and column stay as they were.
  useEffect(() => {
    if (!draftLoaded || !userId || isSuccess) return
    saveDraft(window.localStorage, userId, {
      fileName: hasFile ? fileName : (draft?.fileName ?? null),
      recipientColumn: hasFile ? recipientColumn : (draft?.recipientColumn ?? ''),
      template,
      deviceId,
      simSlotIndex,
      simSubscriptionId,
    })
  }, [
    draftLoaded,
    userId,
    draft,
    hasFile,
    fileName,
    recipientColumn,
    template,
    deviceId,
    simSlotIndex,
    simSubscriptionId,
    isSuccess,
  ])

  const discardDraft = () => {
    clearDraft(window.localStorage, userId)
    setDraft(null)
    setTemplate('')
    if (!hasFile) setRecipientColumn('')
  }

  const insertVariable = (column: string) => {
    const el = templateRef.current
    const token = `{{ ${column} }}`
    if (!el) {
      setTemplate((t) => t + token)
      return
    }
    const start = el.selectionStart ?? template.length
    const end = el.selectionEnd ?? template.length
    const next = template.slice(0, start) + token + template.slice(end)
    setTemplate(next)
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(start + token.length, start + token.length)
    })
  }

  return {
    rows,
    columns,
    fileName,
    recipientColumn,
    template,
    setTemplate,
    deviceId,
    setDeviceId,
    simSlotIndex,
    setSimSlotIndex,
    simSubscriptionId,
    setSimSubscriptionId,
    previewIndex,
    setPreviewIndex,
    fileError,
    fileWarning,
    templateRef,
    devices,
    maxRows,
    paymentHold: subscription?.usage?.paymentHold === true,
    hasPaymentIssue: deriveBillingState(subscription).hasPaymentIssue,
    resetFile,
    parsedFile,
    sheetName,
    selectSheet,
    isReading,
    lostPrefix,
    brokenCharacters,
    draft,
    discardDraft,
    uploadProgress,
    stoppedUpload,
    startedJob,
    rowCapExceeded,
    rowCapUnknown,
    recipientCount,
    estimatedSendMs,
    overWarnThreshold,
    warnThreshold: BULK_RECIPIENT_WARN_THRESHOLD,
    handleRecipientColumnChange,
    getRootProps,
    getInputProps,
    isDragActive,
    plan,
    unknownVariables,
    selectedDevice,
    simIdInvalid,
    safePreviewIndex,
    previewRow,
    previewMessage,
    segments,
    partsState,
    hasFile,
    mapped,
    composed,
    sendBulk,
    isSending,
    isSuccess,
    sendError,
    resetSend,
    insertVariable,
  }
}

export type BulkSendState = ReturnType<typeof useBulkSend>
