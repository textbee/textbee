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

// Whether a store updates this app package. Such an app never gets a link to
// the website download, see STORE_ONLY_PACKAGES in .env.example.
export function updatedByStore(
  appPackage: string | null | undefined,
  installerPackage: string | null | undefined,
): boolean {
  if (!appPackage) return false
  if (envPackages('STORE_ONLY_PACKAGES').includes(appPackage)) return true
  return (
    envPackages('STORE_AND_WEBSITE_PACKAGES').includes(appPackage) &&
    !FILE_INSTALLER.test(installerPackage ?? '')
  )
}

// undefined means the build does not report an installer; any other unlisted name is an APK install
export function installSourceFor(installerPackage: string | undefined): InstallSource {
  if (installerPackage === undefined) return 'unknown'
  if (installerPackage === PLAY_STORE) return 'play_store'
  if (OTHER_STORES.has(installerPackage)) return 'other_store'
  return 'apk'
}
