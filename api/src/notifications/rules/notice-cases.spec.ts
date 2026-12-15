import { readFileSync } from 'fs'
import { join } from 'path'
import { evaluateCondition, evaluateWhen } from './condition-evaluator'
import { coversEveryCase, validateCondition } from './condition-validator'
import { NOTIFICATION_ICONS } from './icons'
import {
  appVersionLabel,
  deletionIn,
  deviceNames,
  offlineDevices,
  outdatedDevices,
  promotionTexts,
} from './notice-values'
import {
  Candidate,
  noticeHistory,
  requiredFacts,
  selectNotifications,
} from './notification-ranker'
import { feedLimits, isOnPage, limitForPage } from './page-limits'
import { holdLimit, isOnPaymentHold, planUsage } from './plan-usage'
import {
  accountGroup,
  checkoutGroup,
  isInAudienceShare,
  rolloutBucket,
} from './rollout'
import {
  cleanText,
  fillLink,
  fillText,
  unknownValueNames,
  usesVolatileValue,
} from './text-values'
import { EvaluationContext, UNKNOWN_FACT } from './types'

// Shared with the mirrored copy; both must agree.
const fixture = JSON.parse(
  readFileSync(join(__dirname, 'notice-cases.json'), 'utf8'),
)
const now = new Date(fixture.now)
const named = (cases: any[]) =>
  cases.map((c, i) => [c.name ?? `case ${i + 1}`, c])

describe('texts', () => {
  it.each(named(fixture.texts))('%s', (_name, c: any) => {
    const filled = fillText(c.template, c.values)
    expect(filled?.text ?? null).toBe(c.expected)
    if (filled) expect(filled.dates).toEqual(c.dates ?? {})
  })

  it.each(named(fixture.links))('link: %s', (_name, c: any) => {
    expect(fillLink(c.template, c.values)).toBe(c.expected)
  })

  it.each(named(fixture.bodies))('body: %s', (_name, c: any) => {
    expect(fillText(c.template, c.values, { formatted: true }).text).toBe(
      c.expected,
    )
  })

  it.each(named(fixture.unknownNames))('unknown names, %s', (_name, c: any) => {
    expect(unknownValueNames(c.template, c.place)).toEqual(c.expected)
  })
})

describe('very long texts', () => {
  const SIZE = 1024 * 1024
  const floods = [
    ['line breaks', '\n'],
    ['Windows line breaks', '\r\n'],
    ['spaces', ' '],
    ['line breaks and spaces', '\n '],
    ['lines of one letter', 'a\n'],
    ['open tokens', '{{'],
    ['open tokens with a name', '{{a'],
    ['stars', '*'],
    ['slashes', '/'],
  ].flatMap(([name, part]) => {
    const flood = part.repeat(SIZE / part.length)
    return [
      [`${name} only`, flood],
      [`${name} before a text`, `${flood}x`],
      [`${name} after a token`, `{{${flood}x`],
      [`${name} after a fallback`, `{{usage.used|${flood}x`],
    ]
  })
  const quick = (work: () => unknown) => {
    // The best of 3, so a busy machine does not fail the test. Linear work on
    // 1 MB takes about 50 ms on CI; a quadratic pattern takes minutes, so 500 ms
    // still catches it.
    const times = [1, 2, 3].map(() => {
      const startedAt = performance.now()
      work()
      return performance.now() - startedAt
    })
    expect(Math.min(...times)).toBeLessThan(500)
  }

  it.each(floods)('a name of %s is quick and short', (_name, flood) => {
    const device = { name: flood, brand: flood, model: flood }
    quick(() => {
      expect(cleanText(flood).length).toBeLessThanOrEqual(100)
      expect(deviceNames([device, device, device]).length).toBeLessThan(1000)
    })
  })

  it.each(floods)('a text of %s is quick', (_name, flood) => {
    const values = { 'devices.outdatedNames': deviceNames([{ name: flood }]) }
    quick(() => fillText(flood, {}))
    quick(() => fillText(flood, {}, { formatted: true }))
    quick(() => unknownValueNames(flood, 'text'))
    quick(() => usesVolatileValue(flood))
    quick(() => fillLink(flood, {}))
    quick(() => isOnPage([flood], flood))
    quick(() =>
      fillText('{{devices.outdatedNames}}', values, { formatted: true }),
    )
  })

  it.each([
    ['  Office \n\t phone ', 'Office phone'],
    ['a'.repeat(101), 'a'.repeat(100)],
    ['\u{1F4F1}'.repeat(101), '\u{1F4F1}'.repeat(100)],
    [`${' '.repeat(998)}office`, 'of'],
    ['half \ud83d emoji', 'half \ufffd emoji'],
    [null, ''],
  ])('cleans %p', (value, expected) => {
    expect(cleanText(value)).toBe(expected)
    expect(() =>
      fillLink('{{user.name}}', { 'user.name': cleanText(value) }),
    ).not.toThrow()
  })
})

describe('values', () => {
  it.each(named(fixture.devices))('%s', (_name, c: any) => {
    expect(deviceNames(outdatedDevices(c.devices, c.latest))).toBe(c.expected)
  })

  it.each(named(fixture.offlineDevices))('offline, %s', (_name, c: any) => {
    expect(offlineDevices(c.devices).map((device: any) => device.name)).toEqual(
      c.expected,
    )
  })

  it.each(named(fixture.appVersions))('app version, %s', (_name, c: any) => {
    expect(appVersionLabel(c.versionName, c.versionCode) ?? null).toBe(
      c.expected,
    )
  })

  it.each(named(fixture.deletions))('deletion, %s', (_name, c: any) => {
    expect(deletionIn(c.requestedAt, now)).toBe(c.expected)
  })

  it.each(named(fixture.promotions))('promotion: %s', (_name, c: any) => {
    expect(promotionTexts(c.plan)).toEqual(c.expected)
  })
})

describe('variant conditions', () => {
  it.each(named(fixture.when))('%s', (_name, c: any) => {
    expect(evaluateWhen(c.when, c.facts)).toBe(c.expected)
  })

  it.each(named(fixture.coverage))('covers every case: %s', (_name, c: any) => {
    for (const when of c.whens) expect(validateCondition(when)).toEqual([])
    expect(coversEveryCase(c.whens.map((when: any) => ({ when })))).toBe(
      c.expected,
    )
  })
})

const candidate = (over: any): Candidate => ({
  kind: 'campaign',
  placement: 'tile',
  tone: 'info',
  priority: 0,
  weight: 1,
  variants: [{ id: 'v1', title: over.key }],
  ...over,
})

describe('selection', () => {
  it.each(named([...fixture.showing, ...fixture.variants, ...fixture.perPage]))(
    '%s',
    (_name, c: any) => {
      const settings = {
        maxTilesAtOnce: 7,
        maxModalsPerLoad: 1,
        systemBypassesCap: true,
        ...c.settings,
      }
      const result = selectNotifications({
        candidates: c.candidates.map(candidate),
        states: c.states ?? [],
        settings,
        baseContext: c.facts ?? {},
        values: c.values,
        showing: c.showing,
        checkoutIntervals: c.checkoutIntervals,
        now,
        seed: 'account:load',
        accountId: 'account',
      })
      const { shown, hidden } = c.wholeFeed
        ? { shown: result.served, hidden: [] }
        : limitForPage(result.served, settings, c.page)

      expect(shown.map((each) => each.key)).toEqual(
        c.expected.map((each: any) => each.key),
      )
      c.expected.forEach((expected: any, index: number) => {
        const served: any = shown[index]
        for (const [field, value] of Object.entries(expected)) {
          expect(served[field] ?? null).toEqual(value)
        }
      })
      const filtered = [...result.filtered, ...hidden]
      for (const [key, reason] of Object.entries(c.reasons ?? {})) {
        expect(filtered.find((f) => f.key === key)?.reason).toBe(reason)
      }
    },
  )

  const draw = (seed: string, chance: number) =>
    selectNotifications({
      candidates: [candidate({ id: '1', key: 'a', frequency: { chance } })],
      states: [],
      settings: {},
      accountId: 'account',
      baseContext: {},
      now,
      seed,
    }).served.length

  it('draws once per page load, at about the chance of the record', () => {
    expect(draw('account:load-1', 0.5)).toBe(draw('account:load-1', 0.5))
    let shown = 0
    for (let i = 0; i < 1000; i += 1) shown += draw(`account:${i}`, 0.2)
    expect(shown).toBeGreaterThan(150)
    expect(shown).toBeLessThan(250)
  })
})

it('serves at most 50 records, system ones too', () => {
  const result = selectNotifications({
    candidates: Array.from({ length: 53 }, (_, i) =>
      candidate({ id: String(i), key: `k${i}`, kind: 'system' }),
    ),
    states: [],
    settings: { systemBypassesCap: true },
    accountId: 'account',
    baseContext: {},
    now,
    seed: 's',
  })
  expect(result.served).toHaveLength(50)
  expect(result.filtered.map((f) => f.reason)).toEqual(Array(3).fill('capped'))
})

describe('rotation', () => {
  const variants = ['a', 'b', 'c', 'd', 'e'].map((id) => ({ id, title: id }))
  const pick = (rotate: any, load: string, day: number, accountId = 'x') =>
    selectNotifications({
      candidates: [candidate({ id: '1', key: 'a', rotate, variants })],
      states: [],
      settings: {},
      baseContext: {},
      now: new Date(Date.UTC(2030, 3, day, 12)),
      seed: `${accountId}:${load}`,
      accountId,
    }).served[0].variantId
  const different = (get: (i: number) => string) =>
    new Set(Array.from({ length: 28 }, (_, i) => get(i + 1))).size

  it.each([undefined, 'load'])('changes per page load with %p', (rotate) => {
    expect(different((i) => pick(rotate, `${i}`, 1))).toBeGreaterThan(1)
    expect(different((i) => pick(rotate, 'same', i))).toBe(1)
  })

  it('changes per day', () => {
    expect(different((i) => pick('day', `${i}`, 1))).toBe(1)
    expect(different((i) => pick('day', 'same', i))).toBeGreaterThan(1)
  })

  it('never changes for an account', () => {
    expect(different((i) => pick('account', `${i}`, i))).toBe(1)
    expect(
      different((i) => pick('account', '1', 1, `account-${i}`)),
    ).toBeGreaterThan(1)
  })
})

describe('share of the matching accounts', () => {
  const ids = Array.from({ length: 1000 }, (_, i) => `account-${i}`)
  const share = (key: string, percent: number) =>
    ids.filter((id) => isInAudienceShare(key, id, percent))

  it('is none at 0, all at 100 and about the percent between', () => {
    expect(share('a', 0)).toEqual([])
    expect(share('a', 100)).toEqual(ids)
    expect(share('a', 20).length).toBeGreaterThan(150)
    expect(share('a', 20).length).toBeLessThan(250)
  })

  it('only adds accounts, and differs between notifications', () => {
    expect(share('a', 50)).toEqual(expect.arrayContaining(share('a', 20)))
    expect(share('b', 20)).not.toEqual(share('a', 20))
  })

  it('leaves the other accounts out', () => {
    const inside = share('a', 20)[0]
    const outside = ids.find((id) => !isInAudienceShare('a', id, 20))
    const run = (accountId: string) =>
      selectNotifications({
        candidates: [candidate({ id: '1', key: 'a', audiencePercent: 20 })],
        states: [],
        settings: {},
        baseContext: {},
        now,
        seed: 's',
        accountId,
      })
    expect(run(inside).served).toHaveLength(1)
    expect(run(outside).filtered[0].reason).toBe('audience_failed')
  })
})

describe('pages and limits', () => {
  it.each(named(fixture.pages))('%s', (_name, c: any) => {
    expect(isOnPage(c.pages, c.path)).toBe(c.expected)
  })

  it.each([
    [{}, 1, 1],
    [{ maxTilesAtOnce: 0, maxModalsPerLoad: 0 }, 1, 0],
    [{ maxTilesAtOnce: 7, maxModalsPerLoad: 3 }, 7, 1],
    [{ maxTilesAtOnce: 50, maxModalsPerLoad: null }, 20, 1],
  ])('%p gives %p and %p', (settings, maxTilesAtOnce, maxModalsPerLoad) => {
    expect(feedLimits(settings)).toEqual({ maxTilesAtOnce, maxModalsPerLoad })
  })
})

describe('a fact that could not be read', () => {
  const context: EvaluationContext = { 'promo.proActive': UNKNOWN_FACT }

  it.each([
    ['eq', true],
    ['eq', false],
    ['exists', true],
    ['exists', false],
  ] as const)('matches no audience with %s %p', (op, value) => {
    const node = { attr: 'promo.proActive', op, value }
    expect(evaluateCondition(node, context).result).toBe('unknown')
    expect(evaluateCondition({ not: node }, context).result).toBe('unknown')
  })

  it('counts as false in a variant condition', () => {
    const when = (value: boolean) =>
      evaluateWhen({ attr: 'promo.proActive', op: 'eq', value }, context)
    expect(when(true)).toBe(false)
    expect(when(false)).toBe(true)
  })

  it('hides a record that asks for the history when that is not known', () => {
    const result = selectNotifications({
      candidates: [
        candidate({ id: '1', key: 'plain' }),
        candidate({
          id: '2',
          key: 'seen-often',
          frequency: { maxImpressionsPerUser: 3 },
        }),
        candidate({
          id: '3',
          key: 'asks',
          audience: { attr: 'state.wasClicked', op: 'eq', value: false },
        }),
      ],
      states: null,
      settings: {},
      baseContext: {},
      now,
      seed: 's',
      accountId: 'account',
    })
    expect(result.served.map((each) => each.key)).toEqual(['plain'])
    expect(
      Object.fromEntries(result.filtered.map((f) => [f.key, f.reason])),
    ).toEqual({ 'seen-often': 'state_unknown', asks: 'audience_failed' })
  })
})

describe('left out only because a lookup failed', () => {
  it.each(named(fixture.uncertain))('%s', (_name, c: any) => {
    const result = selectNotifications({
      candidates: c.candidates.map(candidate),
      states: c.states === undefined ? [] : c.states,
      maybeClosed: c.maybeClosed,
      settings: {},
      baseContext: {
        ...c.facts,
        ...Object.fromEntries(
          (c.failed ?? []).map((key: string) => [key, UNKNOWN_FACT]),
        ),
      },
      failedValues: c.failedValues,
      showing: c.showing,
      now,
      seed: 'account:load',
      accountId: 'account',
    })

    expect(result.served.map((each) => each.id).sort()).toEqual(c.expected)
    expect(result.uncertain).toEqual(c.uncertain)
    for (const [key, reason] of Object.entries(c.reasons ?? {})) {
      expect(result.filtered.find((f) => f.key === key)?.reason).toBe(reason)
    }
  })
})

it('names each icon once, in order, as lucide does', () => {
  expect([...NOTIFICATION_ICONS]).toEqual(
    [...new Set(NOTIFICATION_ICONS)].sort(),
  )
  for (const name of NOTIFICATION_ICONS) {
    expect(name).toMatch(/^[a-z]+(-[a-z]+)*$/)
  }
})

describe('what a set of records needs', () => {
  it('collects from audiences, conditions, texts and links', () => {
    const needs = requiredFacts([
      candidate({
        key: 'a',
        audience: { attr: 'usage.limitReached', op: 'eq', value: true },
        embedUrl: 'https://docs.google.com/forms/?n={{user.name}}',
        variants: [
          {
            id: 'v1',
            title: '{{usage.percent}}',
            body: '{{promo.line}}',
            when: { attr: 'subscription.paymentHold', op: 'eq', value: true },
            actions: [
              { label: '{{promo.button}}', type: 'checkout', plan: 'pro' },
              { label: 'b', href: '/?id={{user.id}}' },
            ],
          },
        ],
      }),
    ])

    expect([...needs.attributes].sort()).toEqual([
      'promo.proActive',
      'subscription.paymentHold',
      'usage.limitReached',
    ])
    expect([...needs.values].sort()).toEqual([
      'promo.button',
      'promo.line',
      'usage.percent',
      'user.id',
      'user.name',
    ])
  })

  it('lists the notices an account closed or clicked', () => {
    expect(
      noticeHistory([
        { key: 'closed', dismissedAt: now },
        { key: 'done', doneAt: now },
        { key: 'clicked', clickedAt: now },
        { key: 'seen' },
      ]),
    ).toEqual({
      'notices.dismissed': ['closed', 'done'],
      'notices.clicked': ['clicked'],
    })
  })
})

describe('rollout groups', () => {
  it.each(named(fixture.percentGroups))('%s', (_name, c: any) => {
    const settings = {
      engineEnabled: c.engineEnabled ?? false,
      engineEnabledForUserIds: c.ownAccounts ?? [],
      rollout: c.percent === null ? undefined : { percent: c.percent },
    }
    expect(rolloutBucket(c.accountId)).toBe(c.bucket)
    expect(accountGroup(settings, c.accountId)).toBe(c.group)
    expect(checkoutGroup(settings, c.accountId) ?? null).toBe(c.checkout)
  })
})

describe('plan usage', () => {
  it.each([null, undefined])('a limit of %p is never reached', (limit) => {
    expect(planUsage(limit, 5).limitReached).toBe(false)
  })

  it.each(named(fixture.paymentHold))('payment hold: %s', (_name, c: any) => {
    expect(isOnPaymentHold({ ...c, now })).toBe(c.expected)
  })

  it.each(named(fixture.holdLimits))('limit on hold, %s', (_name, c: any) => {
    expect(holdLimit(c.own, c.free)).toBe(c.expected)
  })

  it.each(named(fixture.planPercent))('percent, %s', (_name, c: any) => {
    expect(planUsage(c.limit, c.used)).toEqual({
      planPercent: c.planPercent,
      limitReached: c.limitReached,
      shownPercent: c.shownPercent,
    })
  })
})
