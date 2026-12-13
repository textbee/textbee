import type {
  DeviceLinkActiveDevice,
  DeviceLinkDeviceOption,
  DeviceLinkLookup,
  DeviceLinkNewOption,
} from '@/lib/api/types'
import { turnOnBoxOf } from './shared'

// Which question the approval asks. One screen shows one question; the server
// decides what is possible.
export type Screen =
  | { kind: 'blocked' }
  // Connect this one device. When it is off and the plan is full, the screen
  // asks which other device to turn off.
  // replacing: the user said it is another phone's device.
  | { kind: 'device'; deviceId: string; replacing?: boolean }
  // Was this phone used before? A list of devices that may be this phone.
  | { kind: 'question' }
  // The dashboard's Reconnect named this device, but the phone looks different
  | { kind: 'named'; deviceId: string }
  // Add as a new device. When the plan is full, what to turn off.
  | { kind: 'add' }
  // Opened from the options
  | { kind: 'used-before' }
  | { kind: 'replace' }

const optionsOf = (data: DeviceLinkLookup) =>
  Array.isArray(data.options) ? data.options : []

export const devicesOf = (data: DeviceLinkLookup) =>
  optionsOf(data).filter(
    (option): option is DeviceLinkDeviceOption => option.type === 'reconnect'
  )

export const newOptionOf = (data: DeviceLinkLookup) =>
  optionsOf(data).find(
    (option): option is DeviceLinkNewOption => option.type === 'new'
  )

// Reconnect is for the same phone. Any other phone's device is a takeover.
const isOtherPhone = (option: DeviceLinkDeviceOption) =>
  option.group === 'replace' || option.match === 'other'

/** The devices that are, or may be, this phone. */
export const likelyDevices = (data: DeviceLinkLookup) =>
  devicesOf(data).filter((option) => option.allowed && !isOtherPhone(option))

const sameText = (a?: string | null, b?: string | null) =>
  !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase()

/** Devices of the phone's brand and model: a factory reset keeps both. */
export const sameModelDevices = (data: DeviceLinkLookup) =>
  devicesOf(data).filter(
    (option) =>
      option.allowed &&
      sameText(option.brand, data.phone?.brand) &&
      sameText(option.model, data.phone?.model)
  )

export function firstScreen(
  data: DeviceLinkLookup,
  preferredDevice?: string
): Screen {
  if (data.mode === 'blocked') return { kind: 'blocked' }
  const devices = devicesOf(data)
  const suggested = devices.find(
    (option) => option.allowed && option.deviceId === data.suggested
  )
  if (data.mode === 'reconnect-only') {
    return suggested
      ? { kind: 'device', deviceId: suggested.deviceId }
      : { kind: 'question' }
  }
  const named = devices.find((option) => option.deviceId === preferredDevice)
  if (named && named.allowed && named !== suggested && isOtherPhone(named)) {
    return { kind: 'named', deviceId: named.deviceId }
  }
  if (suggested?.match === 'same-phone') {
    return { kind: 'device', deviceId: suggested.deviceId }
  }
  if (suggested || (data.suggested === null && likelyDevices(data).length > 0)) {
    return { kind: 'question' }
  }
  return { kind: 'add' }
}

/** False when fresh choices no longer hold what the screen asks about. */
export function screenStillFits(
  screen: Screen,
  data: DeviceLinkLookup,
  before: DeviceLinkLookup
): boolean {
  if (data.mode === 'blocked') return screen.kind === 'blocked'
  switch (screen.kind) {
    case 'device':
    case 'named': {
      const find = (from: DeviceLinkLookup) =>
        devicesOf(from).find((option) => option.deviceId === screen.deviceId)
      const device = find(data)
      // Another phone took it over meanwhile, so "Welcome back" is wrong now
      const taken =
        screen.kind === 'device' &&
        !screen.replacing &&
        device?.match === 'other' &&
        find(before)?.match !== 'other'
      return !!device?.allowed && !taken
    }
    case 'question':
      return likelyDevices(data).length > 0
    case 'add':
      return !!newOptionOf(data)
    case 'used-before':
      return sameModelDevices(data).length > 0
    case 'replace':
      return devicesOf(data).length > 0
    default:
      return false
  }
}

/** The plan has no place for this device, which is off. */
export const needsRoom = (option: DeviceLinkDeviceOption) =>
  turnOnBoxOf(option)?.allowed === false

const seenAt = (device: DeviceLinkActiveDevice) =>
  device.lastSeenAt ? new Date(device.lastSeenAt).getTime() || 0 : 0

/**
 * The devices that can make room, the longest unused first. Old app builds
 * never report, also when they send all day, so a device without a last
 * activity comes last.
 */
export function roomList(data: DeviceLinkLookup): DeviceLinkActiveDevice[] {
  const active = Array.isArray(data.activeDevices) ? data.activeDevices : []
  return [...active].sort(
    (a, b) => (seenAt(a) || Infinity) - (seenAt(b) || Infinity) || 0
  )
}

/** How many of them must go for one more device to fit. */
export function roomNeeded(data: DeviceLinkLookup): number {
  const { limit, active } = data.deviceLimit ?? {}
  if (typeof limit !== 'number' || typeof active !== 'number') return 1
  return Math.max(1, active - limit + 1)
}

/**
 * What stays chosen after a fresh list: the user's devices that are still
 * there. No other device is chosen for the user, except the only one left.
 */
export function keptPicks(picks: string[], fresh: DeviceLinkLookup): string[] | null {
  const list = roomList(fresh)
  // After an empty list the next one starts fresh
  if (list.length <= 1) return null
  const kept = picks.filter((id) => list.some((device) => device.deviceId === id))
  return kept.length <= roomNeeded(fresh) ? kept : []
}

/**
 * The device to turn off that is chosen at first. Only one that reported and
 * is not the default; a single device is the only answer.
 */
export function firstToTurnOff(list: DeviceLinkActiveDevice[]): string | null {
  if (list.length === 1) return list[0].deviceId
  return list.find((device) => seenAt(device) > 0 && !device.isDefault)?.deviceId ?? null
}
