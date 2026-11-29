// Values of the link page address that the server page and the proxy read.
// No React here: a Server Component and the proxy import this module.

import { Routes } from '@/config/routes'

const DEVICE_ID = /^[0-9a-f]{24}$/i

const LINK_DEVICE_PATH = Routes.linkDevice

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

/**
 * True for the link page, and for any page that returns to it after login.
 * Those addresses can hold a code, so no third-party script may run there.
 */
export function isLinkDeviceAddress(
  pathname: string | null | undefined,
  search: string | null | undefined
): boolean {
  if (
    pathname === LINK_DEVICE_PATH ||
    pathname?.startsWith(`${LINK_DEVICE_PATH}/`)
  ) {
    return true
  }
  if (!search) return false
  const redirect = new URLSearchParams(search).get('redirect')
  if (!redirect) return false
  let decoded = redirect
  try {
    decoded = decodeURIComponent(redirect)
  } catch {
    decoded = redirect
  }
  return decoded.includes(LINK_DEVICE_PATH.slice(1))
}

/** True when a same-origin path goes to the link page. */
export function isLinkDevicePath(path: string): boolean {
  try {
    const url = new URL(path, 'http://localhost')
    return isLinkDeviceAddress(url.pathname, '')
  } catch {
    return false
  }
}
