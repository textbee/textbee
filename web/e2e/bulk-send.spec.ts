import { readFileSync } from 'node:fs'
import path from 'node:path'
import { expect, test } from '@playwright/test'
import { authenticate } from './session'
import { mockApi } from './mock-api'
import { mockDevices } from '../test/fixtures'

// The defect this guards: the previous implementation mapped every parsed row
// into the payload, so blank cells produced messages addressed to "" and the
// same number appearing twice was texted twice.

const CSV_WITH_PROBLEM_ROWS = [
  'name,phone,order_id,total',
  'Alice Johnson,+14155550101,ORD-1042,49.99',
  'No Number,,ORD-1043,10.00',
  'Bob Martinez,+16475550187,ORD-1044,128.50',
  'Junk Row,call me later,ORD-1045,5.00',
  'Alice Again,+1 (415) 555-0101,ORD-1046,20.00',
].join('\n')

async function uploadCsv(page: import('@playwright/test').Page, csv: string) {
  await page.locator('input[type="file"]').setInputFiles({
    name: 'recipients.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(csv),
  })
}

// The section streams behind a loading.tsx boundary, so the form's HTML can
// paint before React hydrates it, and a file offered during that gap is
// silently discarded (react-dropzone binds its change handler on mount).
// The row cap in the dropzone copy is derived from useSubscription inside this
// page's own hook, so seeing it proves this component hydrated and has data.
// Waiting on the devices response would not: the dashboard layout requests the
// same query key, so it can resolve before this page has hydrated.
async function gotoBulkPage(page: import('@playwright/test').Page) {
  await page.goto('/dashboard/messaging/bulk')
  await expect(
    page.getByText(/Up to 5 MB and [\d,]+ rows on your plan/)
  ).toBeVisible()
}

// Keyboard selection rather than clicking the option: the Radix popper can
// render outside the viewport on a short page, which made the click flaky.
async function selectDevice(page: import('@playwright/test').Page) {
  const trigger = page.getByLabel('Send from', { exact: true })
  // The step stays inert until the file is read in its worker, and a key
  // press on an inert control does nothing
  await expect(page.locator('[inert]').filter({ has: trigger })).toHaveCount(0)
  // Fixtures: Google Pixel 8 is the enabled device.
  await trigger.press('Enter')
  await page.getByRole('option', { name: /Google Pixel 8/ }).press('Enter')
  await expect(page.getByLabel('Send from', { exact: true })).toContainText('Google Pixel 8')
}

test.describe('bulk send (mocked API, no real backend)', () => {
  test('sends only valid, deduplicated recipients', async ({
    page,
    context,
  }) => {
    await authenticate(context)
    await mockApi(page)

    // Capture what the app actually posts to the bulk job routes.
    const posted: { path: string; body: any }[] = []
    page.on('request', (request) => {
      if (request.method() === 'POST' && request.url().includes('/gateway/bulk-jobs')) {
        posted.push({
          path: new URL(request.url()).pathname,
          body: request.postDataJSON(),
        })
      }
    })

    await gotoBulkPage(page)

    await uploadCsv(page, CSV_WITH_PROBLEM_ROWS)

    // Parse summary and auto-detected phone column.
    await expect(page.getByText('5 rows, 4 columns')).toBeVisible()
    await expect(page.getByText('2 will receive a message')).toBeVisible()
    await expect(page.getByText('1 with no number')).toBeVisible()
    await expect(page.getByText('1 invalid')).toBeVisible()
    await expect(page.getByText('1 duplicate')).toBeVisible()

    await selectDevice(page)

    await page
      .getByLabel('Message template')
      .fill('Hi {{ name }}, order {{ order_id }} confirmed.')

    await page.getByRole('button', { name: /send 2 messages/i }).click()

    // The mocked job runs at once, so the queued title may never be seen
    await expect(page.getByRole('heading', { name: 'Sending 2 messages' })).toBeVisible()

    // The payloads are the real assertion: create, one rows call, start.
    expect(posted.map((call) => call.path.replace(/[a-f\d]{24}/, ':id'))).toEqual([
      '/api/v1/gateway/bulk-jobs',
      '/api/v1/gateway/bulk-jobs/:id/rows',
      '/api/v1/gateway/bulk-jobs/:id/start',
    ])
    // The device is no longer in the URL, so the body is the only thing
    // carrying the explicit selection.
    expect(posted[0].body).toEqual({
      deviceId: mockDevices[0]._id,
      messageTemplate: 'Hi {{ name }}, order {{ order_id }} confirmed.',
    })

    const rows = posted[1].body.rows
    expect(rows.map((row: any) => row.phone)).toEqual(['+14155550101', '+16475550187'])
    // Only the columns the template uses travel with each row.
    expect(rows[0].vars).toEqual({ name: 'Alice Johnson', order_id: 'ORD-1042' })
  })

  test('reads an Excel workbook and lets the user pick the sheet', async ({
    page,
    context,
  }) => {
    await authenticate(context)
    await mockApi(page)
    await gotoBulkPage(page)

    await page.locator('input[type="file"]').setInputFiles({
      name: 'customers.xlsx',
      mimeType:
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: readFileSync(path.join(__dirname, '../test/files/bulk-two-sheets.xlsx')),
    })

    // Empty rows are dropped, numbers are read in full, dates as days
    await expect(page.getByText('3 rows, 4 columns')).toBeVisible()
    await expect(page.getByRole('cell', { name: '15550100123' })).toBeVisible()
    await expect(page.getByRole('cell', { name: '2026-01-15' })).toBeVisible()
    await expect(
      page.getByText('Some numbers may have lost a leading 0 or +. Check the preview before you send.')
    ).toBeVisible()

    await page.getByLabel('Sheet', { exact: true }).press('Enter')
    await page.getByRole('option', { name: /Notes/ }).press('Enter')
    await expect(page.getByText('1 rows, 1 columns')).toBeVisible()
  })

  test('explains that old Excel files are not supported', async ({ page, context }) => {
    await authenticate(context)
    await mockApi(page)
    await gotoBulkPage(page)

    await page.locator('input[type="file"]').setInputFiles({
      name: 'contacts.xls',
      mimeType: 'application/vnd.ms-excel',
      buffer: Buffer.from('old format'),
    })

    await expect(
      page.getByText(
        'Old Excel files (.xls) are not supported. Save the file as .xlsx or .csv and upload it again.'
      )
    ).toBeVisible()
  })

  test('shows progress after the send and cancels it', async ({ page, context }) => {
    await authenticate(context)
    await mockApi(page)
    await gotoBulkPage(page)

    await uploadCsv(page, CSV_WITH_PROBLEM_ROWS)
    await selectDevice(page)
    await page.getByLabel('Message template').fill('Hi {{ name }}')
    await page.getByRole('button', { name: /send 2 messages/i }).click()

    await expect(page.getByRole('heading', { name: 'Sending 2 messages' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'View in history' })).toHaveAttribute(
      'href',
      /\/dashboard\/messaging\/history\?batch=[a-f\d]{24}/
    )
    await expect(page.getByText('Recent bulk sends')).toBeVisible()

    const panel = page.locator('.frame').first()
    await panel.getByRole('button', { name: 'Cancel send' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Cancel send' }).click()

    await expect(panel.getByText('Cancelled.')).toBeVisible()
    await expect(panel.getByRole('button', { name: 'Pause' })).toHaveCount(0)
  })

  test('offers a downloadable sample CSV', async ({ page, context }) => {
    await authenticate(context)
    await mockApi(page)
    await gotoBulkPage(page)

    const link = page.getByRole('link', { name: /download a sample csv/i })
    await expect(link).toBeVisible()
    await expect(link).toHaveAttribute('download', '')
    await expect(
      page.getByRole('link', { name: /download a sample excel file/i })
    ).toHaveAttribute('href', '/samples/bulk-sms-sample.xlsx')

    // The file must actually be served, not just linked.
    const response = await page.request.get('/samples/bulk-sms-sample.csv')
    expect(response.status()).toBe(200)
    const body = await response.text()
    expect(body).toContain('name,phone,order_id,total')
    expect(body).toContain('+14155550101')

    const workbook = await page.request.get('/samples/bulk-sms-sample.xlsx')
    expect(workbook.status()).toBe(200)
  })

  test('states the file size limit in human terms', async ({
    page,
    context,
  }) => {
    await authenticate(context)
    await mockApi(page)
    await gotoBulkPage(page)

    // The old copy printed the raw byte count ("max 1048576 bytes").
    await expect(page.getByText('1048576')).toHaveCount(0)
    await expect(page.getByText(/Up to 5 MB/)).toBeVisible()
  })

  test('the parsed-CSV table does not widen the page at 375px', async ({
    page,
    context,
  }) => {
    await page.setViewportSize({ width: 375, height: 800 })
    await authenticate(context)
    await mockApi(page)
    await gotoBulkPage(page)

    // A wide table is the obvious way to reintroduce the sideways-scroll bug,
    // and it only exists once a file has been parsed.
    await uploadCsv(page, CSV_WITH_PROBLEM_ROWS)
    await expect(page.getByText('5 rows, 4 columns')).toBeVisible()

    const { scrollWidth, innerWidth } = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }))
    expect(scrollWidth).toBeLessThanOrEqual(innerWidth)
  })

  test('warns when the template references a missing column', async ({
    page,
    context,
  }) => {
    await authenticate(context)
    await mockApi(page)
    await gotoBulkPage(page)

    await uploadCsv(page, CSV_WITH_PROBLEM_ROWS)
    await selectDevice(page)

    await page.getByLabel('Message template').fill('Hi {{ nickname }}')

    await expect(page.getByText(/Unknown column reference/)).toBeVisible()
    await expect(page.getByText(/no column named "nickname"/)).toBeVisible()
  })

  // The columns used to be read off the first parsed row rather than the
  // header. papaparse only assigns keys for values actually present, so a
  // short first row made every column after it vanish: the phone column could
  // not be selected and the whole file was unusable.
  test('keeps every column when the first data row is short', async ({
    page,
    context,
  }) => {
    await authenticate(context)
    await mockApi(page)
    await gotoBulkPage(page)

    await uploadCsv(
      page,
      [
        'name,phone,order_id',
        'Missing Everything Else',
        'Bob Martinez,+16475550187,ORD-1044',
      ].join('\n')
    )

    await expect(page.getByText('2 rows, 3 columns')).toBeVisible()

    // The real proof: the phone column was still detected and mapped, which is
    // impossible if the column list came from that first row.
    await expect(page.getByLabel('Phone number column')).toContainText('phone')
    await expect(page.getByText('1 will receive a message')).toBeVisible()
  })

  test('explains why another file type was rejected', async ({ page, context }) => {
    await authenticate(context)
    await mockApi(page)
    await gotoBulkPage(page)

    // Rejected drops used to return silently, so nothing happened and nothing
    // said why.
    await page.locator('input[type="file"]').setInputFiles({
      name: 'contacts.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('not a csv'),
    })

    await expect(page.getByText(/is not a CSV or Excel file/)).toBeVisible()
  })

  test('rejects a drop of two CSVs instead of using only the first', async ({
    page,
    context,
  }) => {
    await authenticate(context)
    await mockApi(page)
    await gotoBulkPage(page)

    // react-dropzone 20 keeps the first file of a multi-file drop, which
    // would load one file with no word about the other.
    const dataTransfer = await page.evaluateHandle((csv) => {
      const dt = new DataTransfer()
      dt.items.add(new File([csv], 'a.csv', { type: 'text/csv' }))
      dt.items.add(new File([csv], 'b.csv', { type: 'text/csv' }))
      return dt
    }, CSV_WITH_PROBLEM_ROWS)
    await page
      .locator('input[type="file"]')
      .locator('..')
      .dispatchEvent('drop', { dataTransfer })

    await expect(page.getByText('Drop one file at a time.')).toBeVisible()
    await expect(page.getByText('a.csv')).toHaveCount(0)
  })

  test('rejects a drop of one CSV and one other file', async ({
    page,
    context,
  }) => {
    await authenticate(context)
    await mockApi(page)
    await gotoBulkPage(page)

    const dataTransfer = await page.evaluateHandle((csv) => {
      const dt = new DataTransfer()
      dt.items.add(new File([csv], 'a.csv', { type: 'text/csv' }))
      dt.items.add(new File(['x'], 'notes.txt', { type: 'text/plain' }))
      return dt
    }, CSV_WITH_PROBLEM_ROWS)
    await page
      .locator('input[type="file"]')
      .locator('..')
      .dispatchEvent('drop', { dataTransfer })

    await expect(page.getByText('Drop one file at a time.')).toBeVisible()
    await expect(page.getByText('a.csv')).toHaveCount(0)
  })

  test('accepts a CSV while a page translator has rewritten the text', async ({
    page,
    context,
  }) => {
    await authenticate(context)
    await mockApi(page)
    await gotoBulkPage(page)

    // Same DOM change Chrome Translate makes: each text node becomes <font><font>.
    await page.evaluate(() => {
      const root = document.getElementById('main-content')!
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      const nodes: Text[] = []
      while (walker.nextNode()) nodes.push(walker.currentNode as Text)
      nodes.forEach((node) => {
        const outer = document.createElement('font')
        const inner = document.createElement('font')
        inner.textContent = node.nodeValue
        outer.appendChild(inner)
        node.parentNode!.replaceChild(outer, node)
      })
    })

    await uploadCsv(page, CSV_WITH_PROBLEM_ROWS)

    await expect(page.getByText('5 rows, 4 columns')).toBeVisible()
    await expect(page.getByText(/couldn.t load/)).toHaveCount(0)
  })
})
