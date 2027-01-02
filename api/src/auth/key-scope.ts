import { HttpException, HttpStatus } from '@nestjs/common'
import {
  APP_CONNECTION_KEY_SOURCE,
  DEVICE_LINK_KEY_SOURCE,
  SHEETS_APP_SCOPE,
} from './schemas/api-key.schema'

export const KEY_SCOPE_ERROR = {
  error: 'This key works only for its own phone.',
  code: 'KEY_SCOPE',
} as const

export const REPLACED_KEY_SEND_ERROR = {
  error: 'This device now runs in the new textbee app. Send your messages from there.',
  code: 'DEVICE_MOVED',
} as const

export const APP_CONNECTION_SCOPE_ERROR = {
  error: 'This key works only for SMS, messages, conversations, bulk send control, devices, account totals, templates, plan usage and webhooks.',
  code: 'KEY_SCOPE',
} as const

export const SHEETS_SCOPE_ERROR = {
  error: 'This key works only for bulk sends, messages, devices, templates and plan usage.',
  code: 'KEY_SCOPE',
} as const

// Routes an app connection key may call. When a hosted MCP tool needs a new
// route, add it here in the same change, with a test.
export const APP_CONNECTION_ROUTES: ReadonlySet<string> = new Set([
  'POST /gateway/send-sms',
  'GET /gateway/messages',
  'GET /gateway/devices',
  'GET /billing/usage',
  'GET /gateway/stats',
  'GET /gateway/conversations',
  'GET /gateway/conversations/unread-count',
  'POST /gateway/conversations/read',
  // Bulk control only: creating, filling, starting and resuming a bulk send
  // stay out
  'GET /gateway/bulk-jobs',
  'GET /gateway/bulk-jobs/:id',
  'POST /gateway/bulk-jobs/:id/pause',
  'POST /gateway/bulk-jobs/:id/cancel',
  // Templates hold no secrets and belong to the account, so DELETE is in too
  'GET /gateway/templates',
  'POST /gateway/templates',
  'PATCH /gateway/templates/:id',
  'DELETE /gateway/templates/:id',
  // The secret is hidden from these keys, and the owner gets an email when
  // one adds a webhook on a new host or changes an address. DELETE works only
  // on webhooks the same app added; the webhook controller checks that.
  'GET /webhooks',
  'GET /webhooks/:webhookId',
  'POST /webhooks',
  'PATCH /webhooks/:webhookId',
  'DELETE /webhooks/:webhookId',
  // Ends only older keys of the same app on the same account, and needs the
  // service secret too
  'POST /auth/app-connections/revoke-older',
])

// Routes the key of textbee for Google Sheets may call, in place of the list above
export const SHEETS_ROUTES: ReadonlySet<string> = new Set([
  'POST /gateway/bulk-jobs',
  'POST /gateway/bulk-jobs/:id/rows',
  'POST /gateway/bulk-jobs/:id/start',
  'GET /gateway/bulk-jobs',
  'GET /gateway/bulk-jobs/:id',
  'POST /gateway/bulk-jobs/:id/pause',
  'POST /gateway/bulk-jobs/:id/resume',
  'POST /gateway/bulk-jobs/:id/cancel',
  'GET /gateway/messages',
  'GET /gateway/devices',
  'GET /gateway/templates',
  'GET /billing/usage',
])

// Routes a phone sign-in key may call, besides the routes of its own device
const ACCOUNT_ROUTES = new Set([
  'GET /auth/who-am-i',
  'GET /gateway/stats',
  'GET /billing/current-subscription',
])

const VERSION_PREFIX = /^\/api\/v\d+(?=\/)/i
const DEVICE_ROUTE = '/gateway/devices/:id'
// A phone key must not make its device the one that sends without a deviceId
const REFUSED_DEVICE_ROUTES = new Set([`${DEVICE_ROUTE}/set-default`])
// A key revoked by a takeover must not send from the device it lost
const REPLACED_KEY_SEND_ROUTES = new Set([
  `POST ${DEVICE_ROUTE}/send-sms`,
  `POST ${DEVICE_ROUTE}/sendSMS`,
  `POST ${DEVICE_ROUTE}/send-bulk-sms`,
])
// The routes of its own device the released app calls with a key revoked by
// a takeover. Each is served as a replaced install.
const REPLACED_KEY_DEVICE_ROUTES = new Set([
  `POST ${DEVICE_ROUTE}/heartbeat`,
  `PATCH ${DEVICE_ROUTE}`,
  `POST ${DEVICE_ROUTE}/receive-sms`,
  `PATCH ${DEVICE_ROUTE}/sms-status`,
  `GET ${DEVICE_ROUTE}/messages/pending`,
  `POST ${DEVICE_ROUTE}/messages/claim`,
  `POST ${DEVICE_ROUTE}/disconnect`,
  `GET ${DEVICE_ROUTE}/messages`,
  ...REPLACED_KEY_SEND_ROUTES,
])

type ScopedKey = {
  source?: string
  linkedDevice?: unknown
  revokedAt?: unknown
  appScope?: string
}

type RoutedRequest = {
  method?: string
  route?: { path?: unknown }
  params?: Record<string, unknown>
}

/**
 * Whether a sign-in key may call the route the request matched. Reads the
 * route pattern the router chose, not the raw path, so a path spelled
 * another way cannot pass as an allowed one.
 */
export function signInKeyAllows(request: RoutedRequest, linkedDevice: unknown): boolean {
  const pattern = request?.route?.path
  const method = String(request?.method ?? '').toUpperCase()
  if (typeof pattern !== 'string' || !method) return false
  const path = pattern.replace(VERSION_PREFIX, '')

  if (ACCOUNT_ROUTES.has(`${method} ${path}`)) return true

  const ownDevice =
    linkedDevice != null &&
    typeof request.params?.id === 'string' &&
    request.params.id.toLowerCase() === String(linkedDevice).toLowerCase()
  if (!ownDevice) return false
  if (path === DEVICE_ROUTE) return method === 'GET' || method === 'PATCH'
  if (REFUSED_DEVICE_ROUTES.has(path)) return false
  return path.startsWith(`${DEVICE_ROUTE}/`)
}

/**
 * Whether a sign-in key revoked by a takeover may call the route the request
 * matched: the account routes, and a short list of its own device's routes.
 * The send routes pass here and are refused with 403 by assertKeyScope.
 */
export function replacedSignInKeyAllows(request: RoutedRequest, linkedDevice: unknown): boolean {
  const pattern = request?.route?.path
  const method = String(request?.method ?? '').toUpperCase()
  if (typeof pattern !== 'string' || !method) return false
  const route = `${method} ${pattern.replace(VERSION_PREFIX, '')}`
  if (ACCOUNT_ROUTES.has(route)) return true
  const ownDevice =
    linkedDevice != null &&
    typeof request.params?.id === 'string' &&
    request.params.id.toLowerCase() === String(linkedDevice).toLowerCase()
  return ownDevice && REPLACED_KEY_DEVICE_ROUTES.has(route)
}

/**
 * Whether an app connection key may call the route the request matched. A key
 * with a scope this server does not know may call nothing.
 */
export function appConnectionKeyAllows(request: RoutedRequest, appScope?: string): boolean {
  const pattern = request?.route?.path
  const method = String(request?.method ?? '').toUpperCase()
  if (typeof pattern !== 'string' || !method) return false
  const path = pattern.replace(VERSION_PREFIX, '')
  const route = `${method} ${path}`
  if (!appScope) return APP_CONNECTION_ROUTES.has(route)
  return appScope === SHEETS_APP_SCOPE && SHEETS_ROUTES.has(route)
}

/**
 * Throws 403 KEY_SCOPE when a server-made key calls a route outside its list,
 * and 403 DEVICE_MOVED when a sign-in key revoked by a takeover sends.
 */
export function assertKeyScope(request: RoutedRequest, apiKey: ScopedKey): void {
  if (apiKey?.source === DEVICE_LINK_KEY_SOURCE) {
    if (!signInKeyAllows(request, apiKey.linkedDevice)) {
      throw new HttpException(KEY_SCOPE_ERROR, HttpStatus.FORBIDDEN)
    }
    const route = `${String(request.method).toUpperCase()} ${String(request.route?.path).replace(VERSION_PREFIX, '')}`
    if (apiKey.revokedAt && REPLACED_KEY_SEND_ROUTES.has(route)) {
      throw new HttpException(REPLACED_KEY_SEND_ERROR, HttpStatus.FORBIDDEN)
    }
    return
  }
  if (
    apiKey?.source === APP_CONNECTION_KEY_SOURCE &&
    !appConnectionKeyAllows(request, apiKey.appScope)
  ) {
    throw new HttpException(
      apiKey.appScope ? SHEETS_SCOPE_ERROR : APP_CONNECTION_SCOPE_ERROR,
      HttpStatus.FORBIDDEN,
    )
  }
}
