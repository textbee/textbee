import { describe, expect, it } from 'vitest'
import { apiKeyPreview } from './api-key-preview'

describe('apiKeyPreview', () => {
  it('shows at most the last 4 characters of the tail', () => {
    expect(
      apiKeyPreview({ apiKey: `txb_9kQ2abcd1234a${'*'.repeat(18)}`, keyTail: ' abcdZr4m ' })
    ).toBe('txb_9kQ2••••Zr4m')
  })

  it('shows the first 8 characters, dots and the tail', () => {
    expect(
      apiKeyPreview({ apiKey: `txb_9kQ2abcd1234a${'*'.repeat(18)}`, keyTail: 'Zr4m' })
    ).toBe('txb_9kQ2••••Zr4m')
  })

  it('shows no last part for an older key without a tail', () => {
    expect(apiKeyPreview({ apiKey: `f48f8e65-1a2b-3c4${'*'.repeat(18)}` })).toBe(
      'f48f8e65••••'
    )
    expect(apiKeyPreview({ apiKey: 'f48f8e65-1a2b****', keyTail: null })).toBe('f48f8e65••••')
    expect(apiKeyPreview({ apiKey: 'f48f8e65-1a2b****', keyTail: '' })).toBe('f48f8e65••••')
  })

  it('stops at the first mask character when the stored start is short', () => {
    expect(apiKeyPreview({ apiKey: 'tb_abc******', keyTail: 'x2Lq' })).toBe('tb_abc••••x2Lq')
  })

  it('keeps a key with no mask to its first 8 characters', () => {
    expect(apiKeyPreview({ apiKey: 'abcdefghijklmnop', keyTail: 'mnop' })).toBe(
      'abcdefgh••••mnop'
    )
  })

  it('shows only dots when no key is stored', () => {
    expect(apiKeyPreview({ apiKey: undefined })).toBe('••••')
    expect(apiKeyPreview({ apiKey: '', keyTail: 'Zr4m' })).toBe('••••Zr4m')
  })
})
