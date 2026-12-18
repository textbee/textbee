import { createHash, randomBytes, timingSafeEqual } from 'crypto'
import {
  APP_CONNECTION_KINDS,
  AppConnectionKind,
} from './schemas/app-connection.schema'

export const DEFAULT_RETURN_URL = 'https://mcp.textbee.dev/oauth/return'
export const DEFAULT_IDLE_DAYS = 90
export const NAME_MAX = 60
const HOST_MAX = 253

// 16 random bytes for the id, 32 for each secret, all base64url
const ID_PATTERN = /^[A-Za-z0-9_-]{22}$/
const SECRET_PATTERN = /^[A-Za-z0-9_-]{43}$/
const CLIENT_KEY_PATTERN = /^[0-9a-f]{24}$/
// C0, DEL and C1 control characters, and the Unicode line separators
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/
const HOST_LABEL = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?'
const HOST_NAME = new RegExp(`^${HOST_LABEL}(?:\\.${HOST_LABEL})*$`, 'i')
// A host with an optional port, an IPv6 address in brackets, or a scheme
// name such as anysphere.cursor-mcp. Never spaces, slashes or quotes.
const RETURN_HOST = /^[A-Za-z0-9._~:+\-[\]]+$/

export const newPublicId = () => randomBytes(16).toString('base64url')
export const newSecret = () => randomBytes(32).toString('base64url')
export const sha256 = (value: string) =>
  createHash('sha256').update(value, 'utf8').digest('hex')

/** Compares a presented secret with a stored SHA-256 hex digest in constant time. */
export function secretMatches(
  secret: string,
  storedSha256: string | undefined,
): boolean {
  if (!storedSha256) return false
  const a = Buffer.from(sha256(secret), 'hex')
  const b = Buffer.from(storedSha256, 'hex')
  return a.length === b.length && timingSafeEqual(a, b)
}

export const isPublicId = (value: unknown): value is string =>
  typeof value === 'string' && ID_PATTERN.test(value)

const isSecret = (value: unknown): value is string =>
  typeof value === 'string' && SECRET_PATTERN.test(value)

/** The MCP return pages a request may name, from APP_CONNECTIONS_RETURN_URLS. */
export function allowedReturnUrls(): Set<string> {
  const raw = process.env.APP_CONNECTIONS_RETURN_URLS?.trim()
  const list = (raw ? raw.split(',') : [DEFAULT_RETURN_URL])
    .map((url) => url.trim())
    .filter(isReturnPage)
  return new Set(list)
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

// An absolute https URL, or http on this machine for local development
function isReturnPage(value: string): boolean {
  try {
    const url = new URL(value)
    return (
      url.protocol === 'https:' ||
      (url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname))
    )
  } catch {
    return false
  }
}

/** Days without use after which the clean-up job revokes a connection key. */
export function idleDays(): number {
  const raw = process.env.APP_CONNECTION_IDLE_DAYS?.trim()
  const days = raw ? Number(raw) : NaN
  return Number.isFinite(days) && days > 0 ? days : DEFAULT_IDLE_DAYS
}

export type CreateInput = {
  appName: string
  nameConfirmed: boolean
  claimedName?: string
  kind: AppConnectionKind
  identityHost?: string
  returnHost: string
  returnUrl: string
  clientKey: string
}

export type ParseResult<T> =
  { ok: true; value: T } | { ok: false; field: string }

const bad = (field: string): { ok: false; field: string } => ({
  ok: false,
  field,
})

const isName = (value: unknown, min: number) =>
  typeof value === 'string' &&
  [...value].length >= min &&
  [...value].length <= NAME_MAX &&
  !CONTROL.test(value)

/** Checks the body of POST /auth/app-connections against the field rules. */
export function parseCreateBody(body: unknown): ParseResult<CreateInput> {
  if (!body || typeof body !== 'object' || Array.isArray(body))
    return bad('body')
  const input = body as Record<string, unknown>

  const appName =
    typeof input.appName === 'string' ? input.appName.trim() : input.appName
  if (!isName(appName, 1)) return bad('appName')

  if (typeof input.nameConfirmed !== 'boolean') return bad('nameConfirmed')

  let claimedName: string | undefined
  if (input.claimedName !== undefined && input.claimedName !== null) {
    const trimmed =
      typeof input.claimedName === 'string'
        ? input.claimedName.trim()
        : input.claimedName
    if (!isName(trimmed, 0)) return bad('claimedName')
    claimedName = (trimmed as string) || undefined
  }

  if (!APP_CONNECTION_KINDS.includes(input.kind as AppConnectionKind))
    return bad('kind')

  let identityHost: string | undefined
  if (input.identityHost !== undefined && input.identityHost !== null) {
    if (
      typeof input.identityHost !== 'string' ||
      input.identityHost.length > HOST_MAX ||
      !HOST_NAME.test(input.identityHost)
    ) {
      return bad('identityHost')
    }
    identityHost = input.identityHost.toLowerCase()
  }

  if (
    typeof input.returnHost !== 'string' ||
    input.returnHost.length < 1 ||
    input.returnHost.length > HOST_MAX ||
    !RETURN_HOST.test(input.returnHost)
  ) {
    return bad('returnHost')
  }

  if (
    typeof input.returnUrl !== 'string' ||
    !allowedReturnUrls().has(input.returnUrl)
  ) {
    return bad('returnUrl')
  }

  if (
    typeof input.clientKey !== 'string' ||
    !CLIENT_KEY_PATTERN.test(input.clientKey)
  ) {
    return bad('clientKey')
  }

  return {
    ok: true,
    value: {
      appName: appName as string,
      nameConfirmed: input.nameConfirmed,
      ...(claimedName !== undefined && { claimedName }),
      kind: input.kind as AppConnectionKind,
      ...(identityHost !== undefined && { identityHost }),
      returnHost: input.returnHost,
      returnUrl: input.returnUrl,
      clientKey: input.clientKey,
    },
  }
}

/** The two secrets of a collect, or null when either is missing or malformed. */
export function parseCollectBody(
  body: unknown,
): { collectToken: string; approvalSecret: string } | null {
  if (!body || typeof body !== 'object') return null
  const { collectToken, approvalSecret } = body as Record<string, unknown>
  if (!isSecret(collectToken) || !isSecret(approvalSecret)) return null
  return { collectToken, approvalSecret }
}

const UNCONFIRMED = ' (unconfirmed)'

type NamedConnection = {
  appName: string
  nameConfirmed: boolean
  claimedName?: string | null
  kind: AppConnectionKind
}

// textbee knows the app, or the app came back through a known desktop
// scheme (kind app with no name of its own)
const hasKnownName = (connection: NamedConnection) =>
  connection.nameConfirmed ||
  (connection.kind === 'app' && !connection.claimedName)

/**
 * The key name: the app name when textbee knows it. Else the app's own
 * name, marked as unconfirmed. The mark is never cut off.
 */
export function connectionKeyName(connection: NamedConnection): string {
  if (hasKnownName(connection)) {
    return [...connection.appName].slice(0, NAME_MAX).join('')
  }
  const name = connection.claimedName || connection.appName
  return (
    [...name].slice(0, NAME_MAX - UNCONFIRMED.length).join('') + UNCONFIRMED
  )
}

const REF_MAX = 40

/** The ref value of the connect link, such as connect-claude. */
export function connectionRef(connection: NamedConnection): string {
  const name = hasKnownName(connection)
    ? connection.appName
    : connection.claimedName || connection.appName
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, REF_MAX)
    .replace(/^-+|-+$/g, '')
  return slug ? `connect-${slug}` : 'connect'
}

/**
 * The key name for the email. A name textbee does not know gets spaces in
 * place of dots and slashes, so it cannot read as a web address or a link.
 */
export function emailKeyName(connection: NamedConnection): string {
  const keyName = connectionKeyName(connection)
  if (hasKnownName(connection)) return keyName
  return keyName
    .replace(/[./\\]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}
