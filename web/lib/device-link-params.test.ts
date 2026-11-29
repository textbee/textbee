import { afterEach, describe, expect, it, vi } from 'vitest'
import { appReturnUrl, cleanDeviceId, dashboardUrl } from './device-link-params'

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
