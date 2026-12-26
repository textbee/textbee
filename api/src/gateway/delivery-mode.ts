import { pushIsOff } from '../common/push-switch'
import { deviceOverride, resolveSetting } from './app-settings'

// How messages reach a device. Always computed from what the device last
// reported, never stored, so it cannot be out of date.
//   push: the device has a push token. Also a rejected one, unless poll holds
//   poll: the app still reports, has no token that works, and asks the server
//         for its messages
//   none: no token, and the app cannot ask or has not reported since it had one
// On a server without push a token is worth nothing: the app asks, or nothing works.
export const DELIVERY_MODES = ['push', 'poll', 'none'] as const
export type DeliveryMode = (typeof DELIVERY_MODES)[number]

// versionCode of the first build that carries the send dedupe store. The
// pending-message endpoint refuses older builds.
export const RECOVERY_MIN_VERSION_CODE = 20

// versionCode of the first release whose every heartbeat says that it can claim
const ALWAYS_PULL_CAPABLE_VERSION_CODE = 22

type VersionedDevice = {
  appVersionCode?: number
  appVersionInfo?: { versionCode?: number } | null
}

export type DeliveryDevice = VersionedDevice & {
  fcmToken?: string | null
  fcmTokenInvalidatedAt?: Date | null
  lastHeartbeat?: Date | null
  pullInfo?: {
    pullCapable?: boolean
    lastPushReceivedAt?: Date | null
  } | null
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
// without send memory. A registration with a token does not say it, so on a
// server without push the build answers until the first heartbeat does.
export function deviceIsPullCapable(
  device: DeliveryDevice | null | undefined,
): boolean {
  const versionCode = deviceVersionCode(device)
  const capable =
    device?.pullInfo?.pullCapable ??
    (pushIsOff() &&
      !!device?.fcmToken &&
      versionCode >= ALWAYS_PULL_CAPABLE_VERSION_CODE)
  return capable === true && versionCode >= RECOVERY_MIN_VERSION_CODE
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

// Time of a stored date, or 0 without one
const timeOf = (value: Date | null | undefined) =>
  value ? new Date(value).getTime() : 0

// Measured up to the last report, so silence alone never changes the mode. A
// push that arrived meanwhile proves that push works; a time after the last
// report is a wrong clock on the phone and proves nothing.
function pushIsOut(device: DeliveryDevice): boolean {
  const since = timeOf(device.pushInfo?.unavailableSince)
  const until = timeOf(device.pushInfo?.checkedAt)
  const lastPush = timeOf(device.pullInfo?.lastPushReceivedAt)
  const pushArrived = lastPush > since && lastPush <= until
  return since > 0 && until - since >= PUSH_OUTAGE_MS && !pushArrived
}

export function deliveryMode(
  device: DeliveryDevice | null | undefined,
): DeliveryMode {
  if (!device) return 'none'
  const canPoll =
    deviceMayPoll(device) &&
    resolveSetting('pollModeEnabled', device.configOverrides) === true
  // checkedAt is written only by a call without a token, and a disconnect
  // clears it: the app reported since the device lost its token
  if (!device.fcmToken) {
    return canPoll && device.pushInfo?.checkedAt ? 'poll' : 'none'
  }
  if (pushIsOff()) return canPoll ? 'poll' : 'none'
  // A token is mostly rejected because the app was uninstalled. Only an app
  // that reported after that is still there to ask.
  const tokenLost = device.fcmTokenInvalidatedAt
    ? timeOf(device.lastHeartbeat) > timeOf(device.fcmTokenInvalidatedAt)
    : pushIsOut(device)
  return canPoll && tokenLost ? 'poll' : 'push'
}

// Play services states in which a phone cannot get a push token: missing,
// turned off, not genuine. Any other failure can be a short network problem.
const NO_PUSH_STATUSES = [1, 3, 9]
// The error an app build without push code reports. It says nothing about Play
// services, so no status comes with it.
const PUSH_NOT_IN_BUILD = 'PUSH_NOT_IN_BUILD'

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

// Push cannot come back without a change on the phone, so a stored token is dead
function pushIsImpossible(input: PushReport): boolean {
  return (
    NO_PUSH_STATUSES.includes(input.playServicesStatus) ||
    input.pushTokenError === PUSH_NOT_IN_BUILD
  )
}

type TokenHolder = {
  pushInstallId?: string | null
  fcmTokenInvalidatedAt?: Date | null
}

// The install that brought the stored token, or any while none is known
export function holdsToken(device: TokenHolder, installId: string): boolean {
  return !device.pushInstallId || device.pushInstallId === installId
}

// A heartbeat takes the stored token away only when the phone cannot have one,
// and only for the install that holds it
export function heartbeatDropsToken(
  input: PushReport | null | undefined,
  device: TokenHolder,
  installId: string,
): boolean {
  return (
    reportsNoPush(input) &&
    pushIsImpossible(input) &&
    holdsToken(device, installId)
  )
}

// A registration that names its install takes the device over, so it also takes
// away a token that another install, or an unknown one, brought, and one the
// push service rejected. A token of its own stays through a short problem.
export function registrationDropsToken(
  input: PushReport | null | undefined,
  device: TokenHolder,
  installId: string,
): boolean {
  if (!installId || !reportsNoPush(input)) return false
  return (
    device.pushInstallId !== installId ||
    !!device.fcmTokenInvalidatedAt ||
    pushIsImpossible(input)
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
