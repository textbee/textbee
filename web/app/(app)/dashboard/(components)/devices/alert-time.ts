import type { Device } from '@/lib/api'

const HOUR = 60
// The API takes any whole number of minutes from 60 to 2880
const CHOICES = [1, 2, 6, 12, 24, 48].map((hours) => hours * HOUR)

export type AlertTimeDevice = Pick<
  Device,
  | 'offlineAlertsEnabled'
  | 'offlineAlertAfterMinutes'
  | 'offlineAlertDefaultMinutes'
>

/** Below this, the dialog says how to keep the app awake. */
export const SHORT_ALERT_MINUTES = 6 * HOUR

/** "1 hour", "24 hours", "90 minutes" */
export function alertTimeLabel(minutes: number): string {
  if (minutes % HOUR !== 0) return `${minutes} minutes`
  const hours = minutes / HOUR
  return `${hours} ${hours === 1 ? 'hour' : 'hours'}`
}

/**
 * The time in force. Null when alerts are off, or when the API is older than
 * the setting and does not send the default.
 */
export function alertMinutes(device: AlertTimeDevice): number | null {
  if (device.offlineAlertsEnabled === false) return null
  if (!device.offlineAlertDefaultMinutes) return null
  return device.offlineAlertAfterMinutes ?? device.offlineAlertDefaultMinutes
}

/** The times to pick from, with the default and the current one among them. */
export function alertTimeOptions(device: AlertTimeDevice) {
  const byDefault = device.offlineAlertDefaultMinutes
  return [...new Set([...CHOICES, byDefault, device.offlineAlertAfterMinutes])]
    .filter((minutes): minutes is number => !!minutes)
    .sort((a, b) => a - b)
    .map((minutes) => ({
      minutes,
      label:
        minutes === byDefault
          ? `${alertTimeLabel(minutes)} (default)`
          : alertTimeLabel(minutes),
    }))
}
