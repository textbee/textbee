// Values that were printed in an example file or a guide, so anyone knows them
const PUBLISHED_JWT_SECRETS = new Set([
  'secret',
  'changeme',
  'change-me-to-a-long-random-string',
])
const JWT_SECRET_ADVISED_LENGTH = 32
// Cloudflare's documented test secrets: 1x always passes, 2x and 3x always fail
const TURNSTILE_TEST_SECRET = /^[123]x0{10}/
const DEFAULT_PROXY_HOPS = 1

type Env = Record<string, string | undefined>

export type StartupChecks = { errors: string[]; warnings: string[] }

// `docker run --env-file` keeps an inline comment as part of the value
const withoutComment = (value: string | undefined): string =>
  (value ?? '').split(/\s#/)[0].trim()

/** Errors stop the API at boot. Warnings are only logged. */
export function runStartupChecks(env: Env): StartupChecks {
  const errors: string[] = []
  const warnings: string[] = []

  const jwtSecret = withoutComment(env.JWT_SECRET)
  if (!jwtSecret) {
    errors.push(
      'JWT_SECRET is not set. Set it to a random value, for example the output of: openssl rand -hex 32',
    )
  } else if (PUBLISHED_JWT_SECRETS.has(jwtSecret.toLowerCase())) {
    errors.push(
      'JWT_SECRET has an example value. Set it to a random value, for example the output of: openssl rand -hex 32. Users must log in again after the change.',
    )
  } else if (jwtSecret.length < JWT_SECRET_ADVISED_LENGTH) {
    warnings.push(
      `JWT_SECRET is shorter than ${JWT_SECRET_ADVISED_LENGTH} characters. Use a longer random value, for example the output of: openssl rand -hex 32. Users must log in again after the change.`,
    )
  }

  if (
    TURNSTILE_TEST_SECRET.test(env.CLOUDFLARE_TURNSTILE_SECRET_KEY?.trim() ?? '')
  ) {
    warnings.push(
      'CLOUDFLARE_TURNSTILE_SECRET_KEY is a Cloudflare test key, so the bot check does not work. Use your own key on a public server.',
    )
  }

  if (parseProxyHops(env.TRUST_PROXY_HOPS) === undefined) {
    warnings.push(
      `TRUST_PROXY_HOPS must be a whole number, 0 or more. Using ${DEFAULT_PROXY_HOPS}.`,
    )
  }

  return { errors, warnings }
}

const parseProxyHops = (raw: string | undefined): number | undefined => {
  const value = withoutComment(raw)
  if (value === '') return DEFAULT_PROXY_HOPS
  return /^\d{1,2}$/.test(value) ? Number(value) : undefined
}

/** How many reverse proxies in front of the API may set the caller's address. */
export const trustProxyHops = (env: Env): number =>
  parseProxyHops(env.TRUST_PROXY_HOPS) ?? DEFAULT_PROXY_HOPS
