import { useRef } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, render } from '@testing-library/react'
import { useSeen } from './use-seen'

let report: (isIntersecting: boolean, intersectionRatio: number) => void

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: (entries: unknown[]) => void) {
        report = (isIntersecting, intersectionRatio) =>
          act(() => callback([{ isIntersecting, intersectionRatio }]))
      }
      observe() {}
      disconnect() {}
    },
  )
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const show = () => {
  const onSeen = vi.fn()
  const Notice = () => {
    const element = useRef<HTMLDivElement>(null)
    useSeen(element, true, onSeen)
    return <div ref={element} />
  }
  render(<Notice />)
  return onSeen
}

it.each([0, 0.49])('counts no view with only %s of it on screen', (part) => {
  const onSeen = show()
  report(true, part)
  vi.advanceTimersByTime(5000)
  expect(onSeen).not.toHaveBeenCalled()
})

it('counts one view after a second with half of it on screen', () => {
  const onSeen = show()
  report(true, 0.5)
  vi.advanceTimersByTime(999)
  expect(onSeen).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)
  report(true, 1)
  vi.advanceTimersByTime(5000)
  expect(onSeen).toHaveBeenCalledTimes(1)
})

it('starts again when less than half stays on screen', () => {
  const onSeen = show()
  report(true, 1)
  vi.advanceTimersByTime(900)
  report(true, 0.3)
  vi.advanceTimersByTime(900)
  report(true, 1)
  vi.advanceTimersByTime(900)
  expect(onSeen).not.toHaveBeenCalled()
  vi.advanceTimersByTime(100)
  expect(onSeen).toHaveBeenCalledTimes(1)
})
