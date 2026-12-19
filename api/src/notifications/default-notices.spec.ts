import { model, models } from 'mongoose'
import { DEFAULT_NOTICES } from './default-notices'
import { coversEveryCase, validateCondition } from './rules/condition-validator'
import { promotionTexts } from './rules/notice-values'
import {
  AccountState,
  EMBED_URL_PREFIX,
  selectNotifications,
} from './rules/notification-ranker'
import { feedLimits, limitForPage } from './rules/page-limits'
import { planUsage } from './rules/plan-usage'
import { unknownValueNames } from './rules/text-values'
import { EvaluationContext } from './rules/types'
import {
  DashboardNotification,
  DashboardNotificationSchema,
} from './schemas/dashboard-notification.schema'

const NOW = new Date('2030-04-10T12:00:00.000Z')
const RESET_AT = '2030-04-17T09:30:00.000Z'
const PRICING = 'https://textbee.dev/pricing'

const PROMOTION = promotionTexts({
  monthlyPrice: 1900,
  yearlyPrice: 12000,
  promotion: {
    label: 'Spring offer',
    percentOff: 20,
    endsAt: null,
    duration: 'forever',
    durationInMonths: null,
    monthlyPrice: 1520,
    yearlyPrice: 9600,
  },
})

interface Account {
  plan?: string
  used?: number
  limit?: number
  promotion?: boolean
  facts?: EvaluationContext
  values?: Record<string, string>
  states?: Array<Omit<AccountState, 'notificationId'> & { key: string }>
  load?: string
}

// A verified account that is one day old and has nothing to fix.
const show = (account: Account = {}) => {
  const { plan = 'free', used = 30, limit = 300, promotion } = account
  const { planPercent, limitReached, shownPercent } = planUsage(limit, used)
  const promo = promotion ? PROMOTION : undefined
  const { served } = selectNotifications({
    candidates: DEFAULT_NOTICES.map((notice) => ({
      ...notice,
      id: notice.key,
    })),
    states: (account.states ?? []).map(({ key, ...state }) => ({
      notificationId: key,
      ...state,
    })),
    settings: { systemBypassesCap: true },
    baseContext: {
      'user.accountAgeDays': 1,
      'user.emailVerified': true,
      'user.verificationWaived': false,
      'user.deletionRequested': false,
      'onboarding.completed': false,
      'stats.hasOutdatedApp': false,
      'devices.offlineCount': 0,
      'sending.needsSmsPermission': false,
      'sending.permissionSource': 'failure',
      'subscription.planName': plan,
      'subscription.status': 'active',
      'subscription.hasAmount': plan !== 'free',
      'subscription.hasPaymentIssue': false,
      'subscription.paymentHold': false,
      'usage.planPercent': planPercent,
      'usage.limitReached': limitReached,
      'promo.proActive': Boolean(promo),
      'notices.dismissed': [],
      'notices.clicked': [],
      ...account.facts,
    },
    values: {
      'usage.used': used,
      'usage.limit': limit,
      'usage.percent': shownPercent,
      'usage.resetAt': RESET_AT,
      'app.latestVersion': '2.9.0 (build 20)',
      'device.onName': '',
      'promo.headline': promo?.headline ?? '',
      'promo.detail': promo?.detail ?? '',
      'promo.line': promo?.line ?? '',
      'promo.button': promo?.button ?? '',
      'user.name': 'Ada L',
      'user.email': 'ada@example.com',
      ...account.values,
    },
    checkoutIntervals: promo ? { pro: promo.interval } : undefined,
    now: NOW,
    seed: `account:${account.load ?? '1'}`,
    accountId: 'account',
  })
  return limitForPage(served, feedLimits({ maxTilesAtOnce: 7 }), '/dashboard')
    .shown
}

const labels = (notice: ReturnType<typeof show>[number]) =>
  notice.actions.map((action) => action.label)

/** The only notice of an account. */
const only = (account: Account) => {
  const shown = show(account)
  expect(shown).toHaveLength(1)
  return shown[0]
}

const byKey = (account: Account, key: string) =>
  show(account).find((notice) => notice.key === key)

describe('every default notice', () => {
  const Notice =
    models.DefaultNoticeCheck ??
    model('DefaultNoticeCheck', DashboardNotificationSchema)

  it.each(DEFAULT_NOTICES.map((notice) => [notice.key, notice] as const))(
    '%s is valid',
    (_key, notice) => {
      expect(new Notice(notice).validateSync()).toBeUndefined()
      expect(notice.size).toBe('regular')
      expect(validateCondition(notice.audience)).toEqual([])
      expect(coversEveryCase(notice.variants)).toBe(true)
      for (const variant of notice.variants) {
        expect(validateCondition(variant.when)).toEqual([])
        expect(unknownValueNames(variant.title, 'text')).toEqual([])
        expect(unknownValueNames(variant.body, 'text')).toEqual([])
        for (const action of variant.actions ?? []) {
          expect(unknownValueNames(action.label, 'text')).toEqual([])
          if ((action.type ?? 'link') === 'link') {
            expect(action.href).toMatch(/^(https:\/\/|\/)/)
          }
          if (action.type === 'snooze') expect(action.hours).toBeGreaterThan(0)
          if (action.type === 'snooze' || action.type === 'done') {
            expect(notice.dismiss.enabled).toBe(true)
          }
        }
      }
      if (notice.dismiss?.mode === 'snooze') {
        expect(notice.dismiss.snoozeHours).toBeGreaterThan(0)
      }
    },
  )

  it('can store monthly or yearly for a checkout, and nothing else', () => {
    const stored = (interval: string) => {
      const notice = new Notice({
        ...DEFAULT_NOTICES[0],
        variants: [
          {
            id: 'v1',
            title: 'a',
            actions: [{ label: 'a', type: 'checkout', plan: 'pro', interval }],
          },
        ],
      })
      return notice.validateSync()
        ? 'refused'
        : notice.toObject().variants[0].actions[0].interval
    }
    expect(['monthly', 'yearly', 'weekly'].map(stored)).toEqual([
      'monthly',
      'yearly',
      'refused',
    ])
  })

  it('closes on a click only where the built-in message did', () => {
    const closing = DEFAULT_NOTICES.flatMap((notice) =>
      notice.variants.flatMap((variant) =>
        (variant.actions ?? [])
          .filter((action) => !['snooze', 'done'].includes(action.type))
          .filter(
            (action) => action.closeOnClick ?? notice.placement === 'modal',
          )
          .map((action) => `${notice.key}: ${action.label}`),
      ),
    )
    expect(closing).toEqual([
      'join-discord: Join Discord',
      'join-community-modal: Join Discord',
    ])
  })

  it('keeps every field the schema knows', () => {
    const known = Object.keys(DashboardNotificationSchema.paths).map(
      (path) => path.split('.')[0],
    )
    for (const notice of DEFAULT_NOTICES) {
      expect(known).toEqual(expect.arrayContaining(Object.keys(notice)))
    }
    expect(DashboardNotification.name).toBe('DashboardNotification')
  })

  it('has its own key and the order of the built-in messages', () => {
    const keys = DEFAULT_NOTICES.map((notice) => notice.key)
    expect(new Set(keys).size).toBe(keys.length)
    expect(keys).toEqual([
      'outdated-app',
      'verify-email',
      'past-due-billing',
      'device-offline',
      'sms-permission-missing',
      'account-deletion-pending',
      'quota-exceeded-pro',
      'quota-approaching-pro',
      'upgrade-to-pro',
      'quota-exceeded-scale',
      'quota-approaching-scale',
      'join-discord',
      'outdated-app-modal',
      'join-community-modal',
      'survey-invite',
    ])
  })
})

describe('free plan', () => {
  it.each([
    ['Upgrade to Pro for exclusive features and benefits!', 'Get Pro Now!'],
    ['Unlock premium features with our Pro plan today!', 'Upgrade Today!'],
    ['Take your experience to the next level with Pro!', 'Go Pro!'],
    ['Pro users get priority support and advanced features!', 'Unlock Pro!'],
  ])('below 80 percent can show "%s"', (title, label) => {
    const all = Array.from({ length: 60 }, (_, i) => only({ load: `${i}` }))
    const notice = all.find((each) => each.title === title)

    expect(notice).toMatchObject({
      key: 'upgrade-to-pro',
      tone: 'promo',
      dismissible: false,
      body: 'Unlock premium features, priority support, and advanced capabilities with Pro!',
      actions: [
        { label, type: 'checkout', plan: 'pro' },
        { label: 'Learn More', href: PRICING, target: 'blank' },
      ],
    })
    expect(notice.actions[0].interval).toBeUndefined()
    expect(notice.volatile).toBeUndefined()
  })

  it('below 80 percent with a promotion', () => {
    for (let i = 0; i < 20; i += 1) {
      expect(only({ promotion: true, load: `${i}` })).toMatchObject({
        key: 'upgrade-to-pro',
        variantId: 'v5',
        title: 'Spring offer: 20% off Pro',
        body: 'Pro is $96.00 a year instead of $120.00, for as long as you stay subscribed. Applied at checkout.',
        actions: [
          {
            label: 'Get 20% off',
            type: 'checkout',
            plan: 'pro',
            interval: 'yearly',
          },
          { label: 'Learn More', href: PRICING },
        ],
      })
    }
  })

  it.each([
    [240, 80],
    [299, 99],
  ])('at %p of 300', (used, percent) => {
    const notice = only({ used })
    expect(notice).toMatchObject({
      key: 'quota-approaching-pro',
      tone: 'warning',
      title:
        '⚠️ Approaching limit! Upgrade to Pro to avoid service interruption.',
      body: `You've used ${percent}% of your monthly SMS limit (${used}/300).`,
      actions: [
        { label: 'Upgrade Before Limit!', type: 'checkout', plan: 'pro' },
      ],
      volatile: true,
    })
    expect(notice.actions).toHaveLength(1)
  })

  it('near the limit with a promotion', () => {
    const notice = only({ used: 240, promotion: true })
    expect(notice.body).toBe(
      "You've used 80% of your monthly SMS limit (240/300).\n**Spring offer: 20% off Pro.**",
    )
    expect(labels(notice)).toEqual(['Upgrade Before Limit!'])
    expect(notice.actions[0].interval).toBe('yearly')
  })

  it('at the limit without a promotion', () => {
    const notice = only({ used: 300 })
    expect(notice).toMatchObject({
      key: 'quota-exceeded-pro',
      tone: 'critical',
      title:
        '⚠️ Monthly limit reached! Sending is stopped until {{usage.resetAt}}. Upgrade to keep sending now.',
      body: "You've used 300 of 300 SMS this month.",
      values: { 'usage.resetAt': RESET_AT },
      actions: [{ label: 'Upgrade Now!', type: 'checkout', plan: 'pro' }],
      dismissible: false,
      volatile: true,
    })
    expect(notice.actions).toHaveLength(1)
  })

  it('at the limit with a promotion, and without a reset date', () => {
    const notice = only({
      used: 301,
      promotion: true,
      values: { 'usage.resetAt': undefined },
    })
    expect(notice.title).toBe(
      '⚠️ Monthly limit reached! Sending is stopped until your limit resets. Upgrade to keep sending now.',
    )
    expect(notice.body).toBe(
      "You've used 301 of 300 SMS this month.\n**Spring offer: 20% off Pro.**",
    )
  })
})

describe('pro plan', () => {
  const pro = { plan: 'pro', limit: 5000 }
  const issue = {
    'subscription.status': 'unpaid',
    'subscription.hasPaymentIssue': true,
  }

  it('shows nothing below 80 percent', () => {
    expect(show({ ...pro, used: 3900 })).toEqual([])
  })

  it('from 80 percent', () => {
    const notice = only({ ...pro, used: 4000, promotion: true })
    expect(notice).toMatchObject({
      key: 'quota-approaching-scale',
      tone: 'warning',
      title: '⚠️ Approaching Pro limit! Scale up to 25,000 SMS/mo.',
      body: "You've used 80% of your monthly SMS limit (4000/5000).",
      actions: [
        { label: 'Upgrade to Scale', type: 'checkout', plan: 'scale' },
        { label: 'Learn More', href: PRICING },
      ],
    })
    // The promotion is for Pro.
    expect(notice.actions[0].interval).toBeUndefined()
  })

  it('at the limit', () => {
    expect(only({ ...pro, used: 5200 })).toMatchObject({
      key: 'quota-exceeded-scale',
      tone: 'critical',
      title: '⚠️ Monthly limit exceeded! Upgrade to Scale for 25,000 SMS/mo.',
      body: "You've used 5200 of 5000 SMS this month.",
      actions: [
        { label: 'Upgrade to Scale!', type: 'checkout', plan: 'scale' },
        { label: 'Learn More', href: PRICING },
      ],
    })
  })

  it('with a payment issue sells nothing', () => {
    expect(only({ ...pro, used: 4500, facts: issue })).toMatchObject({
      title: '⚠️ Approaching Pro limit!',
      body: "You've used 90% of your monthly SMS limit (4500/5000).",
      actions: [],
    })
    expect(only({ ...pro, used: 5000, facts: issue })).toMatchObject({
      title: '⚠️ Monthly limit exceeded!',
      body: "You've used 5000 of 5000 SMS this month.",
      actions: [],
    })
  })

  it('past due, before and during the hold', () => {
    const pastDue = { ...issue, 'subscription.status': 'past_due' }
    const actions = [
      { label: 'Update payment', type: 'payment_portal', icon: 'credit-card' },
    ]
    expect(only({ ...pro, facts: pastDue })).toMatchObject({
      key: 'past-due-billing',
      tone: 'warning',
      title:
        'Your subscription payment failed and your account is past due. Update your payment method to avoid losing access.',
      actions,
    })
    // The limit is the reduced one then, and no plan is sold.
    expect(
      only({
        ...pro,
        used: 300,
        limit: 300,
        facts: { ...pastDue, 'subscription.paymentHold': true },
      }),
    ).toMatchObject({
      key: 'past-due-billing',
      title:
        'Your subscription payment failed, so your message limits are reduced. Update your payment method to restore them.',
      actions,
    })
  })

  it('shows the past due notice on a custom plan', () => {
    const facts = {
      'subscription.status': 'past_due',
      'subscription.hasPaymentIssue': true,
    }
    expect(only({ plan: 'custom-a', used: 300, facts }).key).toBe(
      'past-due-billing',
    )
    expect(
      show({
        plan: 'custom-a',
        facts: { ...facts, 'subscription.hasAmount': false },
      }),
    ).toEqual([])
  })

  it.each(['scale', 'custom-a'])('%s sees no limit notice', (plan) => {
    expect(show({ plan, used: 300 })).toEqual([])
  })
})

describe('account notices', () => {
  const scale = { plan: 'scale' }

  it('asks to verify the email, with one button per text', () => {
    const facts = { 'user.emailVerified': false }
    const seen = new Map(
      Array.from({ length: 80 }, (_, i) => {
        const notice = only({ ...scale, facts, load: `${i}` })
        expect(notice.actions).toMatchObject([
          { type: 'verify_email', icon: 'mail' },
        ])
        return [notice.title, labels(notice)[0]] as const
      }),
    )
    expect(Object.fromEntries(seen)).toEqual({
      'Hey there! Verify your email to keep your service running smoothly.':
        'Verify Email',
      'Quick heads up - we need to verify your email to prevent any interruptions.':
        "Let's Do This",
      'Just a friendly reminder to verify your email and avoid service disruptions.':
        'Verify Now',
      'Your account needs email verification to ensure uninterrupted service.':
        'Complete Verification',
      'One small step to go - verify your email to keep your account active and running.':
        'Verify Email',
    })
    expect(
      show({ ...scale, facts: { ...facts, 'user.verificationWaived': true } }),
    ).toEqual([])
  })

  it('names a device without SMS permission', () => {
    const facts = { 'sending.needsSmsPermission': true }
    const values = { 'device.onName': ' on Pixel-8 (Office)' }
    const failure = only({ ...scale, facts, values })
    expect(failure).toMatchObject({
      key: 'sms-permission-missing',
      tone: 'critical',
      title: 'Your phone cannot send SMS.',
      body: 'The textbee app on Pixel\\-8 \\(Office\\) does not have SMS permission, so your last message failed. Open Settings > Apps > textbee > Permissions and set SMS to Allow. On Android 15 and newer, tap the menu (⋮) and choose Allow restricted settings first.',
    })
    expect(labels(failure)).toEqual(['Show me how', 'View messages'])
    expect(failure.actions[0].href).toBe(
      'https://textbee.dev/blog/android-15-send-sms-permission-guide?utm_source=dashboard&utm_medium=app&utm_campaign=sms_permission',
    )
    expect(failure.actions[1].href).toBe('/dashboard/messaging/history')

    const heartbeat = only({
      ...scale,
      facts: { ...facts, 'sending.permissionSource': 'heartbeat' },
    })
    expect(heartbeat.title).toBe('Your phone cannot send SMS yet.')
    expect(heartbeat.body).toBe(
      'The textbee app reports that the SMS permission is off, so every message will fail until it is allowed. Open Settings > Apps > textbee > Permissions and set SMS to Allow. On Android 15 and newer, tap the menu (⋮) and choose Allow restricted settings first.',
    )
    expect(labels(heartbeat)).toEqual(['Show me how', 'View messages'])
  })

  it('names the device that went offline', () => {
    const notice = only({
      ...scale,
      facts: { 'devices.offlineCount': 1 },
      values: {
        'devices.offlineName': 'Office (samsung SM-A346E)',
        'devices.offlineSince': '2030-04-10T09:30:00.000Z',
      },
    })
    expect(notice).toMatchObject({
      key: 'device-offline',
      tone: 'warning',
      title: 'Office (samsung SM-A346E) is offline.',
      body: 'It last connected on {{devices.offlineSince}}. Messages wait until it reconnects.',
      actions: [{ label: 'Show devices', href: '/dashboard', target: 'self' }],
      dismissible: true,
    })
    expect(notice.values).toEqual({
      'devices.offlineSince': '2030-04-10T09:30:00.000Z',
    })
    expect(
      DEFAULT_NOTICES.find((n) => n.key === 'device-offline')?.dismiss,
    ).toEqual({ enabled: true, mode: 'snooze', snoozeHours: 24 })
  })

  it('shows no offline notice without an open alert', () => {
    expect(byKey(scale, 'device-offline')).toBeUndefined()
  })

  it('tells when the account is deleted', () => {
    expect(
      only({
        ...scale,
        facts: { 'user.deletionRequested': true },
        values: { 'account.deletionIn': 'in 5 days.' },
      }),
    ).toMatchObject({
      key: 'account-deletion-pending',
      title: 'Your account is pending deletion.',
      body: 'Your data will be permanently deleted in 5 days. If you would like to cancel this request, please email **support@textbee.dev**.',
      actions: [],
    })
  })

  it('invites to Discord after the first days or the setup', () => {
    const invitation = {
      key: 'join-discord',
      title:
        'Questions or feedback? Get quick answers from the textbee community on Discord.',
      dismissible: true,
      actions: [
        {
          label: 'Join Discord',
          href: 'https://textbee.dev/discord',
          target: 'blank',
          closeOnClick: true,
        },
      ],
    }
    expect(show(scale)).toEqual([])
    expect(
      only({ ...scale, facts: { 'onboarding.completed': true } }),
    ).toMatchObject(invitation)
    expect(
      byKey({ ...scale, facts: { 'user.accountAgeDays': 3 } }, 'join-discord'),
    ).toMatchObject(invitation)
  })

  it('keeps the order of the built-in messages', () => {
    const keys = show({
      used: 300,
      facts: {
        'stats.hasOutdatedApp': true,
        'user.emailVerified': false,
        'sending.needsSmsPermission': true,
        'user.deletionRequested': true,
        'onboarding.completed': true,
      },
      values: {
        'devices.outdatedNames': 'Office',
        'devices.outdatedVerb': 'is',
        'account.deletionIn': 'very soon.',
      },
    }).map((notice) => notice.key)
    expect(keys).toEqual([
      'outdated-app',
      'verify-email',
      'sms-permission-missing',
      'account-deletion-pending',
      'quota-exceeded-pro',
      'join-discord',
      'outdated-app-modal',
    ])
  })
})

describe('old app', () => {
  const account = {
    plan: 'scale',
    facts: { 'stats.hasOutdatedApp': true },
    values: {
      'devices.outdatedNames': 'Office (Google Pixel 8) and Shop',
      'devices.outdatedVerb': 'are',
    },
  }

  it('shows in a bar', () => {
    expect(byKey(account, 'outdated-app')).toMatchObject({
      sticky: true,
      icon: 'bell-ring',
      title: 'Office (Google Pixel 8) and Shop',
      body: 'are running an older app version. Update to version 2.9.0 \\(build 20\\) for improved reliability, bug fixes, and more.',
      dismissible: false,
      actions: [
        {
          label: 'Update app',
          href: 'https://textbee.dev/download',
          target: 'self',
        },
      ],
    })
  })

  it('shows in a pop-up', () => {
    const notice = byKey(account, 'outdated-app-modal')
    expect(notice).toMatchObject({
      title: 'You are using an older version of the textbee mobile app',
      body: '**Office \\(Google Pixel 8\\) and Shop** is ready for an update. Install version 2.9.0 \\(build 20\\) to get improved reliability, bug fixes, and more.\n\n**Update highlights**\nImproved reliability, bug fixes, and more.\n\n**Recommended action**\nDownload the latest Android app build and update your device.',
      actions: [
        { label: 'Update now', href: 'https://textbee.dev/download' },
        { label: 'Remind later', type: 'snooze', hours: 6 },
        { label: "Don't ask again", type: 'snooze', hours: 720 },
      ],
    })
  })
})

describe('pop-ups that show sometimes', () => {
  const loads = Array.from({ length: 200 }, (_, i) => `${i}`)
  const old = { plan: 'scale', facts: { 'user.accountAgeDays': 3 } }

  it('asks for feedback on about half of the page loads', () => {
    const seen = loads
      .map((load) => byKey({ ...old, load }, 'survey-invite'))
      .filter(Boolean)
    expect(seen.length).toBeGreaterThan(70)
    expect(seen.length).toBeLessThan(130)
    expect(seen[0]).toMatchObject({
      title: 'Help us improve textbee',
      actions: [
        { label: 'Remind Me Later', type: 'snooze', hours: 1 },
        { label: 'Already Submitted', type: 'done' },
      ],
    })
    expect(seen[0].embedUrl.startsWith(EMBED_URL_PREFIX)).toBe(true)
    expect(seen[0].embedUrl).toContain(
      'entry.2069418346=Ada%20L&entry.292129827=ada%40example.com',
    )
    for (const load of loads) {
      expect(
        byKey(
          { ...old, load, facts: { 'user.accountAgeDays': 2 } },
          'survey-invite',
        ),
      ).toBeUndefined()
    }
  })

  it('asks for Discord again only after the bar was closed without a click', () => {
    const count = (dismissed: string[], clicked: string[]) =>
      loads.filter((load) =>
        byKey(
          {
            plan: 'scale',
            load,
            facts: {
              'notices.dismissed': dismissed,
              'notices.clicked': clicked,
            },
          },
          'join-community-modal',
        ),
      ).length

    const closed = count(['join-discord'], [])
    expect(closed).toBeGreaterThan(20)
    expect(closed).toBeLessThan(60)
    expect(count([], [])).toBe(0)
    expect(count(['join-discord'], ['join-discord'])).toBe(0)
    expect(count(['join-discord'], ['join-community-modal'])).toBe(0)
  })

  it('shows the Discord pop-up with its texts', () => {
    const facts = { 'notices.dismissed': ['join-discord'] }
    const notice = loads
      .map((load) =>
        byKey({ plan: 'scale', load, facts }, 'join-community-modal'),
      )
      .find(Boolean)
    expect(notice).toMatchObject({
      title: 'Join Our Discord Community!',
      body: 'Join our Discord community to connect with other users, get help, and stay updated with the latest announcements!',
      actions: [
        { label: 'Join Discord', href: 'https://textbee.dev/discord' },
        { label: "I've Already Joined", type: 'done' },
        { label: 'Remind Me Later', type: 'snooze', hours: 24 },
      ],
    })
  })
})
