import { apiPublicUrl } from '../mail/email-links'

const HOSTED_API_HOST = 'api.textbee.dev'

const parse = (url: string): URL | null => {
  try {
    return new URL(url)
  } catch {
    return null
  }
}

/** Host only, for emails. Many tools put a token in the path, not just in the query. */
export const deliveryHost = (deliveryUrl: string): string => {
  if (!deliveryUrl) return ''
  return parse(deliveryUrl)?.host || '[unparseable url]'
}

/** Whether someone else changed the address that the connected app gave its webhook. */
export const isAppAddressChanged = (webhook: {
  deliveryUrl?: string
  appDeliveryUrl?: string
}): boolean =>
  !!webhook.appDeliveryUrl && webhook.appDeliveryUrl !== webhook.deliveryUrl

/** n8n serves test webhooks under /webhook-test/, and only while its editor listens. */
export const isN8nTestUrl = (deliveryUrl: string): boolean =>
  parse(deliveryUrl)?.pathname.includes('/webhook-test/') ?? false

/**
 * True for the address of this API, which cannot receive webhooks. On a custom
 * API_PUBLIC_URL only /api/v1 and the like count, since other tools can share
 * that host.
 */
export const isOwnApiUrl = (deliveryUrl: string): boolean => {
  const url = parse(deliveryUrl)
  if (!url) return false
  if (url.hostname === HOSTED_API_HOST) return true
  return (
    url.host === parse(apiPublicUrl())?.host &&
    /^\/api\/v\d+(\/|$)/.test(url.pathname)
  )
}
