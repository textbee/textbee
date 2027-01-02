import { resolveDeviceAlertSettings } from './device-alert-settings'
import {
  alertVersionCode,
  nextRunAfter,
  offlineAfterMs,
  offlineAfterMinutes,
  offlineDecision,
  offlineReads,
  PERIODIC_JOB_MIN_VERSION_CODE,
  planNamesByUser,
  repeatEndsAt,
  runRestarts,
  STALE_AFTER_MS,
  staleLimitMs,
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
  jobMinutes = 30,
) => watchSkipReason(d, a, plan, s, NOW, jobMinutes)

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
  const slow = device({ appVersionCode: PERIODIC_JOB_MIN_VERSION_CODE })

  it('is the setting for a device that reports often', () => {
    expect(offlineAfterMs(device(), settings, 30)).toBe(120 * MINUTE_MS)
    expect(offlineAfterMs(slow, settings, 15)).toBe(120 * MINUTE_MS)
  })

  it('is the job period plus grace when that is longer', () => {
    expect(offlineAfterMs(slow, settings, 180)).toBe(195 * MINUTE_MS)
  })

  it('keeps a device with a 180 minute period online until its own limit', () => {
    const at = (minutes: number) => ({ ...slow, lastHeartbeat: ago(minutes) })
    expect(reason(at(195), account, 'free', settings, 180)).toBe('not-offline')
    expect(reason(at(196), account, 'free', settings, 180)).toBeNull()
  })

  it('ignores the period on a build without the periodic job', () => {
    expect(
      reason(
        device({ lastHeartbeat: ago(150) }),
        account,
        'free',
        settings,
        180,
      ),
    ).toBeNull()
  })
})

describe('the own alert time of a device', () => {
  it.each([60, 720, 2880])('uses %s minutes in place of the setting', (own) => {
    const d = (minutes: number) =>
      device({ offlineAlertAfterMinutes: own, lastHeartbeat: ago(minutes) })
    expect(offlineAfterMinutes(d(0), settings)).toBe(own)
    expect(reason(d(own))).toBe('not-offline')
    expect(reason(d(own + 1))).toBeNull()
  })

  it.each([undefined, null, 0, 59, 2881, 60.5, NaN, '60'])(
    'uses the setting for %s',
    (own) => {
      expect(
        offlineAfterMinutes({ offlineAlertAfterMinutes: own as any }, settings),
      ).toBe(120)
    },
  )

  it('alerts after 48 hours with a watch window of 1 day', () => {
    const short = { ...settings, watchWindowDays: 1 }
    const silent = { lastHeartbeat: ago(2881) }
    const own = device({ ...silent, offlineAlertAfterMinutes: 2880 })
    expect(reason(own, account, 'free', short)).toBeNull()
    expect(reason(device(silent), account, 'free', short)).toBe(
      'silent-too-long',
    )
  })

  it('never goes below the limit of the job period', () => {
    const slow = device({
      appVersionCode: PERIODIC_JOB_MIN_VERSION_CODE,
      offlineAlertAfterMinutes: 60,
    })
    expect(offlineAfterMs(slow, settings, 180)).toBe(195 * MINUTE_MS)
    // The default job period fits under the shortest time
    expect(offlineAfterMs(slow, settings, 30)).toBe(60 * MINUTE_MS)
  })
})

describe('staleLimitMs', () => {
  it('is the fixed limit before the periodic job build', () => {
    expect(staleLimitMs({ appVersionCode: 21 }, 180)).toBe(STALE_AFTER_MS)
  })

  it('reads the heartbeat build first, as the heartbeat check does', () => {
    expect(
      staleLimitMs(
        { appVersionCode: 30, appVersionInfo: { versionCode: 21 } },
        180,
      ),
    ).toBe(STALE_AFTER_MS)
  })

  it('is the job period plus grace from that build', () => {
    expect(staleLimitMs({ appVersionCode: 22 }, 30)).toBe(45 * MINUTE_MS)
  })
})

describe('offlineDecision', () => {
  const decide = (d: WatchedDevice, s = settings) =>
    offlineDecision(d, account, 'free', s, NOW, 30)

  it('alerts a watched device that went silent', () => {
    expect(decide(device())).toEqual({ action: 'alert' })
  })

  it('waits for a device within its own limit', () => {
    expect(decide(device({ lastHeartbeat: ago(60) }))).toEqual({
      action: 'wait',
    })
  })

  it('alerts a due repeat episode even within the device limit', () => {
    expect(
      decide(
        device({ lastHeartbeat: ago(60), offlineAlert: { since: ago(60) } }),
      ),
    ).toEqual({ action: 'alert' })
  })

  it('holds a device alerted inside the repeat window until it ends', () => {
    const d = device({ offlineAlertNotifiedAt: ago(200) })
    expect(decide(d)).toEqual({
      action: 'skip',
      reason: 'repeat',
      retryAt: ago(200 - 360),
    })
  })

  it('names the first rule that fails', () => {
    expect(decide(device({ offlineAlertsEnabled: false }))).toEqual({
      action: 'skip',
      reason: 'switch-off',
    })
  })
})

describe('runRestarts', () => {
  it('restarts on the first run and after a gap', () => {
    expect(runRestarts({ alertsSince: null, lastRunAt: ago(5) }, NOW)).toBe(
      true,
    )
    expect(runRestarts({ alertsSince: ago(600), lastRunAt: null }, NOW)).toBe(
      true,
    )
    expect(
      runRestarts({ alertsSince: ago(600), lastRunAt: ago(16) }, NOW),
    ).toBe(true)
  })

  it('goes on when the last run is recent', () => {
    expect(
      runRestarts({ alertsSince: ago(600), lastRunAt: ago(15) }, NOW),
    ).toBe(false)
  })
})

describe('nextRunAfter', () => {
  it('is the next five minute mark', () => {
    expect(nextRunAfter(new Date('2026-12-14T12:03:20Z'))).toEqual(
      new Date('2026-12-14T12:05:00Z'),
    )
    expect(nextRunAfter(new Date('2026-12-14T12:05:00Z'))).toEqual(
      new Date('2026-12-14T12:10:00Z'),
    )
  })
})

describe('planNamesByUser', () => {
  it('maps accounts to the name of their plan', () => {
    const names = planNamesByUser([
      { user: 'a', plan: { name: 'pro' } },
      { user: 'b', plan: null },
      { user: 'c', plan: { name: 7 } },
    ])
    expect([...names]).toEqual([['a', 'pro']])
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
    expect(offlineReads(settings, NOW).map((r) => r.before)).toEqual([
      ago(120),
      ago(60),
    ])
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
