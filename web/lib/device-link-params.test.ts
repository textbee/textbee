import { afterEach, describe, expect, it, vi } from 'vitest'
import { appReturnUrl, cleanDeviceId, dashboardUrl, returnApps } from './device-link-params'

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('appReturnUrl', () => {
  it('builds the intent address for the two textbee apps only, with the dashboard as the fallback', () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://app.textbee.dev')
    expect(appReturnUrl('app', 'com.vernu.sms')).toBe(
      'intent://device-link/done#Intent;scheme=textbee;package=com.vernu.sms;S.browser_fallback_url=https%3A%2F%2Fapp.textbee.dev%2Fdashboard;end'
    )
    expect(appReturnUrl('app', 'com.vernu.sms.dev')).toBe(
      'intent://device-link/done#Intent;scheme=textbee;package=com.vernu.sms.dev;S.browser_fallback_url=https%3A%2F%2Fapp.textbee.dev%2Fdashboard;end'
    )
    expect(appReturnUrl('app', 'com.vernu.sms;end')).toBeNull()
    expect(appReturnUrl('app', undefined)).toBeNull()
    expect(appReturnUrl('APP', 'com.vernu.sms')).toBeNull()
    expect(appReturnUrl(undefined, 'com.vernu.sms')).toBeNull()
  })
})

describe('returnApps', () => {
  it('holds the two textbee apps when no extra packages are set', () => {
    vi.stubEnv('NEXT_PUBLIC_DEVICE_LINK_EXTRA_APPS', undefined)
    expect([...returnApps('')]).toEqual(['com.vernu.sms', 'com.vernu.sms.dev'])
    expect([...returnApps(undefined)]).toEqual(['com.vernu.sms', 'com.vernu.sms.dev'])
  })

  it('adds valid extra packages and ignores invalid entries', () => {
    const apps = returnApps(' com.example.other , ,com.example.second,bad;end,nodots,1com.example,com..example,com.example.')
    expect([...apps]).toEqual([
      'com.vernu.sms',
      'com.vernu.sms.dev',
      'com.example.other',
      'com.example.second',
    ])
  })

  it('ignores an entry over 255 characters', () => {
    const long = `com.${'a'.repeat(252)}`
    expect(long.length).toBe(256)
    expect(returnApps(long).has(long)).toBe(false)
    const max = `com.${'a'.repeat(251)}`
    expect(returnApps(max).has(max)).toBe(true)
  })

  it('never keeps a newline in a package name', () => {
    // A newline inside an entry makes it invalid
    expect(returnApps('com.example.other\ncom.example.second').size).toBe(2)
    // A trailing newline, as an env tool may add, is trimmed like a space
    const apps = returnApps('com.example.other\n')
    expect(apps.has('com.example.other')).toBe(true)
    expect(apps.has('com.example.other\n')).toBe(false)
  })
})

describe('appReturnUrl with extra packages', () => {
  it('returns to an extra package only when it is configured', () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://app.textbee.dev')
    vi.stubEnv('NEXT_PUBLIC_DEVICE_LINK_EXTRA_APPS', undefined)
    expect(appReturnUrl('app', 'com.example.other')).toBeNull()

    vi.stubEnv('NEXT_PUBLIC_DEVICE_LINK_EXTRA_APPS', 'com.example.other')
    expect(appReturnUrl('app', 'com.example.other')).toBe(
      'intent://device-link/done#Intent;scheme=textbee;package=com.example.other;S.browser_fallback_url=https%3A%2F%2Fapp.textbee.dev%2Fdashboard;end'
    )
    expect(appReturnUrl('app', 'com.vernu.sms')).not.toBeNull()
    expect(appReturnUrl('app', 'com.example.unknown')).toBeNull()
  })
})

describe('dashboardUrl', () => {
  it('uses the origin of the configured site, or the public site', () => {
    expect(dashboardUrl('http://localhost:3000/')).toBe('http://localhost:3000/dashboard')
    expect(dashboardUrl('https://dev.example.com/x?y=1')).toBe('https://dev.example.com/dashboard')
    // Without a configured site, whatever the machine running the test has set
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', undefined)
    expect(dashboardUrl(undefined)).toBe('https://app.textbee.dev/dashboard')
    expect(dashboardUrl('javascript:alert(1)')).toBe('https://app.textbee.dev/dashboard')
    expect(dashboardUrl('not a url')).toBe('https://app.textbee.dev/dashboard')
  })
})

describe('cleanDeviceId', () => {
  it('keeps a 24 character hex id in small letters and drops anything else', () => {
    expect(cleanDeviceId('665F1C2AB3D4E5F6A7B8C9D0')).toBe('665f1c2ab3d4e5f6a7b8c9d0')
    expect(cleanDeviceId('665f1c2ab3d4e5f6a7b8c9d')).toBeUndefined()
    expect(cleanDeviceId('665f1c2ab3d4e5f6a7b8c9d0&x=1')).toBeUndefined()
    expect(cleanDeviceId(42)).toBeUndefined()
  })
})
