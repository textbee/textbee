import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { formatWait, useCountdown } from './use-countdown'

describe('useCountdown', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('counts down to zero and stays there', () => {
    const since = Date.now()
    const { result } = renderHook(() => useCountdown(3, since))
    expect(result.current).toBe(3)
    act(() => vi.advanceTimersByTime(1000))
    expect(result.current).toBe(2)
    act(() => vi.advanceTimersByTime(5000))
    expect(result.current).toBe(0)
  })

  it('counts from when the wait was read, not from the mount', () => {
    const since = Date.now() - 40_000
    const { result } = renderHook(() => useCountdown(60, since))
    expect(result.current).toBe(20)
  })

  it('catches up after a tab slept', () => {
    const since = Date.now()
    const { result } = renderHook(() => useCountdown(60, since))
    vi.setSystemTime(since + 90_000)
    act(() => vi.advanceTimersByTime(1000))
    expect(result.current).toBe(0)
  })

  it('starts again when a new wait arrives', () => {
    const { result, rerender } = renderHook(
      ({ seconds, since }) => useCountdown(seconds, since),
      { initialProps: { seconds: 0, since: Date.now() } }
    )
    expect(result.current).toBe(0)
    act(() => vi.advanceTimersByTime(10_000))
    rerender({ seconds: 180, since: Date.now() })
    expect(result.current).toBe(180)
    act(() => vi.advanceTimersByTime(2000))
    expect(result.current).toBe(178)
  })
})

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
