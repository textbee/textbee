import {
  NUMBER_RANGES,
  resolveDeviceAlertSettings,
} from './device-alert-settings'

const CHANNELS = {
  email: { enabled: true, backOnline: false },
  webhook: { enabled: true, backOnline: true },
}

describe('resolveDeviceAlertSettings', () => {
  it('gives the defaults when there is no document', () => {
    expect(resolveDeviceAlertSettings(null, CHANNELS)).toEqual({
      enabled: true,
      offlineAfterMinutes: 120,
      repeatAfterMinutes: 360,
      minVersionCode: 16,
      watchWindowDays: 7,
      maxAlertsPerAccountPerDay: 10,
      plans: [],
      channels: CHANNELS,
      alertsSince: null,
      lastRunAt: null,
    })
  })

  it.each(['alertsSince', 'lastRunAt'] as const)(
    'reads %s only as a valid date',
    (key) => {
      const since = new Date('2026-12-14T00:00:00Z')
      expect(
        resolveDeviceAlertSettings({ [key]: since }, CHANNELS)[key],
      ).toEqual(since)
      for (const wrong of ['2026-12-14', new Date('nope'), 0]) {
        expect(
          resolveDeviceAlertSettings({ [key]: wrong }, CHANNELS)[key],
        ).toBeNull()
      }
    },
  )

  it('keeps stored values inside their ranges', () => {
    const settings = resolveDeviceAlertSettings(
      {
        enabled: false,
        offlineAfterMinutes: 30,
        repeatAfterMinutes: 10080,
        minVersionCode: 20,
        watchWindowDays: 1,
        maxAlertsPerAccountPerDay: 100,
      },
      CHANNELS,
    )
    expect(settings).toMatchObject({
      enabled: false,
      offlineAfterMinutes: 30,
      repeatAfterMinutes: 10080,
      minVersionCode: 20,
      watchWindowDays: 1,
      maxAlertsPerAccountPerDay: 100,
    })
  })

  it.each(Object.keys(NUMBER_RANGES))(
    'falls back to the default for a wrong %s',
    (key) => {
      const range = NUMBER_RANGES[key as keyof typeof NUMBER_RANGES]
      for (const value of [range.min - 1, range.max + 1, 1.5, '60', null]) {
        expect(
          resolveDeviceAlertSettings({ [key]: value }, CHANNELS)[key],
        ).toBe(range.default)
      }
    },
  )

  it('treats a wrong global switch as on', () => {
    expect(
      resolveDeviceAlertSettings({ enabled: 'no' }, CHANNELS).enabled,
    ).toBe(true)
  })

  it('cleans the plan list', () => {
    expect(
      resolveDeviceAlertSettings(
        { plans: [' pro ', 'pro', '', 3, 'free'] },
        CHANNELS,
      ).plans,
    ).toEqual(['pro', 'free'])
    expect(
      resolveDeviceAlertSettings({ plans: 'pro' }, CHANNELS).plans,
    ).toEqual([])
  })

  it('reads each channel switch and keeps the default for a missing one', () => {
    const settings = resolveDeviceAlertSettings(
      { channels: { email: { enabled: false, backOnline: 'yes' } } },
      CHANNELS,
    )
    expect(settings.channels).toEqual({
      email: { enabled: false, backOnline: false },
      webhook: { enabled: true, backOnline: true },
    })
  })

  it('leaves out a channel this API does not know', () => {
    const settings = resolveDeviceAlertSettings(
      { channels: { telegram: { enabled: true, backOnline: true } } },
      CHANNELS,
    )
    expect(settings.channels).not.toHaveProperty('telegram')
  })
})
