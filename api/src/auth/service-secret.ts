import { createHash, timingSafeEqual } from 'crypto'

// The header the hosted MCP server sends on its calls to this API
export const SERVICE_SECRET_HEADER = 'x-textbee-service-secret'

/** The shared secret of the hosted MCP server, or '' when app connections are off. */
export const appConnectionsServiceSecret = (): string =>
  process.env.APP_CONNECTIONS_SERVICE_SECRET?.trim() ?? ''

const digest = (value: string) =>
  createHash('sha256').update(value, 'utf8').digest()

/**
 * True only when the secret is set and the value equals it. Compares SHA-256
 * digests, so the compare takes the same time for any length.
 */
export function serviceSecretMatches(value: unknown): boolean {
  const secret = appConnectionsServiceSecret()
  if (!secret || typeof value !== 'string' || value === '') return false
  return timingSafeEqual(digest(value), digest(secret))
}
