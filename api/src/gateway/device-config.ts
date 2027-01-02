import { createHash } from 'crypto'
import {
  DeliveryDevice,
  DeliveryMode,
  RECOVERY_MIN_VERSION_CODE,
  deliveryMode,
  deviceIsPullCapable,
} from './delivery-mode'
import {
  APP_SETTINGS,
  AppNotice,
  NOTICE_ID,
  SETTING_KEYS,
  deviceOverride,
  resolveSetting,
  safeText,
} from './app-settings'
import { MOVE_ACTION_LABEL, appKind, moveNoticeFor, moveUrlFor } from './device-move'
import { LAST_ORIGINAL_APP_VERSION_CODE } from './install-source'

// The config sent in heartbeat and claim replies; server-only settings stay out

export type DeviceConfigTuning = {
  claimMinGapSeconds: number
  directUploadRetryDelaySeconds: number
  sendingMarkerYoungMinutes: number
}

export type DeviceConfig = {
  sendSchedulerV2Enabled: boolean
  refuseSendWithRejectedKey: boolean
  recoveryPollEnabled: boolean
  updateNotificationsEnabled: boolean
  directUploadEnabled: boolean
  pullEnabled: boolean
  // Only for a build that can claim; it tells "switched off" from "old server"
  deliveryMode?: DeliveryMode
  // Only for a device in poll mode; without it the app does not poll fast
  pollIntervalSeconds?: number
  partReportsEnabled: boolean
  batteryPromptEnabled: boolean
  ratingRequestEnabled: boolean
  latestVersionCode: number
  latestVersionName: string
  periodicJobMinutes: number
  deviceLogMaxEntries: number
  analyticsEnabled: boolean
  tuning: DeviceConfigTuning
  notices: AppNotice[]
}

type ConfigDevice = DeliveryDevice & {
  _id?: unknown
  enabled?: boolean
  powerInfo?: { isIgnoringBatteryOptimizations?: boolean } | null
  appVersionName?: string
  appVersionInfo?: { versionCode?: number; versionName?: string } | null
  // Package the app reported; absent for the original package
  appPackage?: string | null
}

// What the server knows about the device; a build of 0 is unknown
export type DeviceFacts = {
  deviceId?: string
  versionCode: number
  versionName?: string
  // A store updates this app, so no notice may link to the website download
  updatedByStore?: boolean
  // Android can pause the app, and the app itself does not say so
  batteryRestricted?: boolean
  // The original app while a newer app is set: the website download would
  // install the newer app next to it, so no notice may offer an update
  oldApp?: boolean
  // Where that app gets the newer app, when the device can move and is asked to
  moveUrl?: string
}

export type NoticeSettings = {
  latestVersionCode: number
  latestVersionName: string
  minSupportedVersionCode: number
  // One notice or a list in priority order, as stored
  notice?: AppNotice | AppNotice[] | null
}

export { RECOVERY_MIN_VERSION_CODE }

export const UNSUPPORTED_NOTICE_TEXT =
  'This version of textbee is no longer supported. Update to get fixes and support.'
export const OLD_APP_UNSUPPORTED_TEXT = 'This version of textbee is no longer supported.'
export const OLD_APP_UNSUPPORTED_MOVE_TEXT =
  'This version of textbee is no longer supported. Move to the new textbee app to get fixes and support.'

// Builds that show their own battery banner know this id and skip the notice,
// so the id must not change
export const BATTERY_NOTICE: AppNotice = {
  id: 'battery-usage',
  level: 'warning',
  title: 'Messages can arrive late',
  text: 'Android can pause textbee while this phone sleeps. Set its battery usage to Unrestricted.',
  actionLabel: 'Open battery settings',
  actionUrl: 'textbee://battery-settings',
  dismissible: true,
}

// First build that shows notices and can open the battery settings from one
const NOTICE_MIN_VERSION_CODE = 22

export const CLOSED_NOTICE_IDS_MAX = 50
// A longer list is ignored, to bound the work per heartbeat
export const CLOSED_NOTICE_IDS_READ_MAX = 200

const DOWNLOAD_URL = 'https://textbee.dev/download'
const VERSION_NAME_MAX = APP_SETTINGS.latestVersionName.maxLength

export function fleetDeviceConfig(): DeviceConfig {
  return deviceConfigFor(null)
}

// The newer of the heartbeat build (appVersionInfo) and the registered one
export function deviceFacts(device: ConfigDevice | null | undefined): DeviceFacts {
  const info = device?.appVersionInfo
  const versionCode = Math.max(
    validBuild(info?.versionCode) ? info.versionCode : 0,
    validBuild(device?.appVersionCode) ? device.appVersionCode : 0,
  )
  const names = [
    info?.versionCode === versionCode ? info?.versionName : undefined,
    device?.appVersionCode === versionCode ? device?.appVersionName : undefined,
  ]
  const versionName =
    versionCode > 0
      ? names.find((name) => typeof name === 'string' && name.trim() !== '')?.trim()
      : undefined
  return {
    deviceId: device?._id != null ? String(device._id) : undefined,
    versionCode,
    versionName,
  }
}

// A device without push shows its own battery banner, or has a bigger problem
function batteryRestricted(
  device: ConfigDevice | null | undefined,
  versionCode: number,
): boolean {
  return (
    device?.powerInfo?.isIgnoringBatteryOptimizations === false &&
    device.enabled !== false &&
    versionCode >= NOTICE_MIN_VERSION_CODE &&
    deliveryMode(device) === 'push'
  )
}

function validBuild(code: unknown): code is number {
  return typeof code === 'number' && Number.isInteger(code) && code > 0
}

// A fixed number from 0 to 99 for each device id
export function rolloutBucket(deviceId: string): number {
  const hash = createHash('sha1').update(deviceId).digest('hex')
  return parseInt(hash.slice(0, 8), 16) % 100
}

export function inUpdateGroup(
  deviceId: string | undefined,
  percent: number,
): boolean {
  if (percent >= 100) return true
  return deviceId !== undefined && rolloutBucket(deviceId) < percent
}

export function downloadUrl(facts: DeviceFacts): string {
  if (!facts.versionCode || !facts.versionName) return DOWNLOAD_URL
  try {
    // Same encoding as Uri.encode in the app
    const current = encodeURIComponent(`${facts.versionName}(${facts.versionCode})`)
    return `${DOWNLOAD_URL}?currentVersion=${current}`
  } catch {
    return DOWNLOAD_URL
  }
}

// ISO 8601 week-numbering year and week of the date, in UTC
export function isoWeek(now: Date): { year: number; week: number } {
  const day = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  )
  // The Thursday of this week decides the year
  day.setUTCDate(day.getUTCDate() + 4 - (day.getUTCDay() || 7))
  const year = day.getUTCFullYear()
  const week = Math.ceil(
    ((day.getTime() - Date.UTC(year, 0, 1)) / 86_400_000 + 1) / 7,
  )
  return { year, week }
}

// The server's own notices always sit in the first three places, which the app shows:
// the unsupported notice first when it applies, then at most two admin notices (device
// list, else platform, else env), then the update notice when it applies, then the
// remaining admin notices in their order. With no update notice the admin order stays.
// The unsupported and update notices never both apply. An app that a store updates gets
// no update notice, and the unsupported notice without a link. While a newer app is set,
// the original app gets no update notice either, and its unsupported notice links to the
// newer app. Without that link it can be closed, because nothing on the phone clears it.
// The battery notice is last.
export const ADMIN_NOTICES_BEFORE_UPDATE = 2

export function chooseNotices(
  facts: DeviceFacts,
  settings: NoticeSettings,
  now: Date,
): AppNotice[] {
  const server: AppNotice[] = []
  const build = facts.versionCode
  const unsupported = build > 0 && build < settings.minSupportedVersionCode
  if (unsupported && facts.oldApp) {
    server.push({
      id: `unsupported-${settings.minSupportedVersionCode}`,
      level: 'warning',
      text: facts.moveUrl ? OLD_APP_UNSUPPORTED_MOVE_TEXT : OLD_APP_UNSUPPORTED_TEXT,
      ...(facts.moveUrl && { actionLabel: MOVE_ACTION_LABEL, actionUrl: facts.moveUrl }),
      dismissible: !facts.moveUrl,
    })
  } else if (unsupported) {
    server.push({
      id: `unsupported-${settings.minSupportedVersionCode}`,
      level: 'warning',
      text: UNSUPPORTED_NOTICE_TEXT,
      ...(!facts.updatedByStore && {
        actionLabel: 'Update',
        actionUrl: downloadUrl(facts),
      }),
      dismissible: false,
    })
  }
  // The latest version as sent to this device, after the update group rule
  let update: AppNotice | undefined
  if (
    !unsupported &&
    !facts.updatedByStore &&
    !facts.oldApp &&
    build > 0 &&
    build < settings.latestVersionCode
  ) {
    const { year, week } = isoWeek(now)
    const name = safeText(settings.latestVersionName, VERSION_NAME_MAX)
    update = {
      id: `update-${settings.latestVersionCode}-${year}-${String(week).padStart(2, '0')}`,
      level: 'info',
      text: name
        ? `textbee ${name} is available.`
        : 'A new version of textbee is available.',
      actionLabel: 'Update',
      actionUrl: downloadUrl(facts),
      dismissible: true,
    }
  }
  // The app keeps the first of two notices with one id, so an admin notice with a
  // server id is left out. Copies, so a reply never shares the cached notices.
  const battery = facts.batteryRestricted ? [{ ...BATTERY_NOTICE }] : []
  const serverIds = [...server, ...(update ? [update] : []), ...battery].map(
    (notice) => notice.id,
  )
  const own = (
    Array.isArray(settings.notice) ? settings.notice : settings.notice ? [settings.notice] : []
  )
    .filter((notice) => !serverIds.includes(notice.id))
    .map((notice) => ({ ...notice }))
  if (!update) return [...server, ...own, ...battery]
  return [
    ...server,
    ...own.slice(0, ADMIN_NOTICES_BEFORE_UPDATE),
    update,
    ...own.slice(ADMIN_NOTICES_BEFORE_UPDATE),
    ...battery,
  ]
}

// The valid ids of a heartbeat list, newest 50 kept; undefined for a non-list or one over 200
export function cleanClosedNoticeIds(value: unknown): string[] | undefined {
  if (!Array.isArray(value) || value.length > CLOSED_NOTICE_IDS_READ_MAX) return undefined
  return value
    .filter((id): id is string => typeof id === 'string' && NOTICE_ID.test(id))
    .slice(-CLOSED_NOTICE_IDS_MAX)
}

// updatedByStore and callerPackage are about the app that gets the reply. The
// device cannot tell: a second textbee app on the phone can use the same device.
export function deviceConfigFor(
  device: ConfigDevice | null | undefined,
  now: Date = new Date(),
  updatedByStore = false,
  callerPackage: string | null | undefined = device?.appPackage,
): DeviceConfig {
  const overrides = device?.configOverrides
  const config: Record<string, unknown> = {}
  const tuning: Record<string, unknown> = {}
  for (const key of SETTING_KEYS) {
    const target = APP_SETTINGS[key].target
    if (target === 'phone') config[key] = resolveSetting(key, overrides)
    if (target === 'tuning') tuning[key] = resolveSetting(key, overrides)
  }
  config.tuning = tuning
  const mode = deliveryMode(device)
  if (deviceIsPullCapable(device)) config.deliveryMode = mode
  if (mode === 'poll') config.pullEnabled = true
  else delete config.pollIntervalSeconds

  const oldApp = appKind(callerPackage) === 'old'
  const known = deviceFacts(device)
  const facts: DeviceFacts = {
    ...known,
    updatedByStore,
    batteryRestricted:
      config.batteryPromptEnabled === true &&
      batteryRestricted(device, known.versionCode),
    oldApp,
    moveUrl: oldApp ? moveUrlFor(device) : undefined,
  }
  if (oldApp) config.updateNotificationsEnabled = false
  const latestVersionCode = config.latestVersionCode as number
  // Outside the update group a device is told its own build, so released builds show no prompt
  // While a newer app is set, the original app never gets a version to update to
  if (
    facts.versionCode > 0 &&
    latestVersionCode > facts.versionCode &&
    (oldApp ||
      (deviceOverride('latestVersionCode', overrides) === undefined &&
        !inUpdateGroup(
          facts.deviceId,
          resolveSetting('updateRolloutPercent') as number,
        )))
  ) {
    config.latestVersionCode = facts.versionCode
    const ownName = safeText(facts.versionName, VERSION_NAME_MAX)
    if (ownName && (oldApp || deviceOverride('latestVersionName', overrides) === undefined))
      config.latestVersionName = ownName
  }

  const minimum = resolveSetting('minSupportedVersionCode', overrides) as number
  const newestBuild = oldApp
    ? Math.min(latestVersionCode, LAST_ORIGINAL_APP_VERSION_CODE)
    : latestVersionCode
  config.notices = chooseNotices(
    facts,
    {
      latestVersionCode: config.latestVersionCode as number,
      latestVersionName: config.latestVersionName as string,
      // A minimum above the newest build of the app would leave a banner nobody can clear
      minSupportedVersionCode: minimum <= newestBuild ? minimum : 0,
      notice: resolveSetting('notice', overrides) as AppNotice | AppNotice[] | null,
    },
    now,
  )
  // First, so it stays in the places the app shows. An unsupported notice has the same link.
  const notices = config.notices as AppNotice[]
  const move = oldApp ? moveNoticeFor(device, facts.versionCode) : undefined
  if (move && notices[0]?.id !== `unsupported-${minimum}`)
    config.notices = [move, ...notices.filter((notice) => notice.id !== move.id)]
  return config as DeviceConfig
}
