import { beforeEach, describe, expect, it } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { QueryClient } from '@tanstack/react-query'
import { server } from '@/test/msw/server'
import { TestProviders, mockSession } from '@/test/render'
import { API_BASE_URL } from '@/test/fixtures'
import { ApiEndpoints } from '@/config/api'
import { draftKey } from './bulk-draft'
import { formatError } from '@/lib/utils/errorHandler'

const DRAFT_KEY = draftKey(mockSession.user?.id ?? '')
import { useBulkSend } from './use-bulk-send'

const url = (path: string) => `${API_BASE_URL}${path.split('?')[0]}`

function wrapper(queryClient: QueryClient) {
  const Wrapper = ({ children }: { children: React.ReactNode }) => (
    <TestProviders queryClient={queryClient}>{children}</TestProviders>
  )
  return Wrapper
}

// The dropzone input's change handler, as a browser would call it
async function dropFile(result: { current: ReturnType<typeof useBulkSend> }, file: File) {
  const { onChange } = result.current.getInputProps()
  await act(async () => {
    onChange?.({
      target: { files: [file] },
      preventDefault: () => {},
      persist: () => {},
      isPropagationStopped: () => false,
    } as unknown as React.ChangeEvent<HTMLInputElement>)
  })
}

describe('useBulkSend', () => {
  let queryClient: QueryClient

  beforeEach(() => {
    window.localStorage.clear()
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    })
  })

  it('creates the job, uploads the rows, resumes after a failed call, then starts', async () => {
    const calls: string[] = []
    let failRows = true
    let posted: any[] = []
    server.use(
      http.post(url(ApiEndpoints.gateway.bulkJobs()), async ({ request }) => {
        calls.push('create')
        posted.push(await request.json())
        return HttpResponse.json({ id: 'job-1', status: 'draft' }, { status: 201 })
      }),
      http.post(url(ApiEndpoints.gateway.bulkJobAction('job-1', 'rows')), async ({ request }) => {
        calls.push('rows')
        if (failRows) {
          failRows = false
          return HttpResponse.json({ message: 'Server error' }, { status: 500 })
        }
        const body = (await request.json()) as { rows: unknown[] }
        posted.push(body)
        return HttpResponse.json({
          accepted: body.rows.length,
          duplicates: 0,
          invalid: [],
          totalRows: body.rows.length,
        })
      }),
      http.post(url(ApiEndpoints.gateway.bulkJobAction('job-1', 'start')), () => {
        calls.push('start')
        return HttpResponse.json(
          { id: 'job-1', status: 'queued', smsBatchId: 'b1' },
          { status: 202 }
        )
      })
    )

    const { result } = renderHook(() => useBulkSend(), { wrapper: wrapper(queryClient) })
    await dropFile(
      result,
      new File(['﻿name;phone;note\nAda;+15550100123;x\nBo;+15550100124;y'], 'list.csv', {
        type: 'text/csv',
      })
    )
    await waitFor(() => expect(result.current.recipientCount).toBe(2))
    expect(result.current.recipientColumn).toBe('phone')

    act(() => {
      result.current.setDeviceId('device_1')
      result.current.setTemplate('Hi {{ name }}')
    })
    act(() => result.current.sendBulk())
    await waitFor(() => expect(result.current.stoppedUpload).not.toBeNull())
    expect(result.current.stoppedUpload).toEqual(
      expect.objectContaining({ sent: 0, total: 2, rowsDone: false })
    )

    act(() => result.current.sendBulk())
    await waitFor(() => expect(result.current.isSuccess).toBe(true))

    // One job only: the retry went on with the same draft
    expect(calls).toEqual(['create', 'rows', 'rows', 'start'])
    expect(posted[0]).toEqual({ deviceId: 'device_1', messageTemplate: 'Hi {{ name }}' })
    expect(posted[1].rows).toEqual([
      { phone: '+15550100123', vars: { name: 'Ada' } },
      { phone: '+15550100124', vars: { name: 'Bo' } },
    ])
    expect(result.current.startedJob).toEqual({ id: 'job-1', smsBatchId: 'b1', accepted: 2 })
    // A started send leaves no draft behind
    expect(window.localStorage.getItem(DRAFT_KEY)).toBeNull()
  })

  it('shows a start refused for other sends as a plain error, not a limit', async () => {
    const text = 'Your other bulk sends that are running or paused still have 40 messages to send.'
    server.use(
      http.post(url(ApiEndpoints.gateway.bulkJobs()), () =>
        HttpResponse.json({ id: 'job-1', status: 'draft' }, { status: 201 })
      ),
      http.post(`${API_BASE_URL}/gateway/bulk-jobs/:id/rows`, () =>
        HttpResponse.json({ accepted: 1, duplicates: 0, invalid: [] })
      ),
      http.post(`${API_BASE_URL}/gateway/bulk-jobs/:id/start`, () =>
        HttpResponse.json({ message: text }, { status: 409 })
      ),
      http.get(`${API_BASE_URL}/gateway/bulk-jobs/:id`, () =>
        HttpResponse.json({ data: { id: 'job-1', status: 'draft' } })
      )
    )
    const { result } = renderHook(() => useBulkSend(), { wrapper: wrapper(queryClient) })
    await dropFile(
      result,
      new File(['name,phone\nAda,+15550100123'], 'list.csv', { type: 'text/csv' })
    )
    await waitFor(() => expect(result.current.recipientCount).toBe(1))
    act(() => {
      result.current.setDeviceId('device_1')
      result.current.setTemplate('Hi {{ name }}')
    })
    act(() => result.current.sendBulk())

    await waitFor(() => expect(result.current.sendError).toBeTruthy())
    expect(formatError(result.current.sendError)).toEqual({ message: text, isRateLimit: false })
    // Every row is uploaded, so the review step shows "Could not send"
    expect(result.current.stoppedUpload?.rowsDone).toBe(true)
  })

  describe('when the start answer is lost', () => {
    const setUp = (jobAfter: { status: number; body?: unknown }) => {
      const calls: string[] = []
      let jobs = 0
      server.use(
        http.post(url(ApiEndpoints.gateway.bulkJobs()), () => {
          jobs += 1
          calls.push('create')
          return HttpResponse.json({ id: `job-${jobs}`, status: 'draft' }, { status: 201 })
        }),
        http.post(`${API_BASE_URL}/gateway/bulk-jobs/:id/rows`, async ({ request }) => {
          calls.push('rows')
          const body = (await request.json()) as { rows: unknown[] }
          return HttpResponse.json({ accepted: body.rows.length, duplicates: 0, invalid: [] })
        }),
        http.post(`${API_BASE_URL}/gateway/bulk-jobs/:id/start`, ({ params }) => {
          calls.push(`start ${params.id}`)
          // The first start went through, but its answer never arrived
          return params.id === 'job-1'
            ? HttpResponse.json({ message: 'Job is not a draft' }, { status: 409 })
            : HttpResponse.json({ id: params.id, status: 'queued', smsBatchId: 'b2' }, { status: 202 })
        }),
        http.get(`${API_BASE_URL}/gateway/bulk-jobs/:id`, () => {
          calls.push('read')
          return HttpResponse.json(jobAfter.body ?? { message: 'Not found' }, {
            status: jobAfter.status,
          })
        })
      )
      return calls
    }

    const sendList = async () => {
      const { result } = renderHook(() => useBulkSend(), { wrapper: wrapper(queryClient) })
      await dropFile(
        result,
        new File(['name,phone\nAda,+15550100123'], 'list.csv', { type: 'text/csv' })
      )
      await waitFor(() => expect(result.current.recipientCount).toBe(1))
      act(() => {
        result.current.setDeviceId('device_1')
        result.current.setTemplate('Hi {{ name }}')
      })
      act(() => result.current.sendBulk())
      return result
    }

    it('shows the progress of the job that started', async () => {
      const calls = setUp({
        status: 200,
        body: { data: { id: 'job-1', status: 'running', smsBatchId: 'b1' } },
      })
      const result = await sendList()

      await waitFor(() => expect(result.current.isSuccess).toBe(true))
      expect(result.current.startedJob).toEqual({ id: 'job-1', smsBatchId: 'b1', accepted: 1 })
      expect(calls).toEqual(['create', 'rows', 'start job-1', 'read'])
    })

    it('drops the upload when the job is gone, so the next try makes a new one', async () => {
      const calls = setUp({ status: 404 })
      const result = await sendList()

      await waitFor(() => expect(result.current.sendError).toBeTruthy())
      act(() => result.current.sendBulk())
      await waitFor(() => expect(result.current.isSuccess).toBe(true))
      expect(calls).toEqual([
        'create',
        'rows',
        'start job-1',
        'read',
        'create',
        'rows',
        'start job-2',
      ])
    })
  })

  it('keeps the choices and restores the column when the file comes back', async () => {
    const first = renderHook(() => useBulkSend(), { wrapper: wrapper(queryClient) })
    const csv = () =>
      new File(['name,mobile,phone\nAda,+15550100123,+15550100124'], 'list.csv', {
        type: 'text/csv',
      })
    await dropFile(first.result, csv())
    await waitFor(() => expect(first.result.current.hasFile).toBe(true))
    act(() => {
      first.result.current.handleRecipientColumnChange('mobile')
      first.result.current.setTemplate('Hello {{ name }}')
    })
    await waitFor(() =>
      expect(JSON.parse(window.localStorage.getItem(DRAFT_KEY)!)).toEqual(
        expect.objectContaining({ recipientColumn: 'mobile', fileName: 'list.csv' })
      )
    )
    first.unmount()

    const second = renderHook(() => useBulkSend(), { wrapper: wrapper(queryClient) })
    await waitFor(() => expect(second.result.current.template).toBe('Hello {{ name }}'))
    expect(second.result.current.draft?.fileName).toBe('list.csv')

    await dropFile(second.result, csv())
    // The detected column would be "phone"; the draft chose "mobile"
    await waitFor(() => expect(second.result.current.recipientColumn).toBe('mobile'))
  })

  it('shows no unknown column and counts the text when a draft comes back without its file', async () => {
    const template = 'Hi {{ name }}, see you in {{ city }}. Code {{ zip }}'
    window.localStorage.setItem(
      DRAFT_KEY,
      JSON.stringify({
        template,
        fileName: 'list.csv',
        recipientColumn: 'phone',
        deviceId: null,
        savedAt: Date.now(),
      })
    )

    const { result } = renderHook(() => useBulkSend(), { wrapper: wrapper(queryClient) })
    await waitFor(() => expect(result.current.template).toBe(template))

    expect(result.current.hasFile).toBe(false)
    expect(result.current.unknownVariables).toEqual([])
    // Each of the 12 braces takes 2 in GSM-7
    expect(result.current.segments.length).toBe(template.length + 12)

    // Once the file is back, a missing column is named again
    await dropFile(
      result,
      new File(['name,phone,city\nAda,+15550100123,Oslo'], 'list.csv', { type: 'text/csv' })
    )
    await waitFor(() => expect(result.current.unknownVariables).toEqual(['zip']))
  })

  it('shows the .xls message', async () => {
    const { result } = renderHook(() => useBulkSend(), { wrapper: wrapper(queryClient) })
    await dropFile(
      result,
      new File(['x'], 'old.xls', { type: 'application/vnd.ms-excel' })
    )
    await waitFor(() =>
      expect(result.current.fileError).toBe(
        'Old Excel files (.xls) are not supported. Save the file as .xlsx or .csv and upload it again.'
      )
    )
  })
})
