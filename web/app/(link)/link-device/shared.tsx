'use client'

import { useEffect, useState, type ReactNode } from 'react'
import axios from 'axios'
import { toRelativeLabel } from '@/components/shared/relative-time'
import { checkoutPath, findPlanTier } from '@/lib/plans'
import { shortDate } from '@/lib/device-link'
import type { DeviceLinkDeviceOption, DeviceLinkLookup } from '@/lib/api/types'
import { FRAMED_TEXT } from './text'

// Texts and helpers of the link page, used by the panel and the approval

export const TEXT = {
  title: 'Connect a device',
  enterLine:
    'Open the textbee app on your phone, tap Sign in with textbee, and enter the code it shows.',
  doneTitle: 'Device approved',
  done: 'The device connects in a few seconds. If it does not, open the textbee app on the phone.',
  alreadyTitle: 'Already approved',
  already: 'This device is being connected. You can close this page.',
  cancelledTitle: 'Request cancelled',
  cancelled: 'Nothing was changed.',
  notFound: 'This code is not valid or has expired. Check the code in the app.',
  tooMany: 'Too many wrong codes. Try again later.',
  tooManyTitle: 'Too many tries',
  expiredTitle: 'Code expired',
  expired:
    'Codes work for 10 minutes. Tap Sign in with textbee in the app to get a new one.',
  offTitle: 'Sign-in not available',
  notAvailable: 'Sign-in is not available right now. Use an API key instead.',
  unreachableTitle: 'Could not reach textbee',
  failed: 'Check your internet connection and try again.',
  framed: FRAMED_TEXT,
  unknownPhoneTitle: 'Connect this phone?',
  sentName: '(name sent by the device)',
  shortSafety: 'Only connect a phone you have with you.',
  safety:
    'Only continue if you started this on a phone you have with you. If someone sent you this link or code, cancel.',
  linkNoCode: 'The link did not hold a valid code. Enter the code shown in the app.',
  typeCode:
    'The phone and this browser seem to be on different networks, so the code is not filled in for you. Open the textbee app on the phone to see it.',
  codeLabel: 'Type the code from the textbee app',
  codeWhere: 'The code is on the textbee app screen.',
  unverified:
    'Your email is not verified yet. You can connect the device now. Sending and receiving start after you verify.',
  turnOn: 'Turn this device on',
  offTag: 'Off',
  turnedOffBySelf: 'You turned this device off. It stays off unless you tick this.',
  turnedOffBySelfTicked: 'You turned this device off. Untick this to keep it off.',
  openDevices: 'Open Devices',
  checkAgain: 'Check again',
  checking: 'Checking…',
  oneMinute: 'One minute left',
  back: 'Back',
  connect: 'Connect',
  reconnect: 'Reconnect',
  carryOn: 'Continue',
  addNew: 'Add as a new device',
  sameDevice: 'Same device ID and message history.',
  question: 'Used this phone with textbee before?',
  differentPhone: 'This looks like a different phone. After a factory reset that is normal.',
  yesSame: 'Yes, it is the same phone',
  turnOffInDevices: 'To turn it on, turn another device off first.',
  keepOff: 'Reconnect and keep it off',
  options: 'Options',
  makeDefault: 'Make it the default device',
  usedBefore: 'I used this phone before',
  usedBeforeHint: 'Choose its old device, for example after a factory reset.',
  usedBeforeTitle: 'Which device was this phone?',
  replace: 'Replace another device',
  replaceHint: 'Not recommended. Only if your code must keep the same device ID.',
  replaceTitle: 'Replace which device?',
  replaceEffect:
    'Not recommended. This phone takes over the device ID and message history of the device you choose.',
  replaceWarning: 'If another phone uses this device now, disconnect that phone first.',
  replaceKeepOff: 'Replace and keep it off',
  noChange: 'No change yet.',
  listChanged: 'Your devices changed. Check your choice and try again.',
  activeList: 'Active devices',
  noActivity: 'Last activity unknown.',
  goToDashboard: 'Go to dashboard',
  connectAnother: 'Connect another device',
  returnToApp: 'Return to the app',
}

/** The help line of the turn-on box when the account turned the device off. */
export function disconnectedText(disconnectedAt: string | null): string {
  const date = disconnectedAt ? shortDate(disconnectedAt) : null
  return date
    ? `Turned off on ${date}.`
    : 'Turned off in your account.'
}

export const DEVICE_LIMIT_CHECKOUT_SOURCE = 'app_device_limit'

/** The upgrade link at the device limit, or null when the server offers none. */
export function upgradeOffer(
  deviceLimit: DeviceLinkLookup['deviceLimit']
): { href: string; label: string } | null {
  const upgrade = deviceLimit?.upgrade
  if (!upgrade || typeof upgrade !== 'object' || !findPlanTier(upgrade.plan)) {
    return null
  }
  const room =
    typeof upgrade.deviceLimit === 'number'
      ? ` for up to ${upgrade.deviceLimit} devices`
      : ''
  return {
    href: checkoutPath(upgrade.plan, undefined, DEVICE_LIMIT_CHECKOUT_SOURCE),
    label: `Upgrade to ${upgrade.name}${room}`,
  }
}

export type TurnOnBox = { default: boolean; allowed: boolean; disconnectedAt: string | null }

// The turnOn value sent for the chosen device: never on past the plan's
// limit, otherwise the user's tick or the server's default. Undefined
// without a box.
export function turnOnFor(
  options: DeviceLinkLookup['options'],
  choice: string | null,
  picks: Record<string, boolean>
): boolean | undefined {
  const option = (Array.isArray(options) ? options : []).find(
    (entry): entry is DeviceLinkDeviceOption =>
      entry.type === 'reconnect' && entry.deviceId === choice
  )
  const box = option ? turnOnBoxOf(option) : null
  if (!option || !box) return undefined
  if (!box.allowed) return false
  return picks[option.deviceId] ?? box.default
}

// The box the server sends for a device that is off, or null for no box
export function turnOnBoxOf(option: DeviceLinkDeviceOption): TurnOnBox | null {
  const box = option.turnOn
  return box && typeof box === 'object'
    ? {
        default: box.default === true,
        allowed: box.allowed === true,
        disconnectedAt:
          typeof box.disconnectedAt === 'string' ? box.disconnectedAt : null,
      }
    : null
}

// A request can be approved for 10 minutes; a countdown never shows more
const APPROVE_WINDOW_MS = 10 * 60 * 1000

// A request with no answer by then counts as a lost connection, so no
// state waits forever
const REQUEST_LIMIT_MS = 15_000
// A press this soon after another screen or list came is the rest of a double
// press, meant for the button that was there before
export const PRESS_GAP_MS = 500

export const REQUEST_TIMEOUT = { timeout: REQUEST_LIMIT_MS }

// A quiet next step under the main button
export const textLinkClass =
  'rounded-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

// The limit for the whole call, also the session lookup the API client
// waits for before it sends the request
export function inTime<T>(request: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error('The request took too long')),
      REQUEST_LIMIT_MS
    )
    request.then(resolve, reject).finally(() => clearTimeout(timer))
  })
}

// The phone model an Android browser reports, sent with the lookup and the
// approval; the server records whether it equals the phone's model
export type BrowserDevice = { browserModel?: string; browserPlatform?: string }

export type Source = { code: string; typed: boolean; fromDashboard: boolean }

// The page address without a code that turned out wrong, so a reload or a
// shared address does not bring it back
export function clearAddressCode(also: string[] = []) {
  const url = new URL(window.location.href)
  const names = ['code', ...also].filter((name) => url.searchParams.has(name))
  if (names.length === 0) return
  for (const name of names) url.searchParams.delete(name)
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
}

export function responseOf(error: unknown) {
  return axios.isAxiosError(error) ? error.response : undefined
}

// Our routes answer { error }; a framework error also carries statusCode
function serverText(error: unknown): string | null {
  const body = responseOf(error)?.data as
    | { error?: unknown; statusCode?: unknown }
    | undefined
  if (body && typeof body.error === 'string' && body.statusCode === undefined) {
    return body.error
  }
  return null
}

export function errorText(error: unknown): string {
  const status = responseOf(error)?.status
  const fallback =
    status === 404
      ? TEXT.notFound
      : status === 429
        ? TEXT.tooMany
        : status === 503
          ? TEXT.notAvailable
          : TEXT.failed
  return serverText(error) ?? fallback
}

// The API client already sends the user to log in again
export function sessionEnded(error: unknown): boolean {
  const response = responseOf(error)
  return (
    response?.status === 401 &&
    (response.data as { code?: unknown } | undefined)?.code === 'AUTH_INVALID'
  )
}

function lastActive(value: string | null): string | null {
  if (!value) return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return null
  const label = toRelativeLabel(date)
  return label === 'Just now' ? 'just now' : label
}

type NamedDevice = Pick<
  DeviceLinkDeviceOption,
  'deviceId' | 'name' | 'brand' | 'model' | 'lastSeenAt'
>

// Brand and model, without the brand twice when the model names it already
export function modelName(phone: { brand?: string | null; model?: string | null }): string {
  const brand = phone.brand?.trim() ?? ''
  const model = phone.model?.trim() ?? ''
  return brand && model.toLowerCase().startsWith(brand.toLowerCase())
    ? model
    : [brand, model].filter(Boolean).join(' ')
}

export function deviceTitle(option: NamedDevice): string {
  return (
    option.name?.trim() ||
    [option.brand, option.model].filter(Boolean).join(' ') ||
    option.deviceId
  )
}

export function deviceLine(option: NamedDevice): ReactNode {
  const model = [option.brand, option.model].filter(Boolean).join(' ')
  const seen = lastActive(option.lastSeenAt)
  // Old app builds never report, also when they send all day
  return (
    <>
      {model && (
        <>
          <bdi>{model}</bdi>.{' '}
        </>
      )}
      {seen ? `Last active ${seen}.` : TEXT.noActivity}
    </>
  )
}

export function remainingLabel(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

// The code and the email read left to right in right-to-left languages too
export function Ltr({ children }: { children: ReactNode }) {
  return <bdi dir='ltr'>{children}</bdi>
}

// The time left when the lookup answered, and when that was on a clock that
// only moves forward. The browser's own clock never decides expiry.
export type AnswerClock = { leftMs: number | null; at: number }

export const monotonicNow = () => performance.now()

// Prefers the seconds the server counts; otherwise expiresAt against the
// server's time from the Date header when the browser can read it, and the
// browser's time only when it cannot
export function timeLeftAtAnswer(
  data: DeviceLinkLookup,
  dateHeader: unknown
): number | null {
  if (typeof data.secondsLeft === 'number' && Number.isFinite(data.secondsLeft)) {
    return Math.max(0, data.secondsLeft * 1000)
  }
  const serverNow =
    typeof dateHeader === 'string' ? Date.parse(dateHeader) : Number.NaN
  const now = Number.isFinite(serverNow) ? serverNow : Date.now()
  const left = Date.parse(data.expiresAt) - now
  return Number.isFinite(left) ? left : null
}

// No countdown when the time left is unknown or already over while the server
// still says pending: then the server decides
function deadlineOf(clock: AnswerClock): number | null {
  return clock.leftMs !== null && clock.leftMs > 0
    ? clock.at + Math.min(clock.leftMs, APPROVE_WINDOW_MS)
    : null
}

export function useCountdown(clock: AnswerClock) {
  const [deadline] = useState(() => deadlineOf(clock))
  const [now, setNow] = useState(monotonicNow)

  useEffect(() => {
    if (deadline === null) return
    const timer = setInterval(() => setNow(monotonicNow()), 1000)
    return () => clearInterval(timer)
  }, [deadline])

  return {
    remaining: deadline === null ? null : Math.max(0, deadline - now),
    expired: deadline !== null && now >= deadline,
  }
}
