import { expect, test } from '@playwright/test'
import { authenticate } from './session'
import { mockApi } from './mock-api'

test.describe('conversations (mocked API, no real backend)', () => {
  test('opens a thread, marks it read and sends a reply from the last device', async ({
    page,
    context,
  }) => {
    await page.setViewportSize({ width: 1280, height: 900 })
    await authenticate(context)
    await mockApi(page)

    const reads: unknown[] = []
    const sends: unknown[] = []
    page.on('request', (request) => {
      if (request.method() !== 'POST') return
      if (request.url().endsWith('/gateway/conversations/read'))
        reads.push(request.postDataJSON())
      if (request.url().endsWith('/gateway/send-sms'))
        sends.push(request.postDataJSON())
    })

    await page.goto('/dashboard/messaging/conversations')

    const nav = page.getByRole('navigation', { name: 'Section navigation' })
    await expect(
      nav.getByRole('link', { name: 'Conversations 1 unread' })
    ).toHaveAttribute('aria-current', 'page')

    const list = page.getByRole('complementary', { name: 'Conversations' })
    await expect(list.getByText('Unread')).toHaveCount(1)
    await list.getByRole('button', { name: /\+15551234567/ }).click()

    await expect(page).toHaveURL(/contact=%2B15551234567/)
    const thread = page.getByRole('region', {
      name: 'Conversation with +15551234567',
    })
    await expect(thread.getByText('Reply from a customer')).toBeVisible()
    // Read up to the newest message shown
    await expect
      .poll(() => reads)
      .toEqual([{ contact: '+15551234567', readAt: expect.any(String) }])
    await expect(list.getByText('Unread')).toHaveCount(0)

    await thread.getByPlaceholder('Type a reply').fill('Thanks, on my way')
    await expect(thread.getByText('17 characters, 1 SMS part (standard)')).toBeVisible()
    await thread.getByRole('button', { name: 'Send', exact: true }).click()

    await expect.poll(() => sends).toEqual([
      {
        deviceId: 'device_1',
        recipients: ['+15551234567'],
        message: 'Thanks, on my way',
      },
    ])
    await expect(thread.getByPlaceholder('Type a reply')).toHaveValue('')
  })

  test('on mobile the thread covers the list and the back arrow returns', async ({
    page,
    context,
  }) => {
    await page.setViewportSize({ width: 375, height: 740 })
    await authenticate(context)
    await mockApi(page)
    await page.goto('/dashboard/messaging/conversations')

    // The list shows first, without the thread pane
    const list = page.getByRole('complementary', { name: 'Conversations' })
    await expect(list.getByRole('button', { name: /\+15557654321/ })).toBeVisible()
    await expect(page.locator('section[aria-label="Conversation"]')).toBeHidden()

    await list.getByRole('button', { name: /\+15557654321/ }).click()
    const thread = page.getByRole('region', {
      name: 'Conversation with +15557654321',
    })
    await expect(thread.getByText('Hello from textbee')).toBeVisible()
    await expect(list).toBeHidden()

    // The reply row fits the screen, with no horizontal scroll
    await expect(thread.getByPlaceholder('Type a reply')).toBeInViewport({ ratio: 1 })
    await expect(
      thread.getByRole('button', { name: 'Send', exact: true })
    ).toBeInViewport({ ratio: 1 })
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    ).toBeLessThanOrEqual(0)
    expect(
      await thread.evaluate((el) => el.scrollWidth - el.clientWidth)
    ).toBeLessThanOrEqual(0)
    // Focus moves into the thread that covers the list
    const back = thread.getByRole('button', { name: 'Back to conversations' })
    await expect(back).toBeFocused()

    // A long draft widens the count; it must not overlap the picker
    await thread.getByPlaceholder('Type a reply').fill('x'.repeat(1600))
    const picker = await thread.getByRole('button', { name: /^Send from/ }).boundingBox()
    const count = await thread.getByText('1600 characters, 11 SMS parts').boundingBox()
    expect(picker && count).toBeTruthy()
    const overlaps =
      picker!.x < count!.x + count!.width &&
      count!.x < picker!.x + picker!.width &&
      picker!.y < count!.y + count!.height &&
      count!.y < picker!.y + picker!.height
    expect(overlaps).toBe(false)
    await expect(
      thread.getByRole('button', { name: 'Send', exact: true })
    ).toBeInViewport({ ratio: 1 })

    await back.click()
    await expect(page).toHaveURL(/\/dashboard\/messaging\/conversations$/)
    const row = page.getByRole('button', { name: /\+15557654321/ })
    await expect(row).toBeVisible()
    // and returns to the row the thread came from
    await expect(row).toBeFocused()
  })

  test('History details open the conversation', async ({ page, context }) => {
    await authenticate(context)
    await mockApi(page)
    await page.goto('/dashboard/messaging/history')

    await page.getByText('Reply from a customer').click()
    await page.getByRole('link', { name: 'Open conversation' }).click()

    await expect(page).toHaveURL(/\/dashboard\/messaging\/conversations\?contact=%2B15551234567/)
    await expect(
      page
        .getByRole('region', { name: 'Conversation with +15551234567' })
        .getByText('Reply from a customer')
    ).toBeVisible()
  })
})
