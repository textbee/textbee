import { describe, expect, it } from 'vitest'
import type { NotificationFeed } from '@/lib/api'
import { serveNotice } from '@/test/serve-notice'
import { withUncertain } from './uncertain'

const notice = (id: string, title = id) => ({
  ...serveNotice('join-discord'),
  id,
  title,
})
const feed = (
  ids: string[],
  extra: Partial<NotificationFeed> = {},
): NotificationFeed => ({
  engineEnabled: true,
  settings: null,
  notifications: ids.map((id) => notice(id)),
  ...extra,
})
const ids = (answer: NotificationFeed) => answer.notifications.map((n) => n.id)

describe('withUncertain', () => {
  it.each([
    ['in the middle', ['a', 'b', 'c'], ['a', 'c'], ['b'], ['a', 'b', 'c']],
    ['at the start', ['a', 'b'], ['b'], ['a'], ['a', 'b']],
    ['at the end', ['a', 'b'], ['a'], ['b'], ['a', 'b']],
    ['several', ['a', 'b', 'c', 'd'], ['d'], ['a', 'b', 'c'], ['a', 'b', 'c', 'd']],
    ['all of them', ['a', 'b'], [], ['b', 'a'], ['a', 'b']],
    ['next to a new one', ['a', 'b'], ['a', 'new'], ['b'], ['a', 'b', 'new']],
  ])('keeps the place: %s', (_name, before, now, uncertain, expected) => {
    expect(ids(withUncertain(feed(now, { uncertain }), feed(before)))).toEqual(
      expected,
    )
  })

  it('keeps the present text, and takes the new text of one that came back', () => {
    const before = feed([], { notifications: [notice('a', 'old'), notice('b', 'old')] })
    const now = feed([], {
      notifications: [notice('b', 'new')],
      uncertain: ['a', 'b'],
    })
    expect(withUncertain(now, before).notifications.map((n) => n.title)).toEqual([
      'old',
      'new',
    ])
  })

  it('never adds one that was not there, and drops one that is not named', () => {
    const answer = withUncertain(feed(['a'], { uncertain: ['x'] }), feed(['a', 'b']))
    expect(ids(answer)).toEqual(['a'])
    expect(answer.unsure).toBeUndefined()
  })

  it('keeps nothing when the system is off', () => {
    const off = feed([], { engineEnabled: false, uncertain: ['a'] })
    expect(withUncertain(off, feed(['a']))).toBe(off)
  })

  it('marks two first answers as unsure, and not the third one', () => {
    const answer = feed(['a'], { uncertain: ['b'] })
    const first = withUncertain(answer, undefined)
    const second = withUncertain(answer, first)
    expect([first, second, withUncertain(answer, second)].map((f) => f.unsure)).toEqual(
      [1, 2, undefined],
    )
    expect(withUncertain(feed(['a', 'b']), first).unsure).toBeUndefined()
  })
})
