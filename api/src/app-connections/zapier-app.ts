import { createHash } from 'crypto'
import { isAppAddressChanged } from '../webhook/webhook-address'

/** The clientKey that the sign-in of textbee's app for Zapier sends. */
export const ZAPIER_CLIENT_KEY = createHash('sha256')
  .update('textbee-zapier')
  .digest('hex')
  .slice(0, 24)

const ZAPIER_HOOK_HOST = 'hooks.zapier.com'

/** True only for an https address on exactly hooks.zapier.com, default port. */
export function isZapierHookUrl(deliveryUrl: unknown): boolean {
  try {
    const url = new URL(String(deliveryUrl))
    return url.protocol === 'https:' && url.host === ZAPIER_HOOK_HOST
  } catch {
    return false
  }
}

/** A webhook that the Zapier app added, at the address the app gave it. */
export const isZapierWebhook = (webhook: {
  createdByClientKey?: string
  appDeliveryUrl?: string
  deliveryUrl?: string
}): boolean =>
  webhook.createdByClientKey === ZAPIER_CLIENT_KEY &&
  !isAppAddressChanged(webhook) &&
  isZapierHookUrl(webhook.deliveryUrl)
