import { describe, expect, it } from 'vitest'
import {
  OWN_API_URL_MESSAGE,
  deliveryUrlSchema,
  isN8nTestUrl,
  isOwnApiUrl,
  toN8nProductionUrl,
} from './webhook-url'

describe('isN8nTestUrl', () => {
  it.each([
    ['https://n8n.example.com/webhook-test/abc', true],
    ['https://example.com/n8n/webhook-test/abc', true],
    ['https://n8n.example.com/webhook/abc', false],
    ['https://example.com/in?next=/webhook-test/abc', false],
    ['https://n8n.example.com/webhook-te', false],
    ['', false],
  ])('%s is %s', (url, expected) => {
    expect(isN8nTestUrl(url)).toBe(expected)
  })
})

describe('toN8nProductionUrl', () => {
  it('changes only the path segment', () => {
    expect(
      toN8nProductionUrl(
        'https://n8n.example.com:5678/webhook-test/abc?to=/webhook-test/x'
      )
    ).toBe('https://n8n.example.com:5678/webhook/abc?to=/webhook-test/x')
  })
})

describe('isOwnApiUrl', () => {
  it.each([
    ['https://api.textbee.dev/api/v1/gateway/send-sms', true],
    ['https://api.textbee.dev', true],
    ['https://crm.textbee.dev/hooks', false],
    ['https://sms.example.com/api/v1/webhooks', true],
    ['https://sms.example.com/api/hooks/textbee', false],
    ['https://sms.example.com/webhook/abc', false],
    ['https://example.com/?url=https://api.textbee.dev', false],
    ['api.textbee.dev', false],
  ])('%s is %s', (url, expected) => {
    expect(isOwnApiUrl(url, 'https://sms.example.com/api/v1')).toBe(expected)
  })
})

describe('deliveryUrlSchema', () => {
  const own = 'https://api.textbee.dev/api/v1/webhooks'

  it('refuses a new own address', () => {
    const result = deliveryUrlSchema('https://example.com/hook').safeParse(own)
    expect(result.error?.issues[0].message).toBe(OWN_API_URL_MESSAGE)
  })

  it('keeps an own address that is already saved', () => {
    expect(deliveryUrlSchema(own).safeParse(own).success).toBe(true)
  })

  it('allows an n8n test address', () => {
    expect(
      deliveryUrlSchema().safeParse('https://n8n.example.com/webhook-test/a')
        .success
    ).toBe(true)
  })
})
