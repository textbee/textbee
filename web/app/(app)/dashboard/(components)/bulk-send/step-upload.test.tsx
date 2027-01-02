import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import UploadStep from './step-upload'
import type { BulkSendState } from './use-bulk-send'

const overCap = (flags: Partial<BulkSendState>) =>
  ({
    rows: [],
    columns: [],
    maxRows: 50,
    recipientCount: 60,
    rowCapExceeded: true,
    hasFile: true,
    ...flags,
  }) as unknown as BulkSendState

const LIMIT =
  'It has 60 usable recipients and your plan allows 50 per bulk send. Remove the extra rows or split the file into smaller batches'

describe('UploadStep over the row limit', () => {
  it.each([
    ['healthy', { paymentHold: false, hasPaymentIssue: false }, ', or upgrade your plan.'],
    ['payment issue', { paymentHold: false, hasPaymentIssue: true }, '.'],
    [
      'payment hold',
      { paymentHold: true, hasPaymentIssue: true },
      '. Your limits are reduced until your subscription payment goes through.',
    ],
  ])('%s', (_, flags, ending) => {
    render(<UploadStep bulk={overCap(flags)} />)
    expect(screen.getByText(/It has 60 usable recipients/).textContent).toBe(LIMIT + ending)
  })
})
