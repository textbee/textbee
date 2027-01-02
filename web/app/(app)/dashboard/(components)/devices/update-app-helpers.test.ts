import { describe, expect, it } from 'vitest'
import {
  formatAppVersion,
  formatDeviceVersion,
  formatDeviceVersionShort,
  getOutdatedDevices,
} from './update-app-helpers'

describe('formatAppVersion', () => {
  it('shows the name with the build number', () => {
    expect(formatAppVersion('2.9.0', 20)).toBe('2.9.0 (build 20)')
  })

  it('falls back to whichever part is known', () => {
    expect(formatAppVersion('2.9.0', null)).toBe('2.9.0')
    expect(formatAppVersion(null, 17)).toBe('build 17')
    expect(formatAppVersion('  ', 17)).toBe('build 17')
    expect(formatAppVersion(null, null)).toBeNull()
  })
})

describe('getOutdatedDevices', () => {
  const device = { _id: 'device_1', brand: 'Google', model: 'Pixel 8', appVersionCode: 25 }

  it('leaves out a device on the old app, which has no update', () => {
    expect(getOutdatedDevices([{ ...device, appKind: 'old' }], 30)).toEqual([])
    expect(getOutdatedDevices([{ ...device, appKind: 'new' }], 30)).toHaveLength(1)
    expect(getOutdatedDevices([device], 30)).toHaveLength(1)
  })
})

describe('formatDeviceVersion', () => {
  const base = { _id: 'd1', brand: 'samsung', model: 'SM-A346E' }

  it('uses the version the heartbeat reported', () => {
    expect(
      formatDeviceVersion({
        ...base,
        appVersionCode: 18,
        appVersionName: '2.8.0',
        appVersionInfo: { versionCode: 20, versionName: '2.9.0' },
      })
    ).toBe('2.9.0 (build 20)')
  })

  it('never pairs a stale registration name with a heartbeat code', () => {
    expect(
      formatDeviceVersion({
        ...base,
        appVersionName: '2.8.0',
        appVersionInfo: { versionCode: 20 },
      })
    ).toBe('build 20')
  })

  it('uses the registration version before the first heartbeat', () => {
    expect(
      formatDeviceVersion({ ...base, appVersionCode: 18, appVersionName: '2.8.0' })
    ).toBe('2.8.0 (build 18)')
  })

  it('returns null when nothing was reported', () => {
    expect(formatDeviceVersion(base)).toBeNull()
  })
})

describe('formatDeviceVersionShort', () => {
  const base = { _id: 'd1', brand: 'samsung', model: 'SM-A346E' }

  it('drops the build number when the name is known', () => {
    expect(
      formatDeviceVersionShort({
        ...base,
        appVersionInfo: { versionCode: 20, versionName: '2.9.0' },
      })
    ).toBe('2.9.0')
    expect(
      formatDeviceVersionShort({
        ...base,
        appVersionCode: 18,
        appVersionName: '2.8.0',
      })
    ).toBe('2.8.0')
  })

  it('keeps the heartbeat as the single source', () => {
    expect(
      formatDeviceVersionShort({
        ...base,
        appVersionName: '2.8.0',
        appVersionInfo: { versionCode: 20 },
      })
    ).toBe('build 20')
  })

  it('returns null when nothing is known', () => {
    expect(formatDeviceVersionShort(base)).toBeNull()
  })
})
