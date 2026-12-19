import { createHash, timingSafeEqual } from 'crypto'

// The header the services of textbee, such as the hosted MCP server, send on
// their calls to this API
export const SERVICE_SECRET_HEADER = 'x-textbee-service-secret'

// A shorter secret is too easy to guess, so it counts as not set
export const SERVICE_SECRET_MIN_LENGTH = 32

const configuredSecret = (): string =>
  process.env.APP_CONNECTIONS_SERVICE_SECRET?.trim() ?? ''

/** True when a secret is set but too short to turn app connections on. */
export const serviceSecretTooShort = (): boolean => {
  const secret = configuredSecret()
  return secret !== '' && secret.length < SERVICE_SECRET_MIN_LENGTH
}

/** The shared secret of the services of textbee, or '' when app connections are off. */
export const appConnectionsServiceSecret = (): string => {
  const secret = configuredSecret()
  return secret.length >= SERVICE_SECRET_MIN_LENGTH ? secret : ''
}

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
