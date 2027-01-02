import { installFacts, installSourceFor, updatedByStore } from './install-source'

describe('installFacts', () => {
  it.each([
    [{}, 'com.vernu.sms', 'unknown'],
    [{ appPackage: '', installSource: 'apk' }, 'com.vernu.sms', 'apk'],
    [{ appPackage: 'app.textbee', installSource: 'play_store' }, 'app.textbee', 'play_store'],
    // Never on Google Play, so the claim proves nothing
    [{ installSource: 'play_store' }, 'com.vernu.sms', 'unknown'],
    [{ appPackage: 'com.vernu.sms', installSource: 'play_store' }, 'com.vernu.sms', 'unknown'],
  ] as const)('reads %j', (device, appPackage, installSource) => {
    expect(installFacts(device)).toEqual({ appPackage, installSource })
  })
})

describe('installSourceFor', () => {
  it('reads the Play Store installer as play_store', () => {
    expect(installSourceFor('com.android.vending')).toBe('play_store')
  })

  it.each([
    'com.sec.android.app.samsungapps',
    'com.huawei.appmarket',
    'com.amazon.venezia',
    'com.xiaomi.mipicks',
    'com.oppo.market',
    'com.heytap.market',
    'org.fdroid.fdroid',
    'com.aurora.store',
  ])('reads %s as other_store', (installer) => {
    expect(installSourceFor(installer)).toBe('other_store')
  })

  it.each([
    '',
    'com.google.android.packageinstaller',
    'com.android.packageinstaller',
    'com.miui.packageinstaller',
    'com.android.shell',
    'com.android.chrome',
  ])('reads "%s" as apk', (installer) => {
    expect(installSourceFor(installer)).toBe('apk')
  })

  it('reads a field that was not sent as unknown', () => {
    expect(installSourceFor(undefined)).toBe('unknown')
  })
})

describe('updatedByStore', () => {
  const FILE = 'com.google.android.packageinstaller'
  const originalEnv = { ...process.env }

  beforeEach(() => {
    process.env.STORE_ONLY_PACKAGES = ' com.example.other, com.example.storeonly '
    process.env.STORE_AND_WEBSITE_PACKAGES = '"com.example.both"'
  })

  afterEach(() => {
    process.env = { ...originalEnv }
  })

  it('is false for every package when the lists are not set', () => {
    delete process.env.STORE_ONLY_PACKAGES
    process.env.STORE_AND_WEBSITE_PACKAGES = ''
    for (const appPackage of ['', 'com.example.storeonly', 'com.example.both'])
      expect(updatedByStore(appPackage, 'com.android.vending')).toBe(false)
  })

  it.each([undefined, null, '', 'com.vernu.sms', 'com.vernu.sms.dev', 'com.example.app', 'toString'])(
    'is false for the package %p, from any installer',
    (appPackage) => {
      for (const installer of [undefined, '', FILE, 'com.android.vending'])
        expect(updatedByStore(appPackage, installer)).toBe(false)
    },
  )

  it('is true for a package that only stores offer, from any installer', () => {
    for (const installer of [undefined, '', FILE, 'org.fdroid.fdroid'])
      expect(updatedByStore('com.example.storeonly', installer)).toBe(true)
  })

  it.each([
    FILE,
    'com.android.packageinstaller',
    'com.miui.packageinstaller',
    'com.samsung.android.packageinstaller',
  ])('is false for a package the website offers too, installed from a file by %s', (installer) => {
    expect(updatedByStore('com.example.both', installer)).toBe(false)
  })

  it.each(['STORE_ONLY_PACKAGES', 'STORE_AND_WEBSITE_PACKAGES'])(
    'counts an app without a package name as the original one in %s',
    (list) => {
      process.env[list] = 'com.vernu.sms'
      for (const appPackage of [undefined, '', 'com.vernu.sms']) {
        expect(updatedByStore(appPackage, 'com.android.vending')).toBe(true)
        expect(updatedByStore(appPackage, FILE)).toBe(list === 'STORE_ONLY_PACKAGES')
      }
    },
  )

  // Only a file installer proves that no store updates the app
  it.each([undefined, null, '', 'com.android.vending', 'com.android.shell', 'com.example.store'])(
    'is true for that package with the installer %p',
    (installer) => {
      expect(updatedByStore('com.example.both', installer)).toBe(true)
    },
  )
})
