// Values of the link page address that the server page and the proxy read.
// No React here: a Server Component and the proxy import this module.

import { Routes } from '@/config/routes'

const DEVICE_ID = /^[0-9a-f]{24}$/i

// The pages a login or sign-up returns to as a fresh page load. Their
// addresses can hold a code or a request id.
const SIGN_IN_RETURN_PATHS = [Routes.linkDevice, Routes.connectApp]

/** A device id as the link page passes it on, or undefined for anything else. */
export function cleanDeviceId(value: unknown): string | undefined {
  return typeof value === 'string' && DEVICE_ID.test(value) ? value.toLowerCase() : undefined
}

// The textbee apps that may open the link page and ask to be sent back
const RETURN_APPS = ['com.vernu.sms', 'com.vernu.sms.dev']

// An Android package name: two or more parts, each starting with a letter
const ANDROID_PACKAGE = /^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$/

/**
 * The return apps plus the extra packages in a comma separated list.
 * Entries that are not a valid package name are ignored.
 */
export function returnApps(
  extra = process.env.NEXT_PUBLIC_DEVICE_LINK_EXTRA_APPS
): Set<string> {
  const apps = new Set(RETURN_APPS)
  for (const entry of (extra ?? '').split(',')) {
    const app = entry.trim()
    if (app.length <= 255 && ANDROID_PACKAGE.test(app)) apps.add(app)
  }
  return apps
}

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
  if (from !== 'app' || typeof app !== 'string' || !returnApps().has(app)) return null
  const fallback = encodeURIComponent(dashboardUrl())
  return `intent://device-link/done#Intent;scheme=textbee;package=${app};S.browser_fallback_url=${fallback};end`
}

/**
 * True for a sign-in return page (the device link page or the app connect
 * page), and for any login or sign-up page that returns to one. Those
 * addresses can hold a code or a request id, so no third-party script may
 * run there.
 */
export function isSignInReturnAddress(
  pathname: string | null | undefined,
  search: string | null | undefined
): boolean {
  if (
    SIGN_IN_RETURN_PATHS.some(
      (path) => pathname === path || pathname?.startsWith(`${path}/`)
    )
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
  let destination: string
  try {
    destination = new URL(decoded, 'http://localhost').pathname
  } catch {
    return false
  }
  return SIGN_IN_RETURN_PATHS.some(
    (path) => destination === path || destination.startsWith(`${path}/`)
  )
}

/** True when a same-origin path goes to a sign-in return page. */
export function isSignInReturnPath(path: string): boolean {
  try {
    const url = new URL(path, 'http://localhost')
    return isSignInReturnAddress(url.pathname, '')
  } catch {
    return false
  }
}
