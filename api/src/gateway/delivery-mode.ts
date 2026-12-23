import { deviceOverride } from './app-settings'

// How messages reach a device. Always computed from what the device last
// reported, never stored, so it cannot be out of date.
//   push: the device has a push token the push service has not rejected
//   poll: no usable token, and the app asks the server for its messages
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
}

export function deviceVersionCode(device: VersionedDevice | null | undefined): number {
  return device?.appVersionInfo?.versionCode ?? device?.appVersionCode ?? 0
}

// The app says in its heartbeat or registration that it can use the claim
// endpoint. The build check keeps out a phone that went back to a build
// without send memory.
export function deviceIsPullCapable(device: DeliveryDevice | null | undefined): boolean {
  return (
    device?.pullInfo?.pullCapable === true &&
    deviceVersionCode(device) >= RECOVERY_MIN_VERSION_CODE
  )
}

// The app can ask, and no device override switches asking off
export function deviceMayPoll(device: DeliveryDevice | null | undefined): boolean {
  return (
    deviceIsPullCapable(device) &&
    deviceOverride('pullEnabled', device?.configOverrides) !== false
  )
}

export function deliveryMode(device: DeliveryDevice | null | undefined): DeliveryMode {
  if (device?.fcmToken && !device.fcmTokenInvalidatedAt) return 'push'
  return deviceMayPoll(device) ? 'poll' : 'none'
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
export function heartbeatDropsToken(input: PushReport | null | undefined): boolean {
  return reportsNoPush(input) && NO_PUSH_STATUSES.includes(input.playServicesStatus)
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
  stored?: { playServicesStatus?: number | null; tokenError?: string | null } | null,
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
    !!input?.fcmToken && !!(error || stored?.tokenError || stored?.playServicesStatus)
  if (Object.keys(facts).length === 0 && !problemOver) return undefined
  return {
    ...(problemOver && { playServicesStatus: null }),
    ...facts,
    ...(problemOver && { tokenError: null }),
    checkedAt: now,
  }
}
