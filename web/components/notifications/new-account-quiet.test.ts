import { describe, expect, it } from 'vitest'
import { isNewAccountQuiet } from './new-account-quiet'

const now = new Date('2026-12-10T12:00:00.000Z').getTime()
const hoursAgo = (hours: number) => new Date(now - hours * 60 * 60 * 1000).toISOString()

describe('isNewAccountQuiet', () => {
  it('stays quiet for an account under 3 days old that has not finished setup', () => {
    expect(isNewAccountQuiet({ createdAt: hoursAgo(1) }, now)).toBe(true)
    expect(isNewAccountQuiet({ createdAt: hoursAgo(71) }, now)).toBe(true)
  })

  it('ends once setup is finished', () => {
    expect(
      isNewAccountQuiet(
        { createdAt: hoursAgo(1), onboarding: { completedAt: hoursAgo(0.5) } },
        now
      )
    ).toBe(false)
  })

  it('ends after 3 days without setup', () => {
    expect(isNewAccountQuiet({ createdAt: hoursAgo(72) }, now)).toBe(false)
  })

  it('stays quiet while the account is not loaded', () => {
    expect(isNewAccountQuiet(undefined, now)).toBe(true)
  })

  it('is not quiet for an account without a usable creation date', () => {
    expect(isNewAccountQuiet({}, now)).toBe(false)
    expect(isNewAccountQuiet({ createdAt: 'not a date' }, now)).toBe(false)
  })
})
