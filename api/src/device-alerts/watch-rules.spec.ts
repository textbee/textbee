import { resolveDeviceAlertSettings } from './device-alert-settings'
import { PERIODIC_JOB_MIN_VERSION_CODE } from '../gateway/tasks/heartbeat-check.task'
import {
  alertVersionCode,
  offlineAfterMs,
  offlineBefore,
  repeatEndsAt,
  watchSkipReason,
  watchWindowStart,
  withinRepeatWindow,
  WatchedDevice,
} from './watch-rules'

const NOW = new Date('2026-12-14T12:00:00Z')
const MINUTE_MS = 60 * 1000
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * MINUTE_MS)
const settings = resolveDeviceAlertSettings(null, {})
const account = {}

// Watched and offline under the default settings
const device = (over: Partial<WatchedDevice> = {}): WatchedDevice => ({
  enabled: true,
  appVersionCode: 20,
  lastHeartbeat: ago(180),
  ...over,
})

const reason = (
  d: WatchedDevice,
  a: object | null = account,
  plan: string | null = 'free',
  s = settings,
) => watchSkipReason(d, a, plan, s, NOW)

describe('watchSkipReason', () => {
  it('watches an enabled current device that went silent', () => {
    expect(reason(device())).toBeNull()
  })

  describe('enabled is true', () => {
    it.each([false, undefined])('skips a device with enabled %s', (enabled) => {
      expect(reason(device({ enabled }))).toBe('turned-off')
    })
  })

  describe('app build is at least minVersionCode', () => {
    it('skips a build below the minimum', () => {
      expect(reason(device({ appVersionCode: 15 }))).toBe('old-build')
    })

    it('watches the minimum build', () => {
      expect(reason(device({ appVersionCode: 16 }))).toBeNull()
    })

    it('skips a device with no build on record', () => {
      expect(reason(device({ appVersionCode: undefined }))).toBe('old-build')
    })

    it('uses the newer build the heartbeat reports', () => {
      const d = device({
        appVersionCode: 12,
        appVersionInfo: { versionCode: 18 },
      })
      expect(alertVersionCode(d)).toBe(18)
      expect(reason(d)).toBeNull()
    })

    it('follows a changed minimum', () => {
      const strict = resolveDeviceAlertSettings({ minVersionCode: 25 }, {})
      expect(reason(device(), account, 'free', strict)).toBe('old-build')
    })
  })

  describe('heartbeat inside the watch window', () => {
    it('is not offline before offlineAfterMinutes', () => {
      expect(reason(device({ lastHeartbeat: ago(119) }))).toBe('not-offline')
    })

    it('is still online at exactly offlineAfterMinutes, as the query', () => {
      expect(reason(device({ lastHeartbeat: ago(120) }))).toBe('not-offline')
    })

    it('is offline just past offlineAfterMinutes', () => {
      expect(reason(device({ lastHeartbeat: ago(121) }))).toBeNull()
    })

    it('watches a device silent for just under watchWindowDays', () => {
      expect(reason(device({ lastHeartbeat: ago(7 * 24 * 60 - 1) }))).toBeNull()
    })

    it('skips a device silent for longer than watchWindowDays', () => {
      expect(reason(device({ lastHeartbeat: ago(7 * 24 * 60 + 1) }))).toBe(
        'silent-too-long',
      )
    })

    it('skips a device that never sent a heartbeat', () => {
      expect(reason(device({ lastHeartbeat: null }))).toBe('silent-too-long')
    })
  })

  describe("the device's own switch", () => {
    it('skips a device whose switch is off', () => {
      expect(reason(device({ offlineAlertsEnabled: false }))).toBe('switch-off')
    })

    it.each([true, undefined])(
      'watches a device whose switch is %s',
      (value) => {
        expect(reason(device({ offlineAlertsEnabled: value }))).toBeNull()
      },
    )
  })

  describe('the account', () => {
    it('skips a banned account', () => {
      expect(reason(device(), { isBanned: true })).toBe('account')
    })

    it('skips an account pending deletion', () => {
      expect(reason(device(), { accountDeletionRequestedAt: ago(10) })).toBe(
        'account',
      )
    })

    it('skips a device whose account is gone', () => {
      expect(reason(device(), null)).toBe('account')
    })
  })

  describe('plans', () => {
    const proOnly = resolveDeviceAlertSettings({ plans: ['pro'] }, {})

    it('watches every plan when the list is empty', () => {
      expect(reason(device(), account, 'custom-1')).toBeNull()
    })

    it('watches a listed plan', () => {
      expect(reason(device(), account, 'pro', proOnly)).toBeNull()
    })

    it('skips a plan that is not listed', () => {
      expect(reason(device(), account, 'free', proOnly)).toBe('plan')
    })

    it('counts an account without a plan as free', () => {
      const freeOnly = resolveDeviceAlertSettings({ plans: ['free'] }, {})
      expect(reason(device(), account, null, freeOnly)).toBeNull()
    })
  })
})

describe('offlineAfterMs', () => {
  const slow = (periodicJobMinutes: number) =>
    device({
      appVersionCode: PERIODIC_JOB_MIN_VERSION_CODE,
      configOverrides: { periodicJobMinutes },
    })

  it('is the setting for a device that reports often', () => {
    expect(offlineAfterMs(device(), settings)).toBe(120 * MINUTE_MS)
    expect(offlineAfterMs(slow(15), settings)).toBe(120 * MINUTE_MS)
  })

  it('is the job period plus grace when that is longer', () => {
    expect(offlineAfterMs(slow(180), settings)).toBe(195 * MINUTE_MS)
  })

  it('keeps a device with a 180 minute period online until its own limit', () => {
    expect(reason({ ...slow(180), lastHeartbeat: ago(195) })).toBe(
      'not-offline',
    )
    expect(reason({ ...slow(180), lastHeartbeat: ago(196) })).toBeNull()
  })

  it('ignores the period on a build without the periodic job', () => {
    const old = device({ configOverrides: { periodicJobMinutes: 180 } })
    expect(reason({ ...old, lastHeartbeat: ago(150) })).toBeNull()
  })
})

describe('repeatEndsAt', () => {
  it('is the last alert plus repeatAfterMinutes', () => {
    expect(
      repeatEndsAt(device({ offlineAlertNotifiedAt: ago(200) }), settings),
    ).toEqual(ago(200 - 360))
  })
})

describe('query bounds', () => {
  it('match the watch rules', () => {
    expect(offlineBefore(settings, NOW)).toEqual(ago(120))
    expect(watchWindowStart(settings, NOW)).toEqual(ago(7 * 24 * 60))
  })

  it('start no earlier than alertsSince', () => {
    const started = { ...settings, alertsSince: ago(600) }
    expect(watchWindowStart(started, NOW)).toEqual(ago(600))
    expect(
      reason(device({ lastHeartbeat: ago(601) }), account, 'free', started),
    ).toBe('silent-too-long')
    expect(
      reason(device({ lastHeartbeat: ago(599) }), account, 'free', started),
    ).toBeNull()
  })

  it('keep the watch window when alertsSince is older', () => {
    const old = { ...settings, alertsSince: ago(30 * 24 * 60) }
    expect(watchWindowStart(old, NOW)).toEqual(ago(7 * 24 * 60))
  })
})

describe('withinRepeatWindow', () => {
  it('is false for a device never alerted', () => {
    expect(withinRepeatWindow(device(), settings, NOW)).toBe(false)
  })

  it('is true inside repeatAfterMinutes of the last alert', () => {
    expect(
      withinRepeatWindow(
        device({ offlineAlertNotifiedAt: ago(359) }),
        settings,
        NOW,
      ),
    ).toBe(true)
  })

  it('is false once repeatAfterMinutes have passed', () => {
    expect(
      withinRepeatWindow(
        device({ offlineAlertNotifiedAt: ago(360) }),
        settings,
        NOW,
      ),
    ).toBe(false)
  })
})
