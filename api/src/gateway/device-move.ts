// The move of a device from the original app to a newer app, which is a second
// app with another package name. Off while newAppPackage is not set. The server
// decides from stored facts; the app and the dashboard only show the result.

import {
  AppNotice,
  noticeUrl,
  resolveSetting,
  validNotice,
} from './app-settings'
import { DeliveryDevice, deliveryMode } from './delivery-mode'
import { ORIGINAL_APP_PACKAGE } from './install-source'

// First released build that shows notices
export const NOTICES_MIN_VERSION_CODE = 22

export const MOVE_NOTICE_ID = 'move-to-new-app'
export const MOVE_NOTICE_TEXT =
  'textbee has a new app. Move this device in 2 minutes. Your device ID and API keys stay the same.'
export const MOVE_ACTION_LABEL = 'Get the new app'

export type AppKind = 'new' | 'old'

// Which of the two apps a package is. Undefined for any other package, such as
// a development build, and while no newer app is set. No package means the original.
export function appKind(
  appPackage: string | null | undefined,
): AppKind | undefined {
  const newApp = resolveSetting('newAppPackage')
  if (!newApp || newApp === ORIGINAL_APP_PACKAGE) return undefined
  const name = appPackage || ORIGINAL_APP_PACKAGE
  if (name === newApp) return 'new'
  return name === ORIGINAL_APP_PACKAGE ? 'old' : undefined
}

type MovableDevice = DeliveryDevice & { appPackage?: string | null }

function pushWorks(device: MovableDevice | null | undefined): boolean {
  return (
    deliveryMode(device) === 'push' &&
    !device?.fcmTokenInvalidatedAt &&
    !device?.pushInfo?.unavailableSince
  )
}

// The install link for a device on the original app whose push works, while the
// move notice is on: that switch stops every prompt in the app. The newer app from
// a store has no always-on service, so without push it would send late.
export function moveUrlFor(
  device: MovableDevice | null | undefined,
): string | undefined {
  if (appKind(device?.appPackage) !== 'old' || !pushWorks(device))
    return undefined
  if (resolveSetting('moveNoticeEnabled', device?.configOverrides) !== true)
    return undefined
  const url = noticeUrl(resolveSetting('moveNoticeUrl'))
  // Not a link to a screen of the app, which other notices may use
  return url?.startsWith('https://') ? url : undefined
}

// Undefined while switched off, for a build that shows no notices, and without a valid link
export function moveNoticeFor(
  device: MovableDevice | null | undefined,
  versionCode: number,
): AppNotice | undefined {
  const actionUrl = moveUrlFor(device)
  if (versionCode < NOTICES_MIN_VERSION_CODE || !actionUrl) return undefined
  return validNotice({
    id: MOVE_NOTICE_ID,
    level: 'info',
    text: MOVE_NOTICE_TEXT,
    actionLabel: MOVE_ACTION_LABEL,
    actionUrl,
    dismissible: true,
  })
}

const MINUTE_MS = 60 * 1000
const MIN_QUIET_MS = 120 * MINUTE_MS

export type MoveStatusDevice = MovableDevice & {
  _id?: unknown
  brand?: string
  model?: string
  enabled?: boolean
  heartbeatIntervalMinutes?: number
  phoneId?: string | null
  phoneSigner?: string | null
  replacedInstallAt?: Date | null
  replacedInstallLastSeenAt?: Date | null
  replacedInstallPackage?: string | null
}

export type MoveStatus = {
  appKind?: AppKind
  // The original app has no working push, so only the newer app from the
  // website, with its always-on service, sends on time there
  moveNeedsApk?: true
  // The original app still sends heartbeats after the move
  oldAppRunning?: true
  // ...and the newer app has gone quiet
  newAppNotRunning?: true
  // Enabled devices of the account that seem to run the other app on this phone
  samePhoneAs?: string[]
}

// An install runs while its last heartbeat is not older than two intervals
function runs(
  device: MoveStatusDevice,
  lastSeen: Date | null | undefined,
  now: Date,
): boolean {
  const interval = device.heartbeatIntervalMinutes || 30
  const quietMs = Math.max(MIN_QUIET_MS, (2 * interval + 5) * MINUTE_MS)
  return !!lastSeen && now.getTime() - new Date(lastSeen).getTime() <= quietMs
}

const same = (a: string | undefined, b: string | undefined) =>
  !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase()

// Some cloned phones share one id, so brand and model must match too
const samePhone = (a: MoveStatusDevice, b: MoveStatusDevice) =>
  !!a.phoneId &&
  !!a.phoneSigner &&
  a.phoneId === b.phoneId &&
  a.phoneSigner === b.phoneSigner &&
  same(a.brand, b.brand) &&
  same(a.model, b.model)

// The move status of each device of one account, in the same order
export function moveStatuses(
  devices: MoveStatusDevice[],
  now: Date = new Date(),
): MoveStatus[] {
  const kinds = devices.map((device) => appKind(device.appPackage))
  const runsNewApp = (device: MoveStatusDevice) =>
    runs(device, device.lastHeartbeat, now)
  return devices.map((device, index) => {
    const kind = kinds[index]
    if (!kind) return {}
    const status: MoveStatus = { appKind: kind }
    if (kind === 'old' && !pushWorks(device)) status.moveNeedsApk = true
    if (
      kind === 'new' &&
      device.replacedInstallAt &&
      appKind(device.replacedInstallPackage) === 'old' &&
      runs(device, device.replacedInstallLastSeenAt, now)
    ) {
      status.oldAppRunning = true
      // A device that is off is quiet on purpose
      if (device.enabled === true && !runs(device, device.lastHeartbeat, now))
        status.newAppNotRunning = true
    }
    const others = devices.filter(
      (other, at) =>
        device.enabled === true &&
        other.enabled === true &&
        !!kinds[at] &&
        kinds[at] !== kind &&
        samePhone(device, other) &&
        // The advice opens the newer app, so it must still be on the phone
        runsNewApp(kind === 'new' ? device : other),
    )
    if (others.length > 0)
      status.samePhoneAs = others.map((other) => String(other._id))
    return status
  })
}
