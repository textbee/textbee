// Values of the link page address that the server page reads. No React here:
// a Server Component imports this module.

import { Routes } from '@/config/routes'

const DEVICE_ID = /^[0-9a-f]{24}$/i

/** A device id as the link page passes it on, or undefined for anything else. */
export function cleanDeviceId(value: unknown): string | undefined {
  return typeof value === 'string' && DEVICE_ID.test(value) ? value.toLowerCase() : undefined
}

// The textbee apps that may open the link page and ask to be sent back
const RETURN_APPS = new Set(['com.vernu.sms', 'com.vernu.sms.dev'])

const DEFAULT_SITE_URL = 'https://app.textbee.dev'

// The dashboard of this site: the configured site address, or the public one
export function dashboardUrl(siteUrl = process.env.NEXT_PUBLIC_SITE_URL): string {
  let base = DEFAULT_SITE_URL
  try {
    const url = new URL(siteUrl ?? '')
    if (url.protocol === 'https:' || url.protocol === 'http:') base = url.origin
  } catch {
    // Not set or not an address: the public site
  }
  return `${base}${Routes.dashboard}`
}

/**
 * The address that brings the app back after an approval, when the page was
 * opened from the app with from=app and a known app id. Null otherwise. A
 * phone without that app, or with a build that cannot take the address,
 * opens the dashboard instead.
 */
export function appReturnUrl(from: unknown, app: unknown): string | null {
  if (from !== 'app' || typeof app !== 'string' || !RETURN_APPS.has(app)) return null
  const fallback = encodeURIComponent(dashboardUrl())
  return `intent://device-link/done#Intent;scheme=textbee;package=${app};S.browser_fallback_url=${fallback};end`
}
