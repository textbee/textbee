import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
})

describe('API guide deployment URL', () => {
  it.each([
    'https://sms.example.test/api/v1',
    'https://sms.example.test/api/v1/',
    'https://sms.example.test/api/v1///',
  ])('uses %s for every REST and SDK example', async (configuredUrl) => {
    vi.stubEnv('NEXT_PUBLIC_API_BASE_URL', configuredUrl)
    vi.resetModules()
    const { API_BASE_URL, buildEndpoints } = await import('./snippets')
    expect(API_BASE_URL).toBe('https://sms.example.test/api/v1')
    for (const endpoint of buildEndpoints('device-test-123')) {
      for (const sample of Object.values(endpoint.samples)) {
        expect(sample).toContain(API_BASE_URL)
        expect(sample).not.toContain('api.textbee.dev')
        expect(sample).not.toContain('/api/v1//')
      }
    }
    const send = buildEndpoints('device-test-123')[0]
    expect(send.samples.sdk).toContain("baseUrl: 'https://sms.example.test/api/v1'")
    expect(send.samples['python-sdk']).toContain("base_url='https://sms.example.test/api/v1'")
  })

  it.each([undefined, '', 'https://api.textbee.dev/api/v1/'])(
    'keeps the hosted default and SDK setup when set to %s',
    async (value) => {
      vi.stubEnv('NEXT_PUBLIC_API_BASE_URL', value)
      vi.resetModules()
      const { API_BASE_URL, buildEndpoints } = await import('./snippets')
      expect(API_BASE_URL).toBe('https://api.textbee.dev/api/v1')
      const send = buildEndpoints('device-test-123')[0]
      expect(send.samples.sdk).not.toContain('baseUrl')
      expect(send.samples['python-sdk']).not.toContain('base_url')
    },
  )
})

describe('first SMS example for a new key', () => {
  it('puts the key and the deployment URL in every sample', async () => {
    vi.stubEnv('NEXT_PUBLIC_API_BASE_URL', 'https://sms.example.test/api/v1')
    vi.resetModules()
    const { buildQuickStart } = await import('./snippets')
    const samples = buildQuickStart('txb_test_key')
    for (const sample of Object.values(samples)) {
      expect(sample).toContain('txb_test_key')
      expect(sample).toContain('https://sms.example.test/api/v1')
    }
  })

  it('leaves the SDK URL out on the hosted API', async () => {
    vi.stubEnv('NEXT_PUBLIC_API_BASE_URL', '')
    vi.resetModules()
    const { buildQuickStart } = await import('./snippets')
    const samples = buildQuickStart('txb_test_key')
    expect(samples.curl).toContain('https://api.textbee.dev/api/v1/gateway/send-sms')
    expect(samples.sdk).not.toContain('baseUrl')
    expect(samples['python-sdk']).not.toContain('base_url')
  })
})

describe('API reference link', () => {
  it('uses the origin of the configured API', async () => {
    const { apiReferenceUrl } = await import('./snippets')
    expect(apiReferenceUrl('https://sms.example.test/api/v1')).toBe('https://sms.example.test/')
    expect(apiReferenceUrl('http://localhost:3001/api/v1')).toBe('http://localhost:3001/')
  })

  it('keeps a path prefix', async () => {
    const { apiReferenceUrl } = await import('./snippets')
    expect(apiReferenceUrl('https://example.com/textbee/api/v1')).toBe('https://example.com/textbee/')
    expect(apiReferenceUrl('https://example.com/textbee/api/v1/')).toBe('https://example.com/textbee/')
  })

  it('follows NEXT_PUBLIC_API_BASE_URL by default', async () => {
    vi.stubEnv('NEXT_PUBLIC_API_BASE_URL', 'https://sms.example.test/api/v1')
    const { apiReferenceUrl } = await import('./snippets')
    expect(apiReferenceUrl()).toBe('https://sms.example.test/')
  })

  it('falls back to the hosted API when unset', async () => {
    vi.stubEnv('NEXT_PUBLIC_API_BASE_URL', '')
    const { apiReferenceUrl } = await import('./snippets')
    expect(apiReferenceUrl()).toBe('https://api.textbee.dev/')
  })
})
