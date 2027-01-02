import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { NotificationFeed, ServedNotification } from '@/lib/api'
import { formatDateTime } from '@/lib/format'
import { DEFAULT_CHECKOUT_INTERVAL } from '@/lib/plans'
import { noticeActions } from './actions'
import {
  feedCopyKey,
  forgetFeedCopies,
  readFeedCopy,
  saveFeedCopy,
  signedOutSince,
} from './feed-copy'
import { formUrl, httpsImage, noticeLink } from './links'
import { isOnPage, limitTiles, noticesForPage, showableNotices } from './select'
import { parseNoticeText, withDates } from './text'

const notice = (extra: Partial<ServedNotification> = {}): ServedNotification => ({
  id: 'n1',
  key: 'a-notice',
  kind: 'system',
  placement: 'tile',
  tone: 'info',
  renderer: 'standard',
  rank: 1,
  variantId: 'v1',
  title: 'Title',
  actions: [],
  dismissible: true,
  ...extra,
})

describe('noticeLink', () => {
  it.each([
    ['https://example.com/a', true],
    ['http://example.com', true],
    ['mailto:support@textbee.dev', true],
    ['/dashboard/account', false],
  ])('allows %s', (href, external) => {
    expect(noticeLink(href)).toEqual({ href, external })
  })

  it.each([
    'javascript:alert(1)',
    ' java\nscript:alert(1)',
    'data:text/html,x',
    '//evil.example',
    '/\\evil.example',
    '/\t/evil.example',
    '/%2F/evil.example',
    '/%2fevil.example',
    '/%5Cevil.example',
    '/%252Fevil.example',
    '/%25255cevil.example',
    '/.//evil.example',
    '/a/..//evil.example',
    '/%2e//evil.example',
    'dashboard',
    'ftp://example.com',
    '',
    undefined,
    null,
    7,
  ])('refuses %j', (href) => {
    expect(noticeLink(href)).toBeNull()
  })
})

describe('formUrl and httpsImage', () => {
  it('allows only a Google Form', () => {
    const form = 'https://docs.google.com/forms/d/e/x/viewform?a=b'
    expect(formUrl(form)).toBe(form)
    for (const other of [
      'https://docs.google.com/document/d/x',
      'https://docs.google.com/forms/../document/d/x',
      'https://docs.google.com.evil.example/forms/x',
      'https://docs.google.com@evil.example/forms/x',
      'http://docs.google.com/forms/x',
      'javascript:alert(1)',
      undefined,
    ]) {
      expect(formUrl(other)).toBeNull()
    }
  })

  it('allows only an https image', () => {
    expect(httpsImage('https://x.example/a.png')).toBe('https://x.example/a.png')
    expect(httpsImage('http://x.example/a.png')).toBeNull()
    expect(httpsImage('data:image/png;base64,x')).toBeNull()
  })
})

describe('parseNoticeText', () => {
  const text = (value: string) => ({ type: 'text', text: value })

  it('reads bold, links, line breaks and lists', () => {
    expect(
      parseNoticeText('Hi **there** [docs](https://x.example/a)\n- one\n- **two**\nEnd'),
    ).toEqual([
      {
        type: 'line',
        nodes: [
          text('Hi '),
          { type: 'bold', children: [text('there')] },
          text(' '),
          {
            type: 'link',
            link: { href: 'https://x.example/a', external: true },
            children: [text('docs')],
          },
        ],
      },
      {
        type: 'list',
        items: [[text('one')], [{ type: 'bold', children: [text('two')] }]],
      },
      { type: 'line', nodes: [text('End')] },
    ])
  })

  it('never reads HTML', () => {
    expect(parseNoticeText('<b>x</b><script>')).toEqual([
      { type: 'line', nodes: [text('<b>x</b><script>')] },
    ])
  })

  it('reads an escaped value as text', () => {
    expect(
      parseNoticeText(
        '\\- \\*\\*x\\*\\* \\[a\\]\\(https://evil.example\\) \\\\',
      ),
    ).toEqual([
      { type: 'line', nodes: [text('- **x** [a](https://evil.example) \\')] },
    ])
  })

  it('keeps the words of a link it does not allow', () => {
    expect(parseNoticeText('[press](javascript:alert(1)) me')).toEqual([
      { type: 'line', nodes: [text('press'), text(') me')] },
    ])
  })

  it('keeps a marker that has no end', () => {
    expect(parseNoticeText('2 ** 3 and [x')).toEqual([
      { type: 'line', nodes: [text('2 ** 3 and [x')] },
    ])
  })

  it('drops an empty last line', () => {
    expect(parseNoticeText('240 of 300\n****')).toHaveLength(1)
  })
})

describe('withDates', () => {
  const iso = '2030-04-17T09:30:00.000Z'

  it('prints a date as the rest of the dashboard does', () => {
    expect(withDates('Until {{usage.resetAt}}.', { 'usage.resetAt': iso })).toBe(
      `Until ${formatDateTime(iso)}.`,
    )
  })

  it('leaves braces that are not a date as they are', () => {
    expect(withDates('{{usage.used}}', undefined)).toBe('{{usage.used}}')
  })

  it('leaves a notice with a wrong date out', () => {
    const values = { 'usage.resetAt': 'soon' }
    expect(withDates('Until {{usage.resetAt}}.', values)).toBeNull()
    expect(
      showableNotices([
        notice({ title: 'Until {{usage.resetAt}}', values }),
        notice({ id: 'n2' }),
      ]).map((n) => n.id),
    ).toEqual(['n2'])
  })
})

describe('noticeActions', () => {
  const shown = (actions: unknown[], extra: Partial<ServedNotification> = {}) =>
    noticeActions(
      notice({ actions: actions as ServedNotification['actions'], ...extra }),
      'ada@example.com',
    )

  it('tags a checkout with the notice, and follows a promotion', () => {
    const [plain, promotion, scale, yearly] = shown([
      { label: 'a', type: 'checkout', plan: 'pro' },
      { label: 'b', type: 'checkout', plan: 'pro', interval: 'monthly' },
      { label: 'c', type: 'checkout', plan: 'scale' },
      { label: 'd', type: 'checkout', plan: 'pro', interval: 'yearly' },
    ])
    expect(yearly.href).toBe(
      '/checkout/pro?billingInterval=yearly&from=notice&ref=n1',
    )
    expect(plain.href).toBe(
      `/checkout/pro?billingInterval=${DEFAULT_CHECKOUT_INTERVAL}&from=notice&ref=n1`,
    )
    expect(promotion.href).toBe(
      '/checkout/pro?billingInterval=monthly&from=notice&ref=n1',
    )
    expect(scale.href).toBe(
      `/checkout/scale?billingInterval=${DEFAULT_CHECKOUT_INTERVAL}&from=notice&ref=n1`,
    )
  })

  it('fills in the email for the payment portal, in a new tab', () => {
    expect(shown([{ label: 'a', type: 'payment_portal' }])[0]).toMatchObject({
      href: 'https://polar.sh/textbee/portal/request?email=ada%40example.com',
      newTab: true,
    })
  })

  it('opens an external link in the tab the record asks for', () => {
    const href = 'https://x.example'
    expect(
      shown([
        { label: 'a', href },
        { label: 'b', href, target: 'blank' },
        { label: 'c', href, target: 'self' },
        { label: 'd', href: '/dashboard', target: 'blank' },
        { label: 'e', href: '/dashboard' },
      ]).map((action) => action.newTab),
    ).toEqual([true, true, false, true, false])
  })

  it('leaves out what it does not know, and keeps the position of the others', () => {
    expect(
      shown([
        null,
        { label: 'no link' },
        { label: 'wrong link', href: 'javascript:alert(1)' },
        { label: 'new type', type: 'confetti', href: '/dashboard' },
        { label: 'no plan', type: 'checkout' },
        { label: 'other plan', type: 'checkout', plan: 'toString' },
        { href: '/dashboard' },
        { label: 'ok', type: 'verify_email' },
      ]).map(({ index, label, href }) => ({ index, label, href })),
    ).toEqual([{ index: 7, label: 'ok', href: '/verify-email' }])
  })

  it('survives a record without actions', () => {
    expect(noticeActions({ ...notice(), actions: undefined as never })).toEqual([])
  })

  it('offers no closing button on a notice that cannot be closed', () => {
    const closing = [
      { label: 'Later', type: 'snooze', hours: 1 },
      { label: 'Done', type: 'done' },
    ]
    expect(shown(closing, { dismissible: false })).toEqual([])
    expect(shown(closing)).toMatchObject([{ closes: true }, { closes: true }])
  })

  it('closes on a click by default in a pop-up and not in a bar', () => {
    const actions = [
      { label: 'a', href: '/dashboard' },
      { label: 'b', href: '/dashboard', closeOnClick: true },
      { label: 'c', href: '/dashboard', closeOnClick: false },
    ]
    const closes = (placement: 'tile' | 'modal') =>
      shown(actions, { placement }).map((action) => action.closes)
    expect(closes('tile')).toEqual([false, true, false])
    expect(closes('modal')).toEqual([true, true, false])
  })
})

describe('what one page shows', () => {
  it.each([
    [undefined, '/dashboard', true],
    [[], null, true],
    [['/dashboard'], '/dashboard/', true],
    [['/dashboard'], '/dashboard/account', false],
    [['/dashboard/messaging/*'], '/dashboard/messaging', true],
    [['/x', '/dashboard/messaging/*'], '/dashboard/messaging/history/1', true],
    [['/dashboard/messaging/*'], '/dashboard/messaging-old', false],
    [['/dashboard'], null, false],
  ])('%j on %s: %s', (pages, path, expected) => {
    expect(isOnPage(pages, path)).toBe(expected)
  })

  it('shows the first of a group that fits the page', () => {
    const list = [
      notice({ id: 'webhooks', group: 'g', pages: ['/dashboard/webhooks'] }),
      notice({ id: 'all', group: 'g' }),
    ]
    const ids = (path: string) => noticesForPage(list, path).map((n) => n.id)
    expect(ids('/dashboard')).toEqual(['all'])
    expect(ids('/dashboard/webhooks')).toEqual(['webhooks'])
  })

  const ids = (limit: number, onScreen: string[], list: ServedNotification[]) =>
    limitTiles(list, limit, onScreen).map((n) => n.id)

  it('applies the limit in order, and a system bar still takes a place', () => {
    const list = [
      notice({ id: 'a' }),
      notice({ id: 'b', skipsLimit: true }),
      notice({ id: 'c' }),
    ]
    expect(ids(1, [], list)).toEqual(['a', 'b'])
    expect(ids(2, [], list)).toEqual(['a', 'b'])
    expect(ids(3, [], list)).toEqual(['a', 'b', 'c'])
  })

  it('never pushes a bar away that is on screen', () => {
    const list = [notice({ id: 'new' }), notice({ id: 'old' })]
    expect(ids(1, ['old'], list)).toEqual(['old'])
    expect(ids(1, [], list)).toEqual(['new'])
  })
})

describe('the stored answer', () => {
  const feed: NotificationFeed = {
    engineEnabled: true,
    settings: null,
    notifications: [
      notice({ id: 'bar' }),
      notice({ id: 'count', volatile: true }),
      notice({ id: 'pop-up', placement: 'modal' }),
    ],
  }
  const DAY = 24 * 60 * 60 * 1000

  beforeEach(() => window.localStorage.clear())

  it('keeps the bars that do not get old, per account', () => {
    saveFeedCopy('u1', feed, 1000)
    expect(readFeedCopy('u1', 2000)).toMatchObject({
      copiedAt: 1000,
      notifications: [{ id: 'bar' }],
    })
    expect(readFeedCopy('u2', 2000)).toBeNull()
    expect(readFeedCopy(undefined, 2000)).toBeNull()
  })

  it('is too old after a day, also when it was stored again', () => {
    saveFeedCopy('u1', feed, 1000)
    saveFeedCopy('u1', readFeedCopy('u1', 2000)!, 5000)
    expect(readFeedCopy('u1', 1000 + DAY)).not.toBeNull()
    expect(readFeedCopy('u1', 1001 + DAY)).toBeNull()
  })

  it('goes away when the system is off', () => {
    saveFeedCopy('u1', feed)
    saveFeedCopy('u1', { ...feed, engineEnabled: false })
    expect(window.localStorage.getItem(feedCopyKey('u1'))).toBeNull()
  })

  it('removes every account on a sign-out, and nothing else', () => {
    saveFeedCopy('u1', feed)
    saveFeedCopy('u2', feed)
    window.localStorage.setItem('other', '1')
    forgetFeedCopies(1000)
    expect(readFeedCopy('u1')).toBeNull()
    expect(readFeedCopy('u2')).toBeNull()
    expect(window.localStorage.getItem('other')).toBe('1')
    expect([999, 1000, 1001].map(signedOutSince)).toEqual([true, true, false])
  })

  it('ignores a broken copy', () => {
    for (const broken of ['{', 'null', '[]', '{"engineEnabled":true}']) {
      window.localStorage.setItem(feedCopyKey('u1'), broken)
      expect(readFeedCopy('u1')).toBeNull()
    }
  })

  it('never throws when storage is blocked', () => {
    const blocked = () => {
      throw new Error('blocked')
    }
    const spies = (['getItem', 'setItem', 'removeItem'] as const).map((name) =>
      vi.spyOn(Storage.prototype, name).mockImplementation(blocked),
    )
    expect(() => saveFeedCopy('u1', feed)).not.toThrow()
    expect(readFeedCopy('u1')).toBeNull()
    expect(() => forgetFeedCopies()).not.toThrow()
    expect(signedOutSince(0)).toBe(false)
    spies.forEach((spy) => spy.mockRestore())
  })
})
