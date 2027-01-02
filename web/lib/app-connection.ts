// Connecting an AI app by sign-in: the answers of the app connection routes
// and the names the /connect-app page and the API keys page show.

import type { AppConnectionKind, ApiKey } from '@/lib/api/types'

// The name the hosted MCP server sends for an app on the user's computer
// that gave no name of its own
export const GENERIC_APP_NAME = 'an app on your computer'

// A request id: 16 random bytes in base64url
const CONNECTION_ID = /^[A-Za-z0-9_-]{22}$/

/** A request id as the page passes it on, or undefined for anything else. */
export function cleanConnectionId(value: unknown): string | undefined {
  return typeof value === 'string' && CONNECTION_ID.test(value) ? value : undefined
}

/**
 * The page of the hosted MCP server that connects a self-hosted textbee server
 * to the app of this request, or undefined while SELF_HOSTED_CONNECT_URL is not
 * set. Server only.
 */
export function selfHostedConnectUrl(id: string): string | undefined {
  const base = process.env.SELF_HOSTED_CONNECT_URL?.trim()
  if (!base || !URL.canParse(base)) return undefined
  const url = new URL(base)
  // http only for a server on the developer's own computer
  const local = url.protocol === 'http:' && url.hostname === 'localhost'
  if (url.protocol !== 'https:' && !local) return undefined
  url.searchParams.set('id', id)
  return url.toString()
}

// The textbee app for Zapier works only with the textbee cloud, so its sign-in
// offers no self-hosted server.
const ZAPIER_HOST = 'zapier.com'
// What connectionRef in the API puts in the address for Zapier
export const ZAPIER_REF = 'connect-zapier'
// The same for textbee for Google Sheets, which also works only with the cloud
export const SHEETS_REF = 'connect-google-sheets'
// Anyone can write a ref, so it only hides the self-hosted link
export const CLOUD_ONLY_REFS: readonly string[] = [ZAPIER_REF, SHEETS_REF]

/** The textbee app for Zapier. Its name is confirmed, unlike that of an AI app there. */
export function isZapierConnection(
  data: Pick<AppConnectionView, 'returnHost' | 'nameConfirmed'>
): boolean {
  return data.nameConfirmed && data.returnHost === ZAPIER_HOST
}

export interface AppConnectionAccount {
  email: string
  emailVerified: boolean
  deviceCount: number
}

// The answer to GET /auth/app-connections/:id. approved and denied mean this
// account decided and the app has not collected it yet: the page shows the
// buttons again.
export interface AppConnectionView {
  status: 'pending' | 'approved' | 'denied'
  appName: string
  nameConfirmed: boolean
  claimedName: string | null
  kind: AppConnectionKind
  identityHost: string | null
  returnHost: string
  // Set for an app whose key has its own list of abilities
  appScope: 'sheets' | null
  expiresAt: string
  account: AppConnectionAccount
}

// The answer to POST /auth/app-connections/:id/approve and /deny
export interface AppConnectionDecision {
  status: 'approved' | 'denied'
  returnUrl: string
}

// The error codes the page has a state for
export type AppConnectionError =
  | 'not_found'
  | 'other_account'
  | 'expired'
  | 'used'
  | 'account_blocked'

const KINDS: readonly string[] = ['known', 'web', 'local', 'app']
const textOrNull = (value: unknown) =>
  typeof value === 'string' && value.trim() ? value : null

/** The request from a GET answer, or null when the answer cannot be read. */
export function readView(data: unknown): AppConnectionView | null {
  const body = data as Record<string, unknown> | null | undefined
  if (!body || typeof body !== 'object') return null
  const account = body.account as Record<string, unknown> | null | undefined
  if (
    (body.status !== 'pending' && body.status !== 'approved' && body.status !== 'denied') ||
    typeof body.appName !== 'string' ||
    !body.appName.trim() ||
    typeof body.kind !== 'string' ||
    !KINDS.includes(body.kind) ||
    typeof body.returnHost !== 'string' ||
    !account ||
    typeof account !== 'object' ||
    typeof account.email !== 'string'
  ) {
    return null
  }
  return {
    status: body.status,
    appName: body.appName.trim(),
    nameConfirmed: body.nameConfirmed === true,
    claimedName: textOrNull(body.claimedName),
    kind: body.kind as AppConnectionKind,
    identityHost: textOrNull(body.identityHost),
    returnHost: body.returnHost,
    appScope: body.appScope === 'sheets' ? 'sheets' : null,
    expiresAt: typeof body.expiresAt === 'string' ? body.expiresAt : '',
    account: {
      email: account.email,
      // Unknown counts as fine: a note that does not apply is worse than none
      emailVerified: account.emailVerified !== false,
      deviceCount: typeof account.deviceCount === 'number' ? account.deviceCount : 1,
    },
  }
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1'])

/**
 * The address the browser opens after a decision: the MCP server page from
 * the API. https only, and http only on this computer for local testing;
 * null for anything else.
 */
export function safeReturnUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    if (url.protocol === 'https:') return url.toString()
    if (url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname)) return url.toString()
    return null
  } catch {
    return null
  }
}

/** The page state for an error answer, or null for an error to try again. */
export function connectionErrorOf(status: number | undefined, data: unknown): AppConnectionError | null {
  const code = (data as { error?: unknown } | null | undefined)?.error
  if (status === 404) return 'not_found'
  if (status === 409 && code === 'other_account') return 'other_account'
  if (status === 410) return code === 'used' ? 'used' : 'expired'
  if (status === 403 && code === 'account_blocked') return 'account_blocked'
  return null
}

// True when the name came from the app itself, so textbee cannot vouch for it
function ownName(view: Pick<AppConnectionView, 'appName' | 'nameConfirmed' | 'claimedName'>) {
  return !view.nameConfirmed && !!view.claimedName && view.appName === view.claimedName
}

/** {App} inside a sentence: the app's own name is in quotes. */
export function appLabel(
  view: Pick<AppConnectionView, 'appName' | 'nameConfirmed' | 'claimedName'>
): string {
  return ownName(view) ? `"${view.appName}"` : view.appName
}

/** {App} at the start of a sentence. */
export function appLabelStart(
  view: Pick<AppConnectionView, 'appName' | 'nameConfirmed' | 'claimedName'>
): string {
  return capitalizeGeneric(appLabel(view))
}

// Only the generic name starts with a small letter by design; an app's own
// name (goose, n8n) keeps its case
function capitalizeGeneric(text: string): string {
  return text.startsWith(GENERIC_APP_NAME)
    ? `A${text.slice(1)}`
    : text
}

/** The app to go back to: its name when textbee knows it, else "your app". */
export function returnTarget(
  view: Pick<AppConnectionView, 'appName' | 'nameConfirmed' | 'claimedName'> | null
): string {
  return view?.nameConfirmed ? appLabel(view) : 'your app'
}

/** The line under the title that says how sure textbee is of the name, or null. */
export function nameLine(view: AppConnectionView): string | null {
  if (view.nameConfirmed) return null
  if (view.identityHost) {
    const from = `textbee confirmed only that it comes from ${view.identityHost}.`
    return view.claimedName ? `It calls itself ${view.claimedName}. ${from}` : from
  }
  return view.claimedName ? 'textbee cannot confirm this name.' : null
}

/** Where the browser goes after a decision, as the page says it. */
export function returnLine(view: Pick<AppConnectionView, 'kind' | 'returnHost'>): string {
  if (view.kind === 'local') return 'After you allow, you return to the app on your computer.'
  if (view.kind === 'app') {
    return `After you allow, you return to an app on your computer (${view.returnHost}).`
  }
  return `After you allow, you return to ${view.returnHost}.`
}

/** Unknown web apps get a warning before Allow. */
export function needsWarning(view: Pick<AppConnectionView, 'kind' | 'nameConfirmed'>): boolean {
  return view.kind === 'web' && !view.nameConfirmed
}

const UNCONFIRMED_MARK = / \(unconfirmed\)$/

/** The name of an app connection key on the API keys page. */
export function connectedAppName(key: Pick<ApiKey, 'app' | 'name'>): string {
  const app = key.app
  // The key name carries "(unconfirmed)" for a name textbee cannot vouch for
  const name = app?.confirmed ? app.name : key.name?.trim() || app?.name || 'Connected app'
  // A local address never confirms a name, so the mark would be on every such app
  return capitalizeGeneric(app?.kind === 'local' ? name.replace(UNCONFIRMED_MARK, '') : name)
}

/** The app of a connection key inside a sentence: quoted when textbee cannot vouch for it. */
export function connectedAppLabel(key: Pick<ApiKey, 'app' | 'name'>): string {
  const app = key.app
  if (app?.confirmed) return app.name
  if (!app?.name || app.name === GENERIC_APP_NAME) return 'this app'
  return `"${app.name}"`
}

/** connectedAppLabel at the start of a sentence. */
export function connectedAppLabelStart(key: Pick<ApiKey, 'app' | 'name'>): string {
  const label = connectedAppLabel(key)
  return label === 'this app' ? 'This app' : label
}
