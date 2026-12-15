import type { Page, Route } from '@playwright/test'
import {
  mockApiKeys,
  mockBillingPlans,
  mockConversations,
  mockDevices,
  mockMessages,
  mockStats,
  mockSubscription,
  mockUser,
  mockWebhookNotifications,
  mockWebhooks,
} from '../test/fixtures'

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({
    status,
    contentType: 'application/json',
    body: JSON.stringify(body),
  })

// Intercept EVERY call to the backend (`/api/v1/**`) and serve fixtures. Because
// the app is pointed at a backend host that nothing listens on, this guarantees
// no request ever reaches a real backend during e2e.
export type MockApiOverrides = {
  /** Serve a different subscription payload, e.g. the free-user shape. */
  subscription?: unknown
  /** Fail POST /billing/checkout with this message, to exercise the error state. */
  checkoutError?: string
}

// Bulk jobs keep their state for the page, so a started job can be paused
// and cancelled.
function bulkJobRoutes() {
  const jobs = new Map<string, Record<string, unknown>>()
  return (route: Route, path: string): Promise<void> | null => {
    const method = route.request().method()
    if (path === '/gateway/bulk-jobs' && method === 'POST') {
      // Hex ids, so the history link carries a valid batch filter
      const id = String(jobs.size + 1).padStart(24, 'b')
      jobs.set(id, {
        id,
        status: 'draft',
        totalRows: 0,
        validRows: 0,
        queuedCount: 0,
        sentCount: 0,
        deliveredCount: 0,
        failedCount: 0,
        cancelledCount: 0,
        createdAt: new Date().toISOString(),
        smsBatchId: null,
      })
      return json(route, { id, status: 'draft' }, 201)
    }
    if (path === '/gateway/bulk-jobs' && method === 'GET') {
      const started = [...jobs.values()].filter((job) => job.status !== 'draft')
      return json(route, { data: started.reverse() })
    }
    const match = path.match(/^\/gateway\/bulk-jobs\/([^/]+)(?:\/(\w+))?$/)
    const job = match && jobs.get(match[1])
    if (!match || !job) return null
    const action = match[2]
    if (!action) return json(route, { data: job })
    if (action === 'rows') {
      const rows = route.request().postDataJSON().rows as unknown[]
      job.totalRows = (job.totalRows as number) + rows.length
      job.validRows = (job.validRows as number) + rows.length
      return json(route, {
        accepted: rows.length,
        duplicates: 0,
        invalid: [],
        totalRows: job.totalRows,
      })
    }
    if (action === 'start') {
      Object.assign(job, {
        status: 'running',
        queuedCount: job.validRows,
        startedAt: new Date().toISOString(),
        smsBatchId: String(match[1]).replace(/b/g, 'c'),
      })
      return json(route, { id: job.id, status: 'queued', smsBatchId: job.smsBatchId }, 202)
    }
    if (action === 'pause') Object.assign(job, { status: 'paused' })
    if (action === 'resume') Object.assign(job, { status: 'running' })
    if (action === 'cancel') {
      Object.assign(job, {
        status: 'cancelled',
        cancelledCount: job.queuedCount,
        queuedCount: 0,
      })
    }
    return json(route, { data: job })
  }
}

export async function mockApi(page: Page, overrides: MockApiOverrides = {}) {
  const bulkJobs = bulkJobRoutes()
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname.replace('/api/v1', '')
    const bulkJobReply = bulkJobs(route, path)
    if (bulkJobReply) return bulkJobReply

    // Create a per-invocation device-state copy before routing
    const devicesCopy = mockDevices.map((d) => ({ ...d }))

    // Kept in-origin so following the redirect does not leave the test app.
    if (path === '/billing/checkout') {
      if (overrides.checkoutError) {
        return json(route, { message: overrides.checkoutError }, 400)
      }
      return json(route, { redirectUrl: '/dashboard?polar-checkout-mock=1' })
    }

    if (path === '/auth/who-am-i') return json(route, { data: mockUser })
    if (path === '/auth/correct-email')
      return json(route, { eligible: false, reason: 'verified' })
    if (path === '/billing/current-subscription')
      return json(route, overrides.subscription ?? mockSubscription)
    if (path === '/billing/plans') return json(route, mockBillingPlans)
    if (path === '/gateway/devices') return json(route, { data: devicesCopy })
    if (path === '/gateway/stats') return json(route, { data: mockStats })
    if (path === '/webhooks') return json(route, { data: mockWebhooks })
    if (path === '/webhooks/notifications')
      return json(route, mockWebhookNotifications)
    if (path === '/auth/api-keys') return json(route, { data: mockApiKeys })
    // Today's production API has no phone sign-in routes
    if (path === '/auth/device-link-settings')
      return json(route, { message: 'Not Found', statusCode: 404 }, 404)
    if (path === '/gateway/conversations') return json(route, mockConversations)
    if (path === '/gateway/conversations/unread-count')
      return json(route, { data: { count: 1 } })
    if (path === '/gateway/conversations/read')
      return route.fulfill({ status: 204 })
    if (path === '/gateway/messages') {
      // A thread asks for one contact: serve only that contact's messages
      const contact = new URL(route.request().url()).searchParams.get('contact')
      if (!contact) return json(route, mockMessages)
      const data = mockMessages.data.filter(
        (m) => (m.type === 'sent' ? m.recipient : m.sender) === contact
      )
      return json(route, { data, meta: { nextCursor: null, hasMore: false } })
    }

    // Sends are device-agnostic now: the id travels in the body.
    if (path === '/gateway/send-sms' || path === '/gateway/send-bulk-sms')
      return json(route, { data: { success: true } })

    const setDefault = path.match(/\/gateway\/devices\/([^/]+)\/set-default/)
    if (setDefault) {
      const device = devicesCopy.find((d) => d._id === setDefault[1])
      if (!device) {
        return json(route, { error: 'Device not found' }, 404)
      }
      devicesCopy.forEach((d) => {
        d.isDefault = d._id === setDefault[1]
      })
      return json(route, { data: { ...device, isDefault: true } })
    }

    // The dashboard asks which messaging implementation to render. Answering
    // "engine off" keeps these tests on the built-in messages, which is what the
    // localStorage suppression in session.ts silences. Stated explicitly rather
    // than relying on the unmapped fallback below, so a change there cannot
    // quietly move every test onto the engine path.
    if (path === '/notifications/feed')
      return json(route, {
        engineEnabled: false,
        settings: null,
        notifications: [],
      })

    // Any unmapped backend call still gets a benign mocked response so the test
    // cannot fall through to a real backend.
    return json(route, { data: [] })
  })
}
