import { deviceOverride } from './app-settings'

// How messages reach a device. Always computed from what the device last
// reported, never stored, so it cannot be out of date.
//   push: the device has a push token the push service has not rejected
//   poll: no usable token, or the app got none for hours, and the app asks
//         the server for its messages
//   none: no usable token, and the app cannot ask
export const DELIVERY_MODES = ['push', 'poll', 'none'] as const
export type DeliveryMode = (typeof DELIVERY_MODES)[number]

// versionCode of the first build that carries the send dedupe store. The
// pending-message endpoint refuses older builds.
export const RECOVERY_MIN_VERSION_CODE = 20

type VersionedDevice = {
  appVersionCode?: number
  appVersionInfo?: { versionCode?: number } | null
}

export type DeliveryDevice = VersionedDevice & {
  fcmToken?: string | null
  fcmTokenInvalidatedAt?: Date | null
  pullInfo?: { pullCapable?: boolean } | null
  configOverrides?: Record<string, unknown> | null
  pushInfo?: { unavailableSince?: Date | null; checkedAt?: Date | null } | null
}

export function deviceVersionCode(
  device: VersionedDevice | null | undefined,
): number {
  return device?.appVersionInfo?.versionCode ?? device?.appVersionCode ?? 0
}

// The app says in its heartbeat or registration that it can use the claim
// endpoint. The build check keeps out a phone that went back to a build
// without send memory.
export function deviceIsPullCapable(
  device: DeliveryDevice | null | undefined,
): boolean {
  return (
    device?.pullInfo?.pullCapable === true &&
    deviceVersionCode(device) >= RECOVERY_MIN_VERSION_CODE
  )
}

// The app can ask, and no device override switches asking off
export function deviceMayPoll(
  device: DeliveryDevice | null | undefined,
): boolean {
  return (
    deviceIsPullCapable(device) &&
    deviceOverride('pullEnabled', device?.configOverrides) !== false
  )
}

// A phone that keeps its token but gets no answer from the push service for
// this long is taken as cut off from it
export const PUSH_OUTAGE_MS = 6 * 60 * 60 * 1000
// Reports further apart are not in a row. Longer than the longest heartbeat
// interval, 4 hours, so a phone that was offline does not count as cut off.
export const PUSH_OUTAGE_GAP_MS = 5 * 60 * 60 * 1000

// Measured up to the last report, so silence alone never changes the mode
function pushIsOut(device: DeliveryDevice): boolean {
  const { unavailableSince, checkedAt } = device.pushInfo ?? {}
  return (
    !!unavailableSince &&
    !!checkedAt &&
    new Date(checkedAt).getTime() - new Date(unavailableSince).getTime() >=
      PUSH_OUTAGE_MS
  )
}

export function deliveryMode(
  device: DeliveryDevice | null | undefined,
): DeliveryMode {
  const usableToken = !!device?.fcmToken && !device.fcmTokenInvalidatedAt
  if (usableToken && !pushIsOut(device)) return 'push'
  if (deviceMayPoll(device)) return 'poll'
  return usableToken ? 'push' : 'none'
}

// Play services states in which a phone cannot get a push token: missing,
// turned off, not genuine. Any other failure can be a short network problem.
const NO_PUSH_STATUSES = [1, 3, 9]

type PushReport = {
  fcmToken?: string
  pushUnavailable?: boolean
  playServicesStatus?: number
  pushTokenError?: string
}

// The app asked for a push token and got none. A call that has a token is a
// push call, whatever else it says.
export function reportsNoPush(input: PushReport | null | undefined): boolean {
  return input?.pushUnavailable === true && !input.fcmToken
}

// A heartbeat takes the stored token away only when the phone cannot have one
export function heartbeatDropsToken(
  input: PushReport | null | undefined,
): boolean {
  return (
    reportsNoPush(input) && NO_PUSH_STATUSES.includes(input.playServicesStatus)
  )
}

// A registration also takes it away when another install, or an unknown one,
// brought it: that token is not this phone's app
export function registrationDropsToken(
  input: PushReport | null | undefined,
  device: { pushInstallId?: string | null },
  installId: string,
): boolean {
  return (
    heartbeatDropsToken(input) ||
    (reportsNoPush(input) && (!installId || device.pushInstallId !== installId))
  )
}

// When the app started to report no push while the token stays. null clears
// the stored time, undefined leaves it.
export function pushUnavailableSince(
  input: PushReport,
  device: DeliveryDevice,
  dropToken: boolean,
  now: Date,
): Date | null | undefined {
  if (!input.fcmToken && !reportsNoPush(input)) return undefined
  const { unavailableSince, checkedAt } = device.pushInfo ?? {}
  if (input.fcmToken || dropToken || !device.fcmToken)
    return unavailableSince ? null : undefined
  const inARow =
    !!unavailableSince &&
    !!checkedAt &&
    now.getTime() - new Date(checkedAt).getTime() <= PUSH_OUTAGE_GAP_MS
  return inARow ? undefined : now
}

export const PUSH_TOKEN_ERROR_MAX = 200

export type PushInfo = {
  // null: a token arrived, so the reported problem is over
  playServicesStatus?: number | null
  tokenError?: string | null
  checkedAt: Date
}

// What a call says about push on the phone; undefined when it says nothing
// valid, and then nothing changes. A token ends the stored problem: the app
// sends no other push facts with it.
export function pushInfoReport(
  input: PushReport | null | undefined,
  now: Date,
  stored?: {
    playServicesStatus?: number | null
    tokenError?: string | null
  } | null,
): PushInfo | undefined {
  const status = input?.playServicesStatus
  const error =
    typeof input?.pushTokenError === 'string'
      ? input.pushTokenError.trim().slice(0, PUSH_TOKEN_ERROR_MAX)
      : ''
  const facts = {
    ...(Number.isInteger(status) &&
      status >= 0 &&
      status <= 1000 && { playServicesStatus: status }),
    ...(error && { tokenError: error }),
  }
  const problemOver =
    !!input?.fcmToken &&
    !!(error || stored?.tokenError || stored?.playServicesStatus)
  if (Object.keys(facts).length === 0 && !problemOver && !reportsNoPush(input))
    return undefined
  return {
    ...(problemOver && { playServicesStatus: null }),
    ...facts,
    ...(problemOver && { tokenError: null }),
    checkedAt: now,
  }
}
