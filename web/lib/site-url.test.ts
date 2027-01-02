import { afterEach, describe, expect, it, vi } from 'vitest'
import { siteOrigin } from './site-url'

describe('siteOrigin', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('keeps a valid https origin', () => {
    expect(siteOrigin('https://dash.example.com')).toBe('https://dash.example.com')
  })
  it('strips the path', () => {
    expect(siteOrigin('https://dash.example.com/a/b?x=1')).toBe('https://dash.example.com')
  })
  it('accepts http', () => {
    expect(siteOrigin('http://localhost:3000')).toBe('http://localhost:3000')
  })
  it('falls back for another scheme', () => {
    expect(siteOrigin('ftp://example.com')).toBe('https://app.textbee.dev')
  })
  it('falls back for an invalid value', () => {
    expect(siteOrigin('not a url')).toBe('https://app.textbee.dev')
  })
  it('falls back when unset', () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', undefined)
    expect(siteOrigin()).toBe('https://app.textbee.dev')
  })
  it('reads NEXT_PUBLIC_SITE_URL by default', () => {
    vi.stubEnv('NEXT_PUBLIC_SITE_URL', 'https://self.example/dashboard')
    expect(siteOrigin()).toBe('https://self.example')
  })
})
