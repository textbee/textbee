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

// `docker run --env-file` keeps quotes and inline comments as part of the value.
// A secret may start with #, so only "# " counts as a comment there.
const plainValue = (raw: string | undefined): string => {
  const value = (raw ?? '').trim()
  if (/^#(\s|$)/.test(value)) return ''
  return value
    .split(/\s#/)[0]
    .trim()
    .replace(/^(["'])(.*)\1$/, '$2')
    .trim()
}

/** True only when all are blank, so a half-filled setup still fails at start. */
export const firebaseIsBlank = (env: Env): boolean =>
  [
    env.FIREBASE_PROJECT_ID,
    env.FIREBASE_PRIVATE_KEY,
    env.FIREBASE_CLIENT_EMAIL,
  ].every((value) => !plainValue(value))

/** Errors stop the API at boot. Warnings are only logged. */
export function runStartupChecks(env: Env): StartupChecks {
  const errors: string[] = []
  const warnings: string[] = []

  const jwtSecret = plainValue(env.JWT_SECRET)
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
    TURNSTILE_TEST_SECRET.test(plainValue(env.CLOUDFLARE_TURNSTILE_SECRET_KEY))
  ) {
    warnings.push(
      'CLOUDFLARE_TURNSTILE_SECRET_KEY is a Cloudflare test key, which gives every request the same result. Use your own key on a public server.',
    )
  }

  if (
    // On when unset, else the values that count as on
    ['', 'true', '1'].includes(plainValue(env.DEVICE_LINKS_ENABLED).toLowerCase()) &&
    !plainValue(env.APP_PUBLIC_URL) &&
    !plainValue(env.FRONTEND_URL)
  ) {
    warnings.push(
      'Phone sign-in stays off because APP_PUBLIC_URL is not set. Set it to the address of your dashboard.',
    )
  }

  if (firebaseIsBlank(env)) {
    if (['true', '1'].includes(plainValue(env.REQUIRE_FIREBASE).toLowerCase())) {
      errors.push(
        'REQUIRE_FIREBASE is on, but the FIREBASE_* values are empty. Set them, or set REQUIRE_FIREBASE to false to run without push.',
      )
    }
    // Read as the setting itself is read: there a quoted value, or one with a
    // comment, is not true
    if (
      !['', 'true', '1'].includes(
        (env.POLL_MODE_ENABLED ?? '').trim().toLowerCase(),
      )
    ) {
      warnings.push(
        'No device can get messages: the FIREBASE_* values are empty and POLL_MODE_ENABLED is not true. Set it to true, without quotes or a comment, or set the FIREBASE_* values.',
      )
    }
  }

  if (parseProxyHops(env.TRUST_PROXY_HOPS) === undefined) {
    warnings.push(
      `TRUST_PROXY_HOPS must be a whole number, 0 or more. Using ${DEFAULT_PROXY_HOPS}.`,
    )
  }

  return { errors, warnings }
}

const parseProxyHops = (raw: string | undefined): number | undefined => {
  const value = plainValue(raw)
  if (value === '') return DEFAULT_PROXY_HOPS
  return /^\d{1,2}$/.test(value) ? Number(value) : undefined
}

/** How many reverse proxies in front of the API may set the caller's address. */
export const trustProxyHops = (env: Env): number =>
  parseProxyHops(env.TRUST_PROXY_HOPS) ?? DEFAULT_PROXY_HOPS
