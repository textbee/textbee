import { model } from 'mongoose'
import * as pushSwitch from '../common/push-switch'
import { setPlatformValues } from './app-settings'
import {
  PUSH_TOKEN_ERROR_MAX,
  deliveryMode,
  heartbeatDropsToken,
  pushInfoReport,
  pushUnavailableSince,
  registrationDropsToken,
  reportsNoPush,
} from './delivery-mode'
import { deviceConfigFor, fleetDeviceConfig } from './device-config'
import { deviceIsUnreachable, leaveForClaim } from './push-ownership'
import { movedConfig } from './replaced-install'
import { DeviceSchema } from './schemas/device.schema'

const now = new Date('2026-12-23T10:00:00Z')
const capable = {
  appVersionCode: 27,
  pullInfo: { pullCapable: true },
  // Written by the call that said the phone has no token
  pushInfo: { checkedAt: now },
}
const before = new Date(now.getTime() - 1000)
const after = new Date(now.getTime() + 1000)

describe('deliveryMode', () => {
  it.each([
    ['a token', { fcmToken: 't' }, 'push'],
    ['a token and claiming', { ...capable, fcmToken: 't' }, 'push'],
    [
      'a rejected token and an old build',
      { fcmToken: 't', fcmTokenInvalidatedAt: now, lastHeartbeat: after },
      'push',
    ],
    [
      'a rejected token and an app that reported after it',
      {
        ...capable,
        fcmToken: 't',
        fcmTokenInvalidatedAt: now,
        lastHeartbeat: after,
      },
      'poll',
    ],
    [
      'a rejected token and an app silent since, as after an uninstall',
      {
        ...capable,
        fcmToken: 't',
        fcmTokenInvalidatedAt: now,
        lastHeartbeat: before,
      },
      'push',
    ],
    [
      'a rejected token and no heartbeat at all',
      { ...capable, fcmToken: 't', fcmTokenInvalidatedAt: now },
      'push',
    ],
    [
      'no token and no report since it was lost',
      { ...capable, pushInfo: undefined },
      'none',
    ],
    ['no token and claiming', capable, 'poll'],
    ['an empty token and claiming', { ...capable, fcmToken: '' }, 'poll'],
    [
      'claiming switched off for it',
      { ...capable, configOverrides: { pullEnabled: false } },
      'none',
    ],
    [
      'claiming switched on for it',
      { ...capable, configOverrides: { pullEnabled: true } },
      'poll',
    ],
    [
      'a build without send memory',
      { appVersionCode: 18, pullInfo: { pullCapable: true } },
      'none',
    ],
    [
      'a phone that went back to an old build',
      { ...capable, appVersionInfo: { versionCode: 18 } },
      'none',
    ],
    ['nothing known', {}, 'none'],
  ])('with %s is %s', (_name, device: any, mode) => {
    expect(deliveryMode(device)).toBe(mode)
  })

  describe('with poll mode switched off', () => {
    const lost = {
      ...capable,
      fcmToken: 't',
      fcmTokenInvalidatedAt: now,
      lastHeartbeat: after,
    }
    afterEach(() => setPlatformValues({}))

    it('is push for a rejected token and none without a token, for all devices', () => {
      setPlatformValues({ pollModeEnabled: false })
      expect(deliveryMode(lost)).toBe('push')
      expect(deliveryMode(capable)).toBe('none')
      expect(deviceConfigFor(capable)).toMatchObject({ pullEnabled: false })
      // One device can still have it
      expect(
        deliveryMode({
          ...capable,
          configOverrides: { pollModeEnabled: true },
        }),
      ).toBe('poll')
    })

    it('can be off for one device', () => {
      const configOverrides = { pollModeEnabled: false }
      expect(deliveryMode({ ...lost, configOverrides })).toBe('push')
      expect(deliveryMode({ ...capable, configOverrides })).toBe('none')
    })
  })

  describe('on a server without push', () => {
    beforeEach(() => {
      jest.spyOn(pushSwitch, 'pushIsOff').mockReturnValue(true)
    })
    afterEach(() => {
      jest.restoreAllMocks()
      setPlatformValues({})
    })

    it.each([
      ['a token and claiming', { ...capable, fcmToken: 't' }, 'poll'],
      [
        'a token and an app that never reported a push problem',
        { ...capable, fcmToken: 't', pushInfo: undefined },
        'poll',
      ],
      ['no token and claiming', capable, 'poll'],
      ['a token and an app that cannot ask', { fcmToken: 't' }, 'none'],
      [
        'a token and a build without send memory',
        { ...capable, fcmToken: 't', appVersionCode: 18 },
        'none',
      ],
      [
        'a token and a release that has not said yet that it can ask',
        { fcmToken: 't', appVersionCode: 22 },
        'poll',
      ],
      [
        'a token and an older build that has not said it',
        { fcmToken: 't', appVersionCode: 21 },
        'none',
      ],
      [
        'a token and a release that says it cannot ask',
        { fcmToken: 't', appVersionCode: 22, pullInfo: { pullCapable: false } },
        'none',
      ],
      ['no token and a release that has not said it', { appVersionCode: 22 }, 'none'],
      ['nothing known', {}, 'none'],
      ['no device', null, 'none'],
    ])('with %s is %s', (_name, device: any, mode) => {
      expect(deliveryMode(device)).toBe(mode)
    })

    it('tells a device with a token to ask', () => {
      expect(deviceConfigFor({ ...capable, fcmToken: 't' })).toMatchObject({
        deliveryMode: 'poll',
        pullEnabled: true,
        pollIntervalSeconds: 60,
      })
    })

    it('cannot reach a device that does not ask, with any switch', () => {
      const old = { appVersionCode: 20, fcmToken: 't', lastHeartbeat: new Date() }
      setPlatformValues({ recoveryPollEnabled: true })
      process.env.RECOVERABLE_PUSH_FAILURES_ENABLED = 'true'
      expect(deviceIsUnreachable(old)).toBe(true)
      delete process.env.RECOVERABLE_PUSH_FAILURES_ENABLED
      expect(deviceIsUnreachable(old)).toBe(true)
      expect(deviceIsUnreachable({ ...capable, fcmToken: 't' })).toBe(false)
    })
  })

  it('is none for no device', () => {
    expect(deliveryMode(null)).toBe('none')
  })
})

describe('the config of a device in poll mode', () => {
  afterEach(() => setPlatformValues({}))

  it('turns claiming on and carries the interval', () => {
    expect(deviceConfigFor(capable)).toMatchObject({
      pullEnabled: true,
      pollIntervalSeconds: 60,
      deliveryMode: 'poll',
    })
  })

  it('reads the interval from the platform and the device, in range only', () => {
    setPlatformValues({ pollIntervalSeconds: 120 })
    expect(deviceConfigFor(capable).pollIntervalSeconds).toBe(120)
    const own = (pollIntervalSeconds: number) =>
      deviceConfigFor({ ...capable, configOverrides: { pollIntervalSeconds } })
        .pollIntervalSeconds
    expect(own(300)).toBe(300)
    expect(own(5)).toBe(120)
  })

  it('stays as it was for push, with only the mode added for a build that can claim', () => {
    const push = deviceConfigFor({ ...capable, fcmToken: 't' })
    expect(push).toMatchObject({ pullEnabled: false, deliveryMode: 'push' })
    expect(push).not.toHaveProperty('pollIntervalSeconds')
    const old = deviceConfigFor({ appVersionCode: 21, fcmToken: 't' })
    expect(old).not.toHaveProperty('deliveryMode')
    expect(old).not.toHaveProperty('pollIntervalSeconds')
    expect(fleetDeviceConfig()).not.toHaveProperty('pollIntervalSeconds')
  })

  it('says none when claiming is switched off for the device', () => {
    const config = deviceConfigFor({
      ...capable,
      configOverrides: { pullEnabled: false },
    })
    expect(config).toMatchObject({ pullEnabled: false, deliveryMode: 'none' })
    expect(config).not.toHaveProperty('pollIntervalSeconds')
  })

  it('gives a replaced install no fast polling', () => {
    expect(movedConfig(deviceConfigFor(capable))).not.toHaveProperty(
      'pollIntervalSeconds',
    )
  })
})

describe('push reports', () => {
  it('a token makes the call a push call', () => {
    expect(reportsNoPush({ pushUnavailable: true })).toBe(true)
    expect(reportsNoPush({ pushUnavailable: true, fcmToken: 't' })).toBe(false)
    expect(reportsNoPush({ pushUnavailable: 'true' as any })).toBe(false)
    expect(reportsNoPush({})).toBe(false)
  })

  it.each([
    [0, false],
    [1, true],
    [2, false],
    [3, true],
    [9, true],
    [18, false],
    [undefined, false],
  ])(
    'a heartbeat with status %s drops the token: %s',
    (playServicesStatus, drops) => {
      expect(
        heartbeatDropsToken(
          { pushUnavailable: true, playServicesStatus },
          { pushInstallId: 'a' },
          'a',
        ),
      ).toBe(drops)
      expect(
        heartbeatDropsToken(
          { pushUnavailable: true, playServicesStatus, fcmToken: 't' },
          { pushInstallId: 'a' },
          'a',
        ),
      ).toBe(false)
    },
  )

  it('a build without push drops the token without a status', () => {
    const report = {
      pushUnavailable: true,
      pushTokenError: 'PUSH_NOT_IN_BUILD',
    }
    const device = { pushInstallId: 'a' }
    expect(heartbeatDropsToken(report, device, 'a')).toBe(true)
    expect(registrationDropsToken(report, device, 'a')).toBe(true)
    // Another install knows nothing about the push of the one that holds the token
    expect(heartbeatDropsToken(report, device, 'b')).toBe(false)
    const other = { ...report, pushTokenError: 'SERVICE_NOT_AVAILABLE' }
    expect(heartbeatDropsToken(other, device, 'a')).toBe(false)
    expect(registrationDropsToken(other, device, 'a')).toBe(false)
  })

  it('stores checked and bounded facts', () => {
    expect(
      pushInfoReport({ playServicesStatus: 1, pushTokenError: ' E ' }, now),
    ).toEqual({
      playServicesStatus: 1,
      tokenError: 'E',
      checkedAt: now,
    })
    expect(
      pushInfoReport({ pushTokenError: 'x'.repeat(500) }, now).tokenError,
    ).toHaveLength(PUSH_TOKEN_ERROR_MAX)
    for (const playServicesStatus of [-1, 1001, 1.5, '1', null] as any[]) {
      expect(pushInfoReport({ playServicesStatus }, now)).toBeUndefined()
    }
    expect(
      pushInfoReport({ pushTokenError: { $gt: '' } as any }, now),
    ).toBeUndefined()
    expect(pushInfoReport({ fcmToken: 't' }, now)).toBeUndefined()
    expect(pushInfoReport({ pushUnavailable: true }, now)).toEqual({
      checkedAt: now,
    })
  })

  it('a token ends the stored problem', () => {
    const stored = { playServicesStatus: 1, tokenError: 'E' }
    expect(pushInfoReport({ fcmToken: 't' }, now, stored)).toEqual({
      playServicesStatus: null,
      tokenError: null,
      checkedAt: now,
    })
    expect(
      pushInfoReport({ fcmToken: 't' }, now, {
        playServicesStatus: null,
        tokenError: null,
      }),
    ).toBeUndefined()
  })
})

describe('deviceIsUnreachable', () => {
  afterEach(() => setPlatformValues({}))

  it('holds only without any token and without any way to ask', () => {
    expect(deviceIsUnreachable({ appVersionCode: 18 })).toBe(true)
    expect(deviceIsUnreachable({ appVersionCode: 18, fcmToken: 't' })).toBe(
      false,
    )
    // A stored token the push service rejected is tried, as before
    expect(
      deviceIsUnreachable({
        appVersionCode: 18,
        fcmToken: 't',
        fcmTokenInvalidatedAt: now,
      }),
    ).toBe(false)
    expect(deviceIsUnreachable(capable)).toBe(false)
    expect(deviceIsUnreachable(null)).toBe(false)
  })

  it('leaves a build that asks through the older endpoint as it was', () => {
    const device = { appVersionCode: 20, lastHeartbeat: new Date() }
    setPlatformValues({ recoveryPollEnabled: true })
    // A rejected push is not kept for it, so asking would bring nothing
    expect(deviceIsUnreachable(device)).toBe(true)
    process.env.RECOVERABLE_PUSH_FAILURES_ENABLED = 'true'
    expect(deviceIsUnreachable(device)).toBe(false)
    delete process.env.RECOVERABLE_PUSH_FAILURES_ENABLED
  })
})

describe('a token whose phone reports no push for hours', () => {
  const at = (hours: number) => new Date(now.getTime() + hours * 3600 * 1000)
  const reported = (since: number, last: number, over = {}) =>
    deliveryMode({
      ...capable,
      fcmToken: 't',
      pushInfo: { unavailableSince: at(since), checkedAt: at(last) },
      ...over,
    })

  it('changes to poll after 6 hours of reports', () => {
    expect(reported(0, 5.9)).toBe('push')
    expect(reported(0, 6)).toBe('poll')
  })

  it('stays push when a push arrived after the first report', () => {
    const pullInfo = (hours: number) => ({
      pullInfo: { pullCapable: true, lastPushReceivedAt: at(hours) },
    })
    expect(reported(0, 9, pullInfo(4))).toBe('push')
    expect(reported(0, 9, pullInfo(-1))).toBe('poll')
    // The clock of the phone is ahead
    expect(reported(0, 9, pullInfo(500))).toBe('poll')
  })

  it('stays push when the app cannot ask, so nothing gets lost', () => {
    expect(reported(0, 9, { pullInfo: {} })).toBe('push')
    expect(reported(0, 9, { configOverrides: { pullEnabled: false } })).toBe(
      'push',
    )
  })

  const report = { pushUnavailable: true, playServicesStatus: 0 }
  const device = (since?: number, last?: number) => ({
    fcmToken: 't',
    pushInfo:
      since === undefined
        ? undefined
        : { unavailableSince: at(since), checkedAt: at(last) },
  })

  it('counts reports in a row only', () => {
    expect(pushUnavailableSince(report, device(), false, at(0))).toEqual(at(0))
    expect(
      pushUnavailableSince(report, device(0, 1), false, at(2)),
    ).toBeUndefined()
    // The phone was offline in between
    expect(pushUnavailableSince(report, device(0, 1), false, at(9))).toEqual(
      at(9),
    )
  })

  it('ends with a token or without a stored one, and ignores other calls', () => {
    expect(
      pushUnavailableSince({ fcmToken: 't' }, device(0, 1), false, at(2)),
    ).toBeNull()
    expect(pushUnavailableSince(report, device(0, 1), true, at(2))).toBeNull()
    expect(
      pushUnavailableSince({ fcmToken: 't' }, device(), false, at(2)),
    ).toBeUndefined()
    expect(pushUnavailableSince({}, device(0, 1), false, at(2))).toBeUndefined()
  })
})

it('leaveForClaim takes only rows nothing has, and stamps the build that will claim', () => {
  const { filter, update } = leaveForClaim(['a'], capable, now)
  expect(filter).toMatchObject({
    'metadata.pushJob': { $exists: false },
    'metadata.handedTo': { $exists: false },
    'metadata.claimableAt': { $exists: false },
  })
  expect(update.$set).toEqual({
    status: 'pending',
    'metadata.claimableAt': now,
    'metadata.transport': 'pull',
    'metadata.appVersionCode': 27,
    dispatchDueAt: now,
  })
})

describe('deliveryMode in device replies', () => {
  const DeviceModel = model('DeliveryModeDevice', DeviceSchema)

  it('is there, without the token, the install ids and the raw facts', () => {
    const json: any = new DeviceModel({
      ...capable,
      fcmToken: 'secret',
      pushInstallId: 'install',
      pushInfo: { playServicesStatus: 0 },
    } as any).toJSON()
    expect(json.deliveryMode).toBe('push')
    for (const hidden of [
      'fcmToken',
      'pushInstallId',
      'installId',
      'ownerInstallId',
      'pushInfo',
    ]) {
      expect(json).not.toHaveProperty(hidden)
    }
  })

  it('is left out when the token was not loaded', () => {
    const partial = DeviceModel.hydrate(
      { ...capable } as any,
      { fcmToken: 0 } as any,
    )
    expect(partial.toJSON()).not.toHaveProperty('deliveryMode')
  })
})
