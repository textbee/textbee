import { DeviceAlertSettings } from './device-alert-settings'

// Which offline devices get an alert. Pure, and with no imports from outside
// this folder: textbee-admin keeps a byte-for-byte copy of the folder to show
// what the next run will do. Change it here first, then copy it. The caller
// resolves the device's job period (periodicJobMinutes).

const MINUTE_MS = 60 * 1000
const DAY_MS = 24 * 60 * MINUTE_MS

/** The shortest time a device may stay silent before it counts as stale. */
export const STALE_AFTER_MS = 30 * MINUTE_MS
/** From this build the device's own job period sets its limit. */
export const PERIODIC_JOB_MIN_VERSION_CODE = 22
export const PERIODIC_JOB_GRACE_MS = 15 * MINUTE_MS
/** The offline check runs every this many minutes. */
export const CHECK_EVERY_MINUTES = 5
/**
 * A longer gap between two runs means the API or the check was down, and
 * heartbeats could not land meanwhile.
 */
export const RUN_GAP_MS = 15 * MINUTE_MS

/**
 * The range of an owner's own alert time for a device. The minimum is above
 * the stale limit of the default job period, so a healthy device stays quiet.
 */
export const OWN_OFFLINE_AFTER_MINUTES = { min: 60, max: 2880 }
/** Longer than the longest own time, so a short watch window cannot hide it. */
const OWN_WATCH_WINDOW_DAYS = 3

export interface WatchedDevice {
  _id?: unknown
  enabled?: boolean
  offlineAlertsEnabled?: boolean
  offlineAlertAfterMinutes?: number | null
  lastHeartbeat?: Date | null
  appVersionCode?: number
  appVersionInfo?: { versionCode?: number } | null
  offlineAlertNotifiedAt?: Date | null
  configOverrides?: Record<string, unknown> | null
  offlineAlert?: { since?: Date | null; notifiedAt?: Date | null } | null
}

export interface WatchedAccount {
  isBanned?: boolean
  accountDeletionRequestedAt?: Date | null
}

/** Why a silent device gets no alert. Stored on the episode as `skipped`. */
export type SkipReason =
  | 'turned-off'
  | 'old-build'
  | 'not-offline'
  | 'silent-too-long'
  | 'switch-off'
  | 'account'
  | 'plan'
  | 'repeat'

const validBuild = (code: unknown): number =>
  typeof code === 'number' && Number.isInteger(code) && code > 0 ? code : 0

/**
 * How long a device may stay silent before an offline alert can count it as
 * stale. The heartbeat push has its own limit, without the grace.
 * `jobMinutes` is the device's periodicJobMinutes.
 */
export function staleLimitMs(
  device: Pick<WatchedDevice, 'appVersionCode' | 'appVersionInfo'>,
  jobMinutes: number,
): number {
  const build = device.appVersionInfo?.versionCode ?? device.appVersionCode ?? 0
  if (build < PERIODIC_JOB_MIN_VERSION_CODE) return STALE_AFTER_MS
  return jobMinutes * MINUTE_MS + PERIODIC_JOB_GRACE_MS
}

export const isOwnOfflineAfter = (value: unknown): value is number =>
  typeof value === 'number' &&
  Number.isInteger(value) &&
  value >= OWN_OFFLINE_AFTER_MINUTES.min &&
  value <= OWN_OFFLINE_AFTER_MINUTES.max

/** The owner's time for this device, or the setting when there is none. */
export const offlineAfterMinutes = (
  device: Pick<WatchedDevice, 'offlineAlertAfterMinutes'>,
  settings: Pick<DeviceAlertSettings, 'offlineAfterMinutes'>,
): number =>
  isOwnOfflineAfter(device.offlineAlertAfterMinutes)
    ? device.offlineAlertAfterMinutes
    : settings.offlineAfterMinutes

const OWN_RANGE = {
  $gte: OWN_OFFLINE_AFTER_MINUTES.min,
  $lte: OWN_OFFLINE_AFTER_MINUTES.max,
}

/**
 * The devices the check reads, as two queries that share no device: those on
 * the setting, and those with their own time, which can be shorter. `before`
 * is the newest last heartbeat of each. A device can still be online there:
 * offlineAfterMs decides per device.
 */
export const offlineReads = (
  settings: DeviceAlertSettings,
  now: Date,
): Array<{ own: boolean; filter: Record<string, unknown>; before: Date }> => [
  {
    own: false,
    filter: { offlineAlertAfterMinutes: { $not: OWN_RANGE } },
    before: new Date(now.getTime() - settings.offlineAfterMinutes * MINUTE_MS),
  },
  {
    own: true,
    filter: { offlineAlertAfterMinutes: OWN_RANGE },
    before: new Date(now.getTime() - OWN_OFFLINE_AFTER_MINUTES.min * MINUTE_MS),
  },
]

/**
 * How long this device may stay silent: its time, or the stale limit of its
 * own job period when that is longer.
 */
export const offlineAfterMs = (
  device: WatchedDevice,
  settings: DeviceAlertSettings,
  jobMinutes: number,
): number =>
  Math.max(
    offlineAfterMinutes(device, settings) * MINUTE_MS,
    staleLimitMs(device, jobMinutes),
  )

/**
 * The oldest last heartbeat that can get an alert: a device silent for
 * longer than the watch window is abandoned, not offline, and a device that
 * last reported before alertsSince was already offline when alerts started.
 * `own` is for devices with their own alert time.
 */
export const watchWindowStart = (
  settings: DeviceAlertSettings,
  now: Date,
  own = false,
): Date =>
  new Date(
    Math.max(
      now.getTime() -
        Math.max(settings.watchWindowDays, own ? OWN_WATCH_WINDOW_DAYS : 0) *
          DAY_MS,
      settings.alertsSince?.getTime() ?? -Infinity,
    ),
  )

/** The build used for the version rule: the newer of the two on record. */
export const alertVersionCode = (device: WatchedDevice): number =>
  Math.max(
    validBuild(device.appVersionInfo?.versionCode),
    validBuild(device.appVersionCode),
  )

/**
 * Null when the device is watched and offline. `account` is null when the
 * account is gone; `planName` is only read when the settings name plans.
 */
export function watchSkipReason(
  device: WatchedDevice,
  account: WatchedAccount | null,
  planName: string | null,
  settings: DeviceAlertSettings,
  now: Date,
  jobMinutes: number,
): SkipReason | null {
  if (device.enabled !== true) return 'turned-off'
  if (alertVersionCode(device) < settings.minVersionCode) return 'old-build'

  const last = device.lastHeartbeat
    ? new Date(device.lastHeartbeat).getTime()
    : NaN
  if (!Number.isFinite(last)) return 'silent-too-long'
  if (now.getTime() - last <= offlineAfterMs(device, settings, jobMinutes)) {
    return 'not-offline'
  }
  const own = isOwnOfflineAfter(device.offlineAlertAfterMinutes)
  if (last < watchWindowStart(settings, now, own).getTime()) {
    return 'silent-too-long'
  }

  if (device.offlineAlertsEnabled === false) return 'switch-off'
  if (!account || account.isBanned || account.accountDeletionRequestedAt) {
    return 'account'
  }
  if (settings.plans.length && !settings.plans.includes(planName ?? 'free')) {
    return 'plan'
  }
  return null
}

/** When the repeat window of the last alert of this device ends. */
export const repeatEndsAt = (
  device: WatchedDevice,
  settings: DeviceAlertSettings,
): Date =>
  new Date(
    new Date(device.offlineAlertNotifiedAt as Date).getTime() +
      settings.repeatAfterMinutes * MINUTE_MS,
  )

/** The last alert of this device is too recent for a new one. */
export function withinRepeatWindow(
  device: WatchedDevice,
  settings: DeviceAlertSettings,
  now: Date,
): boolean {
  const last = device.offlineAlertNotifiedAt
    ? new Date(device.offlineAlertNotifiedAt).getTime()
    : NaN
  return (
    Number.isFinite(last) &&
    now.getTime() - last < settings.repeatAfterMinutes * MINUTE_MS
  )
}

export type OfflineDecision =
  /** Read by the check but within its own limit: no episode yet. */
  | { action: 'wait' }
  | { action: 'skip'; reason: SkipReason; retryAt?: Date }
  | { action: 'alert' }

/**
 * What the check does with a device that has no sent alert open: a device
 * without an episode, or one whose 'repeat' episode is due.
 */
export function offlineDecision(
  device: WatchedDevice,
  account: WatchedAccount | null,
  planName: string | null,
  settings: DeviceAlertSettings,
  now: Date,
  jobMinutes: number,
): OfflineDecision {
  let reason = watchSkipReason(
    device,
    account,
    planName,
    settings,
    now,
    jobMinutes,
  )
  if (reason === 'not-offline') {
    // An open episode already found the device offline
    if (!device.offlineAlert?.since) return { action: 'wait' }
    reason = null
  }
  reason ??= withinRepeatWindow(device, settings, now) ? 'repeat' : null
  if (!reason) return { action: 'alert' }
  return reason === 'repeat'
    ? { action: 'skip', reason, retryAt: repeatEndsAt(device, settings) }
    : { action: 'skip', reason }
}

/**
 * The run at `now` only sets alertsSince and checks nothing: the first run,
 * or the first after a gap (API down, alerts off).
 */
export const runRestarts = (
  settings: Pick<DeviceAlertSettings, 'alertsSince' | 'lastRunAt'>,
  now: Date,
): boolean =>
  !settings.alertsSince ||
  !(now.getTime() - (settings.lastRunAt?.getTime() ?? NaN) <= RUN_GAP_MS)

/** The first run of the check after `time`. */
export const nextRunAfter = (time: Date): Date => {
  const step = CHECK_EVERY_MINUTES * MINUTE_MS
  return new Date(Math.floor(time.getTime() / step) * step + step)
}

/**
 * Plan name per account id, from active subscriptions with their plan read.
 * An account missing here is on 'free'.
 */
export function planNamesByUser(
  subscriptions: Array<{ user?: unknown; plan?: { name?: unknown } | null }>,
): Map<string, string> {
  const names = new Map<string, string>()
  for (const subscription of subscriptions) {
    const name = subscription.plan?.name
    if (typeof name === 'string') names.set(String(subscription.user), name)
  }
  return names
}
