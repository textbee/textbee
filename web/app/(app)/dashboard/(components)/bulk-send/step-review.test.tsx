import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import ReviewStep from './step-review'
import type { BulkSendState } from './use-bulk-send'

const state = (valid: number, hasFile = valid > 0) =>
  ({
    hasFile,
    plan: { valid: Array.from({ length: valid }, () => ({})), excluded: [] },
    partsState: { summary: { recipients: valid, totalParts: valid }, done: true },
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
})
