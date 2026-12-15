// Settings of the device offline alerts. textbee-admin writes one document,
// this API only reads it. A missing document, key or wrong value gives the
// default below, so a fresh install works without one.

export interface ChannelSwitch {
  enabled: boolean
  /** Also send when the device is back. Only for channels with such a message. */
  backOnline: boolean
}

export interface DeviceAlertSettings {
  /** Off stops the offline check. Open episodes still close on the next heartbeat. */
  enabled: boolean
  offlineAfterMinutes: number
  repeatAfterMinutes: number
  minVersionCode: number
  watchWindowDays: number
  maxAlertsPerAccountPerDay: number
  /** Plan names that get alerts. Empty means every plan. */
  plans: string[]
  channels: Record<string, ChannelSwitch>
  /**
   * Only a device whose last heartbeat is at or after this gets an alert.
   * Null until the first run of the check sets it.
   */
  alertsSince: Date | null
  /** Start of the last run of the check. Null before the first run. */
  lastRunAt: Date | null
}

type NumberKey =
  | 'offlineAfterMinutes'
  | 'repeatAfterMinutes'
  | 'minVersionCode'
  | 'watchWindowDays'
  | 'maxAlertsPerAccountPerDay'

export const NUMBER_RANGES: Record<
  NumberKey,
  { default: number; min: number; max: number }
> = {
  offlineAfterMinutes: { default: 120, min: 30, max: 1440 },
  repeatAfterMinutes: { default: 360, min: 60, max: 10080 },
  minVersionCode: { default: 16, min: 1, max: 999 },
  watchWindowDays: { default: 7, min: 1, max: 90 },
  maxAlertsPerAccountPerDay: { default: 10, min: 1, max: 100 },
}

const isPlainObject = (value: unknown): value is Record<string, any> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const numberOr = (value: unknown, key: NumberKey): number => {
  const range = NUMBER_RANGES[key]
  return typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= range.min &&
    value <= range.max
    ? value
    : range.default
}

const booleanOr = (value: unknown, fallback: boolean): boolean =>
  typeof value === 'boolean' ? value : fallback

const dateOrNull = (value: unknown): Date | null =>
  value instanceof Date && !Number.isNaN(value.getTime()) ? value : null

/**
 * The settings in force. `channelDefaults` holds each known channel's switch
 * when the document has none; a channel the document names but this API does
 * not know is left out.
 */
export function resolveDeviceAlertSettings(
  doc: unknown,
  channelDefaults: Record<string, ChannelSwitch>,
): DeviceAlertSettings {
  const raw = isPlainObject(doc) ? doc : {}
  const rawChannels = isPlainObject(raw.channels) ? raw.channels : {}

  const channels: Record<string, ChannelSwitch> = {}
  for (const [key, fallback] of Object.entries(channelDefaults)) {
    const stored = isPlainObject(rawChannels[key]) ? rawChannels[key] : {}
    channels[key] = {
      enabled: booleanOr(stored.enabled, fallback.enabled),
      backOnline: booleanOr(stored.backOnline, fallback.backOnline),
    }
  }

  return {
    enabled: booleanOr(raw.enabled, true),
    offlineAfterMinutes: numberOr(
      raw.offlineAfterMinutes,
      'offlineAfterMinutes',
    ),
    repeatAfterMinutes: numberOr(raw.repeatAfterMinutes, 'repeatAfterMinutes'),
    minVersionCode: numberOr(raw.minVersionCode, 'minVersionCode'),
    watchWindowDays: numberOr(raw.watchWindowDays, 'watchWindowDays'),
    maxAlertsPerAccountPerDay: numberOr(
      raw.maxAlertsPerAccountPerDay,
      'maxAlertsPerAccountPerDay',
    ),
    plans: Array.isArray(raw.plans)
      ? [
          ...new Set(
            raw.plans
              .filter((plan: unknown) => typeof plan === 'string')
              .map((plan: string) => plan.trim())
              .filter(Boolean),
          ),
        ]
      : [],
    channels,
    alertsSince: dateOrNull(raw.alertsSince),
    lastRunAt: dateOrNull(raw.lastRunAt),
  }
}
