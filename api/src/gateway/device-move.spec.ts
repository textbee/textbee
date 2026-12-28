import { setPlatformValues } from './app-settings'
import {
  DeviceConfig,
  OLD_APP_UNSUPPORTED_MOVE_TEXT,
  OLD_APP_UNSUPPORTED_TEXT,
  UNSUPPORTED_NOTICE_TEXT,
  deviceConfigFor,
} from './device-config'
import {
  MOVE_NOTICE_ID,
  MOVE_NOTICE_TEXT,
  MoveStatusDevice,
  appKind,
  moveNoticeFor,
  moveStatuses,
} from './device-move'
import { ORIGINAL_APP_PACKAGE } from './install-source'

const NOW = new Date('2026-12-20T12:00:00.000Z')
const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE
const ago = (ms: number) => new Date(NOW.getTime() - ms)

const NEW_APP = 'com.example.new'
const on = {
  newAppPackage: NEW_APP,
  moveNoticeEnabled: true,
  moveNoticeUrl: 'https://example.com/app',
}

// A device whose push works
const device = (over: Record<string, unknown> = {}): MoveStatusDevice => ({
  enabled: true,
  fcmToken: 'token',
  appVersionCode: 25,
  lastHeartbeat: ago(10 * MINUTE),
  ...over,
})

// Phones where messages would leave late, or not at all, without an always-on service
const withoutPush: [string, Record<string, unknown>][] = [
  ['no push token', { fcmToken: null }],
  [
    'a device that asks for its messages',
    {
      fcmToken: null,
      pullInfo: { pullCapable: true },
      pushInfo: { checkedAt: NOW },
    },
  ],
  ['a rejected push token', { fcmTokenInvalidatedAt: ago(HOUR) }],
  [
    'a push problem on the phone',
    { pushInfo: { unavailableSince: ago(HOUR), checkedAt: NOW } },
  ],
]

afterEach(() => setPlatformValues({}))

describe('which app a device runs', () => {
  it('is known only while a newer app is set', () => {
    expect(appKind(null)).toBeUndefined()
    expect(appKind(NEW_APP)).toBeUndefined()
    setPlatformValues({ newAppPackage: NEW_APP })
    expect(appKind(NEW_APP)).toBe('new')
    expect([null, undefined, '', ORIGINAL_APP_PACKAGE].map(appKind)).toEqual(
      Array(4).fill('old'),
    )
  })

  it('is unknown for any other package, and with the original package as the newer one', () => {
    setPlatformValues({ newAppPackage: NEW_APP })
    expect(appKind('com.example.new.dev')).toBeUndefined()
    setPlatformValues({ newAppPackage: ORIGINAL_APP_PACKAGE })
    expect(appKind(null)).toBeUndefined()
  })
})

describe('move status of the devices of an account', () => {
  const moved = (over: Record<string, unknown> = {}) =>
    device({
      appPackage: NEW_APP,
      replacedInstallAt: ago(48 * HOUR),
      replacedInstallLastSeenAt: ago(HOUR),
      ...over,
    })
  const phone = {
    phoneId: 'p1',
    phoneSigner: 's1',
    brand: 'Acme',
    model: 'One',
  }

  it('is empty while no newer app is set', () => {
    const devices = [
      moved({ _id: 'a', ...phone, lastHeartbeat: ago(9 * HOUR) }),
      device({ _id: 'b', ...phone }),
    ]
    expect(moveStatuses(devices, NOW)).toEqual([{}, {}])
  })

  describe('with a newer app set', () => {
    beforeEach(() => setPlatformValues({ newAppPackage: NEW_APP }))

    it('names the app', () => {
      expect(
        moveStatuses(
          [
            device({ appPackage: NEW_APP }),
            device(),
            device({ appPackage: 'com.example.other' }),
          ],
          NOW,
        ),
      ).toEqual([{ appKind: 'new' }, { appKind: 'old' }, {}])
    })

    it.each(withoutPush)('asks for the APK with %s', (_name, facts) => {
      expect(
        moveStatuses(
          [device(facts), device({ ...facts, appPackage: NEW_APP })],
          NOW,
        ),
      ).toEqual([{ appKind: 'old', moveNeedsApk: true }, { appKind: 'new' }])
    })

    it('says that the old app still runs after the move', () => {
      expect(moveStatuses([moved()], NOW)).toEqual([
        { appKind: 'new', oldAppRunning: true },
      ])
    })

    it.each<[string, Record<string, unknown>]>([
      ['the old app is quiet', { replacedInstallLastSeenAt: ago(3 * HOUR) }],
      [
        'the replaced install is the newer app too',
        { replacedInstallPackage: NEW_APP },
      ],
      ['no install was replaced', { replacedInstallAt: null }],
    ])('says nothing when %s', (_name, facts) => {
      expect(moveStatuses([moved(facts)], NOW)).toEqual([{ appKind: 'new' }])
    })

    it('says that the new app does not run while only the old one reports', () => {
      const status = [
        { appKind: 'new', oldAppRunning: true, newAppNotRunning: true },
      ]
      expect(
        moveStatuses([moved({ lastHeartbeat: ago(3 * HOUR) })], NOW),
      ).toEqual(status)
      expect(moveStatuses([moved({ lastHeartbeat: null })], NOW)).toEqual(
        status,
      )
    })

    it('says nothing about a quiet new app on a device that is off', () => {
      const off = { enabled: false, lastHeartbeat: ago(3 * HOUR) }
      expect(moveStatuses([moved(off)], NOW)).toEqual([
        { appKind: 'new', oldAppRunning: true },
      ])
    })

    it('waits two intervals of a device that reports rarely', () => {
      const rare = {
        heartbeatIntervalMinutes: 240,
        lastHeartbeat: ago(7 * HOUR),
      }
      expect(
        moveStatuses([moved(rare)], NOW)[0].newAppNotRunning,
      ).toBeUndefined()
    })

    it('pairs enabled devices that run the two apps on one phone', () => {
      const statuses = moveStatuses(
        [
          device({ _id: 'a', ...phone }),
          device({ _id: 'b', ...phone, appPackage: NEW_APP }),
          device({ _id: 'c', ...phone, appPackage: NEW_APP, enabled: false }),
          device({
            _id: 'd',
            ...phone,
            appPackage: NEW_APP,
            phoneSigner: 's2',
          }),
          device({ _id: 'e', appPackage: NEW_APP }),
        ],
        NOW,
      )
      expect(statuses.map((status) => status.samePhoneAs)).toEqual([
        ['b'],
        ['a'],
        undefined,
        undefined,
        undefined,
      ])
    })

    it('does not pair two models that share one id', () => {
      const pair = (over: Record<string, unknown>) =>
        moveStatuses(
          [
            device({ _id: 'a', ...phone }),
            device({ _id: 'b', ...phone, appPackage: NEW_APP, ...over }),
          ],
          NOW,
        ).some((status) => status.samePhoneAs)
      expect(pair({ model: 'Two' })).toBe(false)
      expect(pair({ brand: 'Other' })).toBe(false)
      expect(pair({ model: undefined })).toBe(false)
      expect(pair({ brand: 'ACME', model: ' one' })).toBe(true)
    })

    it('does not pair with a new app that went quiet', () => {
      const statuses = moveStatuses(
        [
          device({ _id: 'a', ...phone }),
          device({
            _id: 'b',
            ...phone,
            appPackage: NEW_APP,
            lastHeartbeat: ago(3 * HOUR),
          }),
        ],
        NOW,
      )
      expect(statuses.some((status) => status.samePhoneAs)).toBe(false)
    })

    it('does not pair two devices on the same app', () => {
      const two = [
        device({ _id: 'a', ...phone }),
        device({ _id: 'b', ...phone }),
      ]
      expect(moveStatuses(two, NOW).some((status) => status.samePhoneAs)).toBe(
        false,
      )
    })
  })
})

describe('move notice', () => {
  it('needs all three settings', () => {
    for (const key of Object.keys(on)) {
      setPlatformValues({ ...on, [key]: undefined })
      expect(moveNoticeFor(device(), 25)).toBeUndefined()
    }
  })

  it.each(['http://example.com/app', 'textbee://device-health'])(
    'takes only an https link, not %s',
    (moveNoticeUrl) => {
      setPlatformValues({
        ...on,
        moveNoticeUrl,
        latestVersionCode: 30,
        minSupportedVersionCode: 25,
      })
      expect(moveNoticeFor(device(), 25)).toBeUndefined()
      const old = deviceConfigFor(device({ appVersionCode: 24 }), NOW)
      expect(old.notices.map((notice) => notice.text)).toEqual([
        OLD_APP_UNSUPPORTED_TEXT,
      ])
      expect(old.notices[0].actionUrl).toBeUndefined()
    },
  )

  it('goes to a device on the old app', () => {
    setPlatformValues(on)
    const notice = {
      id: 'move-to-new-app',
      level: 'info',
      text: 'textbee has a new app. Move this device in 2 minutes. Your device ID and API keys stay the same.',
      actionLabel: 'Get the new app',
      actionUrl: 'https://example.com/app',
      dismissible: true,
    }
    expect(MOVE_NOTICE_TEXT).toBe(notice.text)
    expect(moveNoticeFor(device(), 25)).toEqual(notice)
    expect(
      moveNoticeFor(device({ appPackage: ORIGINAL_APP_PACKAGE }), 25),
    ).toEqual(notice)
  })

  it('goes to no other app', () => {
    setPlatformValues(on)
    expect(moveNoticeFor(device({ appPackage: NEW_APP }), 25)).toBeUndefined()
    expect(
      moveNoticeFor(device({ appPackage: 'com.example.other' }), 25),
    ).toBeUndefined()
  })

  it('goes only to builds that show notices', () => {
    setPlatformValues(on)
    expect(moveNoticeFor(device(), 21)).toBeUndefined()
    expect(moveNoticeFor(device(), 22)).toBeDefined()
  })

  it.each(withoutPush)('does not go to a device with %s', (_name, facts) => {
    setPlatformValues(on)
    expect(moveNoticeFor(device(facts), 25)).toBeUndefined()
  })

  it('can be switched for one device', () => {
    setPlatformValues(on)
    const off = device({ configOverrides: { moveNoticeEnabled: false } })
    expect(moveNoticeFor(off, 25)).toBeUndefined()
    setPlatformValues({ ...on, moveNoticeEnabled: false })
    const own = device({ configOverrides: { moveNoticeEnabled: true } })
    expect(moveNoticeFor(own, 25)).toBeDefined()
  })
})

describe('config of an app while a newer app is set', () => {
  const ids = (config: DeviceConfig) =>
    config.notices.map((notice) => notice.id)
  const newer = {
    latestVersionCode: 30,
    latestVersionName: '3.0.0',
    updateNotificationsEnabled: true,
  }

  it('lists the move notice before the set ones', () => {
    const notice = {
      id: 'admin-1',
      level: 'info',
      text: 'Hi',
      dismissible: true,
    }
    setPlatformValues({ ...on, ...newer, notice })
    expect(ids(deviceConfigFor(device(), NOW))).toEqual([
      MOVE_NOTICE_ID,
      'admin-1',
    ])
  })

  it('never offers the old app an update, whatever its own settings say', () => {
    setPlatformValues({ newAppPackage: NEW_APP, ...newer })
    const old = { appVersionName: '2.12.0' }
    for (const configOverrides of [undefined, newer]) {
      const config = deviceConfigFor(device({ ...old, configOverrides }), NOW)
      expect(config).toMatchObject({
        latestVersionCode: 25,
        latestVersionName: '2.12.0',
        updateNotificationsEnabled: false,
        notices: [],
      })
    }
  })

  it('still offers an update to the new app, and to the old one while none is set', () => {
    setPlatformValues({ newAppPackage: NEW_APP, ...newer })
    const updated = { latestVersionCode: 30, updateNotificationsEnabled: true }
    const newApp = deviceConfigFor(device({ appPackage: NEW_APP }), NOW)
    expect(newApp).toMatchObject(updated)
    expect(ids(newApp)).toEqual(['update-30-2026-51'])
    setPlatformValues(newer)
    expect(deviceConfigFor(device(), NOW)).toMatchObject(updated)
  })

  it('sends an unsupported old app to the new one', () => {
    setPlatformValues({ ...on, ...newer, minSupportedVersionCode: 26 })
    expect(deviceConfigFor(device(), NOW).notices).toEqual([
      {
        id: 'unsupported-26',
        level: 'warning',
        text: OLD_APP_UNSUPPORTED_MOVE_TEXT,
        actionLabel: 'Get the new app',
        actionUrl: on.moveNoticeUrl,
        dismissible: false,
      },
    ])
  })

  it.each([
    ...withoutPush.map(([name, facts]) => [name, facts, on] as const),
    ['no install link', {}, { ...on, moveNoticeUrl: '' }] as const,
    ['the move notice off', {}, { ...on, moveNoticeEnabled: false }] as const,
    [
      'the move notice off for it',
      { configOverrides: { moveNoticeEnabled: false } },
      on,
    ] as const,
  ])(
    'names no move to an unsupported old app with %s',
    (_name, facts, values) => {
      setPlatformValues({ ...values, ...newer, minSupportedVersionCode: 26 })
      expect(deviceConfigFor(device(facts), NOW).notices).toEqual([
        {
          id: 'unsupported-26',
          level: 'warning',
          text: OLD_APP_UNSUPPORTED_TEXT,
          dismissible: true,
        },
      ])
    },
  )

  it('does not hold the old app to a minimum above its last build', () => {
    setPlatformValues({ ...on, ...newer, minSupportedVersionCode: 28 })
    expect(ids(deviceConfigFor(device(), NOW))).toEqual([MOVE_NOTICE_ID])
    expect(ids(deviceConfigFor(device({ appPackage: NEW_APP }), NOW))).toEqual([
      'unsupported-28',
    ])
  })

  it('still sends an unsupported new app to its update', () => {
    setPlatformValues({ ...on, ...newer, minSupportedVersionCode: 26 })
    const newApp = deviceConfigFor(device({ appPackage: NEW_APP }), NOW)
    expect(newApp.notices[0].text).toBe(UNSUPPORTED_NOTICE_TEXT)
    expect(newApp.notices[0].actionLabel).toBe('Update')
  })

  it('is about the app that asks, not only the one stored', () => {
    setPlatformValues({ ...on, ...newer })
    // The new app calls for a device that still names the old one
    expect(ids(deviceConfigFor(device(), NOW, false, NEW_APP))).toEqual([
      'update-30-2026-51',
    ])
    // The old app calls for a device that moved
    const moved = device({ appPackage: NEW_APP })
    expect(deviceConfigFor(moved, NOW, false, null)).toMatchObject({
      updateNotificationsEnabled: false,
      notices: [],
    })
  })
})
