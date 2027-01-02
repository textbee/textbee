import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import ReviewStep from './step-review'
import type { BulkSendState } from './use-bulk-send'

const state = (valid: number, hasFile = valid > 0, parts?: { total: number; done: boolean }) =>
  ({
    hasFile,
    plan: { valid: Array.from({ length: valid }, () => ({})), excluded: [] },
    partsState: { summary: { recipients: valid, totalParts: parts?.total ?? valid }, done: parts?.done ?? true },
    composed: valid > 0,
    recipientCount: valid,
    estimatedSendMs: 0,
    overWarnThreshold: false,
    simIdInvalid: false,
    uploadProgress: null,
    stoppedUpload: null,
    sendError: null,
    isSending: false,
    sendBulk: () => {},
  }) as unknown as BulkSendState

describe('ReviewStep', () => {
  it('asks for the file instead of naming 0 messages', () => {
    render(<ReviewStep bulk={state(0)} />)
    expect(screen.getByText('No recipients yet. Upload your file in step 1.')).toBeTruthy()
    expect(screen.queryByText(/Sending/)).toBeNull()
  })

  it('points to the phone column when the file has no usable numbers', () => {
    render(<ReviewStep bulk={state(0, true)} />)
    expect(
      screen.getByText('No usable phone numbers yet. Check the phone column in step 2.')
    ).toBeTruthy()
  })

  it('names the number of messages once a file is loaded', () => {
    render(<ReviewStep bulk={state(2)} />)
    expect(screen.getByText('2 messages')).toBeTruthy()
  })

  it('shows no part-way parts total while counting', () => {
    render(<ReviewStep bulk={state(2, true, { total: 3, done: false })} />)
    expect(screen.getByText(/Checking SMS parts/)).toBeTruthy()
    expect(screen.queryByText(/3 SMS parts/)).toBeNull()
  })

  it('shows the parts total once counting is done', () => {
    render(<ReviewStep bulk={state(2, true, { total: 3, done: true })} />)
    expect(screen.getByText('3 SMS parts')).toBeTruthy()
  })
})
