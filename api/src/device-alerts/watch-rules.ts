import { deviceFacts } from '../gateway/device-config'
import { DeviceAlertSettings } from './device-alert-settings'

// Which offline devices get an alert. Pure, so each rule is tested alone.

const MINUTE_MS = 60 * 1000
const DAY_MS = 24 * 60 * MINUTE_MS

export interface WatchedDevice {
  enabled?: boolean
  offlineAlertsEnabled?: boolean
  lastHeartbeat?: Date | null
  appVersionCode?: number
  appVersionInfo?: { versionCode?: number } | null
  offlineAlertNotifiedAt?: Date | null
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

/** The first offline time the check acts on. */
export const offlineBefore = (settings: DeviceAlertSettings, now: Date): Date =>
  new Date(now.getTime() - settings.offlineAfterMinutes * MINUTE_MS)

/**
 * The oldest last heartbeat that can get an alert: a device silent for
 * longer than the watch window is abandoned, not offline, and a device that
 * last reported before alertsSince was already offline when alerts started.
 */
export const watchWindowStart = (
  settings: DeviceAlertSettings,
  now: Date,
): Date =>
  new Date(
    Math.max(
      now.getTime() - settings.watchWindowDays * DAY_MS,
      settings.alertsSince?.getTime() ?? -Infinity,
    ),
  )

/**
 * The build used for the version rule: the higher of the heartbeat build and
 * the registered one, as the heartbeat config does (deviceFacts).
 */
export const alertVersionCode = (device: WatchedDevice): number =>
  deviceFacts(device).versionCode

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
): SkipReason | null {
  if (device.enabled !== true) return 'turned-off'
  if (alertVersionCode(device) < settings.minVersionCode) return 'old-build'

  const last = device.lastHeartbeat
    ? new Date(device.lastHeartbeat).getTime()
    : NaN
  if (!Number.isFinite(last)) return 'silent-too-long'
  if (last >= offlineBefore(settings, now).getTime()) return 'not-offline'
  if (last < watchWindowStart(settings, now).getTime()) return 'silent-too-long'

  if (device.offlineAlertsEnabled === false) return 'switch-off'
  if (!account || account.isBanned || account.accountDeletionRequestedAt) {
    return 'account'
  }
  if (settings.plans.length && !settings.plans.includes(planName ?? 'free')) {
    return 'plan'
  }
  return null
}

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
