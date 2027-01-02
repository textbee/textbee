import { deliveryHost, isN8nTestUrl, isOwnApiUrl } from './webhook-address'

describe('deliveryHost', () => {
  it.each([
    ['https://user:pass@example.com/in/abc?token=t#x', 'example.com'],
    ['http://example.com:8443/in', 'example.com:8443'],
    ['not-a-url', '[unparseable url]'],
    ['', ''],
  ])('%s gives %s', (url, host) => {
    expect(deliveryHost(url)).toBe(host)
  })
})

describe('isN8nTestUrl', () => {
  it.each([
    ['https://n8n.example.com/webhook-test/abc', true],
    ['https://example.com/n8n/webhook-test/abc/def', true],
    ['https://n8n.example.com/webhook/abc', false],
    ['https://example.com/in?next=/webhook-test/abc', false],
    ['https://example.com/my-webhook-test/abc', false],
    ['not-a-url', false],
  ])('%s is %s', (url, expected) => {
    expect(isN8nTestUrl(url)).toBe(expected)
  })
})

describe('isOwnApiUrl', () => {
  const before = process.env.API_PUBLIC_URL
  afterEach(() => {
    if (before === undefined) delete process.env.API_PUBLIC_URL
    else process.env.API_PUBLIC_URL = before
  })

  it.each([
    ['https://api.textbee.dev/api/v1/gateway/send-sms', true],
    ['https://API.textbee.dev', true],
    ['https://crm.textbee.dev/hooks/textbee', false],
    ['https://api.textbee.dev.example.com/api', false],
    ['https://example.com/?url=https://api.textbee.dev', false],
    ['not-a-url', false],
  ])('%s is %s on the default address', (url, expected) => {
    delete process.env.API_PUBLIC_URL
    expect(isOwnApiUrl(url)).toBe(expected)
  })

  it.each([
    ['https://sms.example.com/api/v1/webhooks', true],
    ['https://sms.example.com/api/v1', true],
    ['https://sms.example.com/api/hooks/textbee', false],
    ['https://sms.example.com/webhook/abc', false],
    ['https://sms.example.com/apiary', false],
    ['https://sms.example.com:5678/api/v1', false],
  ])('%s is %s on a self-hosted address', (url, expected) => {
    process.env.API_PUBLIC_URL = 'https://sms.example.com/'
    expect(isOwnApiUrl(url)).toBe(expected)
  })
})
