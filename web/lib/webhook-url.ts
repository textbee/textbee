import * as z from 'zod'

const HOSTED_API_HOST = 'api.textbee.dev'
const N8N_TEST_PATH = '/webhook-test/'

export const OWN_API_URL_MESSAGE =
  "This is textbee's own address. Enter the address of the app or tool that should receive your messages."

function parse(value: string | undefined): URL | null {
  try {
    return new URL(value ?? '')
  } catch {
    return null
  }
}

/** n8n serves test webhooks under /webhook-test/, and only while its editor listens. */
export const isN8nTestUrl = (value: string) =>
  parse(value)?.pathname.includes(N8N_TEST_PATH) ?? false

export function toN8nProductionUrl(value: string) {
  const url = parse(value)
  if (!url) return value
  url.pathname = url.pathname.replace(N8N_TEST_PATH, '/webhook/')
  return url.toString()
}

/** Same rule as isOwnApiUrl in the api, which refuses this address too. */
export function isOwnApiUrl(
  value: string,
  apiBase = process.env.NEXT_PUBLIC_API_BASE_URL,
) {
  const url = parse(value)
  if (!url) return false
  if (url.hostname === HOSTED_API_HOST) return true
  return url.host === parse(apiBase)?.host && /^\/api\/v\d+(\/|$)/.test(url.pathname)
}

/** An own address that is already saved stays valid, so other edits still save. */
export const deliveryUrlSchema = (savedUrl?: string) =>
  z
    .string()
    .url({ message: 'Please enter a valid URL' })
    .refine((value) => value === savedUrl || !isOwnApiUrl(value), {
      message: OWN_API_URL_MESSAGE,
    })
