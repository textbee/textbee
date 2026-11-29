// Connecting a phone by sign-in: the code the textbee app shows, and its
// hand-off from the dashboard to the link page.

import { useSyncExternalStore } from 'react'
import { Routes } from '@/config/routes'
import { safeRedirect } from '@/lib/auth-redirect'

const LINK_DEVICE_PATH = Routes.linkDevice

// Session storage only: the code never travels in an address, so a link can
// never pass as a typed code.
const TYPED_CODE_KEY = 'textbee.linkDevice.typedCode'

export const BAD_CODE_TEXT = 'Check the code. It has 8 letters and numbers.'
export const CONFUSABLE_TEXT = 'Codes do not use the letters O, I or L.'

// The server's alphabet: no 0, O, 1, I or L, so no two characters look alike
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
export const CODE_LENGTH = 8
const CONFUSABLE_LETTERS = 'OIL'

// An address, not a typed code: a scheme, a path, the page name, or a
// query parameter with a value
const LINK_PATTERN = /^[a-z][a-z\d+.-]*:\/\/|^\/|link-device|[?&#][^=]*=/i

/**
 * The code in a pasted link, read from its query as a browser reads it, or
 * an empty string for a link without one. Null for text that is not a link.
 */
export function codeFromLink(input: string): string | null {
  const text = input.trim()
  if (!LINK_PATTERN.test(text)) return null
  try {
    // The base only lets a link without a site be read; its query is what counts
    return new URL(text, 'https://link.invalid').searchParams.get('code') ?? ''
  } catch {
    return ''
  }
}

/**
 * The code characters in a typed or pasted value: upper case, only the
 * alphabet, at most 8. A pasted link gives its code. Reports whether one of
 * the letters O, I or L was dropped.
 */
export function codeCharsFrom(input: string): {
  chars: string
  droppedConfusable: boolean
} {
  const text = codeFromLink(input) ?? input
  let chars = ''
  let droppedConfusable = false
  for (const char of text.toUpperCase()) {
    if (CODE_ALPHABET.includes(char)) {
      if (chars.length < CODE_LENGTH) chars += char
    } else if (CONFUSABLE_LETTERS.includes(char)) {
      droppedConfusable = true
    }
  }
  return { chars, droppedConfusable }
}

/** Code characters as shown in the field: the hyphen comes after the fourth. */
export function formatCodeChars(chars: string): string {
  return chars.length >= 4 ? `${chars.slice(0, 4)}-${chars.slice(4)}` : chars
}

/** The code without the hyphen, or null when it is not 8 characters of the alphabet. */
export function normalizeCode(input: string | null | undefined): string | null {
  if (typeof input !== 'string') return null
  const code = input.replace(/[\s-]/g, '').toUpperCase()
  return code.length === CODE_LENGTH &&
    [...code].every((char) => CODE_ALPHABET.includes(char))
    ? code
    : null
}

/** "K7QX2M9P" as "K7QX-2M9P". */
export function displayCode(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4)}`
}

/** Stores a code the user typed in the dashboard. False when the browser refuses. */
export function storeTypedCode(code: string): boolean {
  try {
    window.sessionStorage.setItem(TYPED_CODE_KEY, code)
    return true
  } catch {
    return false
  }
}

/** Reads the stored typed code and removes it, whether it is used or not. */
export function takeTypedCode(): string | null {
  try {
    const value = window.sessionStorage.getItem(TYPED_CODE_KEY)
    window.sessionStorage.removeItem(TYPED_CODE_KEY)
    return normalizeCode(value)
  } catch {
    return null
  }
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

// Set once this document has shown such an address. Third-party scripts never
// leave a document, so after a soft navigation away they would still see the
// address change; the gate stays shut for the rest of the document.
let linkAddressSeen = false

/**
 * True when this document has shown a link page address, or a login or
 * sign-up address that returns to it. Sticky in the browser; on the server
 * only the current address counts.
 */
export function seenLinkDeviceAddress(
  pathname: string | null | undefined,
  search: string | null | undefined
): boolean {
  const now = isLinkDeviceAddress(pathname, search)
  if (typeof window === 'undefined') return now
  if (now) linkAddressSeen = true
  return linkAddressSeen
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

/** A fresh page load in this tab, so the page arrives with its own headers. */
export function loadPage(path: string): void {
  window.location.assign(path)
}

/**
 * The link page path to come back to, on this site: the given path when it is
 * a same-site path to the link page, otherwise the bare link page.
 */
export function linkPageReturnPath(path: string, origin: string): string {
  const safe = safeRedirect(path, origin)
  return safe && isLinkDevicePath(safe) ? safe : LINK_DEVICE_PATH
}

const DEVICE_ID = /^[0-9a-f]{24}$/i

/** A device id as the link page passes it on, or undefined for anything else. */
export function cleanDeviceId(value: unknown): string | undefined {
  return typeof value === 'string' && DEVICE_ID.test(value) ? value.toLowerCase() : undefined
}

/**
 * Opens the link page in this tab, as a fresh page load. With a device id,
 * the page asks the server to suggest that device.
 */
export function openLinkPage(deviceId?: string): void {
  const device = cleanDeviceId(deviceId)
  loadPage(device ? `${LINK_DEVICE_PATH}?device=${device}` : LINK_DEVICE_PATH)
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

/** "27 Nov", with the year when it is not this year; null for a value that is not a date. */
export function shortDate(value: string | null | undefined): string | null {
  if (!value) return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return null
  const sameYear = date.getFullYear() === new Date().getFullYear()
  return date.toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    ...(!sameYear && { year: 'numeric' }),
  })
}

/** True when this page is shown inside a frame of another page. */
export function isFramed(): boolean {
  try {
    return window.top !== window.self
  } catch {
    return true
  }
}

const noSubscription = () => () => {}

/**
 * isFramed as a hook: null on the server and while the page hydrates, the
 * real answer once the browser has rendered.
 */
export function useIsFramed(): boolean | null {
  return useSyncExternalStore<boolean | null>(noSubscription, isFramed, () => null)
}

// Add-device dialog: which tab opens first. The server sends its choice; a tab
// the user picked by hand is kept with the server's choice of that moment.
export type AddDeviceTab = 'code' | 'key'

const TAB_KEY = 'textbee.addDevice.tab'

/** The server's first tab. Anything but 'key', and no value at all, means 'code'. */
export function serverTab(value: unknown): AddDeviceTab {
  return value === 'key' ? 'key' : 'code'
}

function readTabMemory(): { tab: AddDeviceTab; defaultTab: AddDeviceTab } | null {
  try {
    const raw = window.localStorage.getItem(TAB_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { tab?: unknown; defaultTab?: unknown }
    const valid = (value: unknown) => value === 'code' || value === 'key'
    if (!valid(parsed?.tab) || !valid(parsed?.defaultTab)) return null
    return {
      tab: parsed.tab as AddDeviceTab,
      defaultTab: parsed.defaultTab as AddDeviceTab,
    }
  } catch {
    return null
  }
}

/** The tab the dialog opens on: the stored tab while the server's choice is unchanged. */
export function firstTab(serverDefault: AddDeviceTab): AddDeviceTab {
  const stored = readTabMemory()
  return stored && stored.defaultTab === serverDefault ? stored.tab : serverDefault
}

/** Drops a stored tab that was picked under another server choice. */
export function forgetStaleTab(serverDefault: AddDeviceTab): void {
  const stored = readTabMemory()
  if (!stored || stored.defaultTab === serverDefault) return
  try {
    window.localStorage.removeItem(TAB_KEY)
  } catch {
    // Storage cannot be changed: the server's tab still wins
  }
}

/** Keeps a tab the user picked by hand, with the server's choice of that moment. */
export function rememberTab(tab: AddDeviceTab, serverDefault: AddDeviceTab): void {
  try {
    window.localStorage.setItem(
      TAB_KEY,
      JSON.stringify({ tab, defaultTab: serverDefault })
    )
  } catch {
    // Storage cannot be written: the dialog opens on the server's tab
  }
}
