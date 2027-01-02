// How the app reached the device, read from the installer package the phone reports.

export const INSTALL_SOURCES = ['apk', 'play_store', 'other_store', 'unknown'] as const

export type InstallSource = (typeof INSTALL_SOURCES)[number]

const PLAY_STORE = 'com.android.vending'

const OTHER_STORES = new Set([
  'com.sec.android.app.samsungapps',
  'com.huawei.appmarket',
  'com.amazon.venezia',
  'com.xiaomi.mipicks',
  'com.oppo.market',
  'com.heytap.market',
  'org.fdroid.fdroid',
  'com.aurora.store',
])

// The package of entries and app builds that name none
export const ORIGINAL_APP_PACKAGE = 'com.vernu.sms'

// Newest released build of that package. Raise it if one more is released.
export const LAST_ORIGINAL_APP_VERSION_CODE = 27

// Android's own installer, which opens a downloaded file. Phone makers ship it
// under their own prefix. An empty or unknown name proves nothing.
const FILE_INSTALLER = /(^|\.)packageinstaller$/

function envPackages(key: string): string[] {
  return (process.env[key] ?? '')
    .replace(/["']/g, '')
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean)
}

// Whether a store updates the app that makes a call. Such an app never gets a
// link to the website download, see STORE_ONLY_PACKAGES in .env.example. For a
// package that the website offers too, only a call that reports an install from
// a file gets the link, so a claim, which reports no installer, never does.
export function updatedByStore(
  appPackage: string | null | undefined,
  installerPackage: string | null | undefined,
): boolean {
  const name = appPackage || ORIGINAL_APP_PACKAGE
  if (envPackages('STORE_ONLY_PACKAGES').includes(name)) return true
  return (
    envPackages('STORE_AND_WEBSITE_PACKAGES').includes(name) &&
    !FILE_INSTALLER.test(installerPackage ?? '')
  )
}

// What the owner of a device sees: the app it runs and where it came from.
// The original app was never on Google Play, so there that claim proves nothing.
export function installFacts(device: {
  appPackage?: string | null
  installSource?: InstallSource | null
}): { appPackage: string; installSource: InstallSource } {
  const appPackage = device.appPackage || ORIGINAL_APP_PACKAGE
  const source = device.installSource ?? 'unknown'
  const falseClaim = source === 'play_store' && appPackage === ORIGINAL_APP_PACKAGE
  return { appPackage, installSource: falseClaim ? 'unknown' : source }
}

// undefined means the build does not report an installer; any other unlisted name is an APK install
export function installSourceFor(installerPackage: string | undefined): InstallSource {
  if (installerPackage === undefined) return 'unknown'
  if (installerPackage === PLAY_STORE) return 'play_store'
  if (OTHER_STORES.has(installerPackage)) return 'other_store'
  return 'apk'
}
