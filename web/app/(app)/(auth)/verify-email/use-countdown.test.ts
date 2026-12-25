import { describe, expect, it } from 'vitest'
import { formatWait } from './use-countdown'

describe('formatWait', () => {
  it.each([
    [5, '0:05'],
    [60, '1:00'],
    [1800, '30:00'],
    [3600, '1 h'],
    [12000, '3 h 20 min'],
    [86400, '24 h'],
  ])('writes %i seconds as %s', (seconds, text) => {
    expect(formatWait(seconds)).toBe(text)
  })
})
