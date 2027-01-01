import type { Device } from '@/lib/api'
import { devicePresence } from './device-presence'

// Under this, a device that is not charging gets a warning
export const LOW_BATTERY_PERCENT = 20

/** The last reported level from 0 to 100, or null when there is none. */
export function batteryPercent(device: Device): number | null {
  const value = device.batteryInfo?.percentage
  return typeof value === 'number' && value >= 0 && value <= 100 ? Math.round(value) : null
}

// Only for an online device: an older report says nothing about now
export function isBatteryLow(device: Device): boolean {
  const percent = batteryPercent(device)
  return (
    percent !== null &&
    percent < LOW_BATTERY_PERCENT &&
    device.batteryInfo?.isCharging !== true &&
    devicePresence(device) === 'online'
  )
}
