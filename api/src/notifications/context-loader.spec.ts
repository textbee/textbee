import { readFileSync } from 'fs'
import { Types } from 'mongoose'
import { join } from 'path'
import { BillingService } from '../billing/billing.service'
import { setPlatformValues } from '../gateway/app-settings'
import { DEFAULT_NOTICES } from './default-notices'
import { evaluateWhen } from './rules/condition-evaluator'
import { requiredFacts, selectNotifications } from './rules/notification-ranker'
import { UNKNOWN_FACT } from './rules/types'
import { NotificationContextLoader } from './context-loader'

const USER_ID = new Types.ObjectId('507f1f77bcf86cd799439011')
const NOW = new Date('2026-09-27T12:00:00.000Z')

const chain = (result: any) => {
  const node: any = {}
  node.select = jest.fn().mockReturnValue(node)
  node.populate = jest.fn().mockReturnValue(node)
  node.sort = jest.fn().mockReturnValue(node)
  node.lean = jest.fn().mockResolvedValue(result)
  node.then = (done: any) => Promise.resolve(result).then(done)
  return node
}

const FREE_PLAN = {
  name: 'free',
  monthlyPrice: 0,
  monthlyLimit: 500,
  dailyLimit: 50,
}
const PRO_PLAN = {
  name: 'pro',
  monthlyPrice: 1900,
  yearlyPrice: 12000,
  polarMonthlyProductId: 'pro_m',
  polarYearlyProductId: 'pro_y',
  monthlyLimit: 5000,
  dailyLimit: -1,
}
const PROMOTION = {
  discount: {
    id: 'disc',
    name: 'Spring offer',
    type: 'percentage',
    basis_points: 2000,
    duration: 'forever',
    starts_at: null,
    ends_at: null,
    max_redemptions: null,
    redemptions_count: 0,
    products: [],
  },
}

const build = (
  over: {
    subscription?: any
    plan?: any
    waived?: boolean
    lastSent?: any
    device?: any
    /** Phones currently reporting the SMS permission off. */
    reporting?: any[]
    /** Every device of the account. */
    devices?: any[]
    promotion?: any
    /** The device alert settings document. */
    alertSettings?: any
  } = {},
) => {
  const subscriptionModel: any = {
    findOne: jest.fn().mockImplementation(() => chain(over.subscription ?? null)),
  }
  const planModel: any = {
    findOne: jest
      .fn()
      .mockImplementation((filter: any) =>
        chain(filter.name === 'pro' ? PRO_PLAN : (over.plan ?? FREE_PLAN)),
      ),
  }
  const userModel: any = {
    findById: jest
      .fn()
      .mockImplementation(() =>
        chain({ emailVerificationWaivedAt: over.waived ? NOW : undefined }),
      ),
  }
  const smsModel: any = {
    countDocuments: jest.fn().mockResolvedValue(7),
    findOne: jest.fn().mockImplementation(() => chain(over.lastSent ?? null)),
  }
  const deviceModel: any = {
    findById: jest.fn().mockImplementation(() => chain(over.device ?? null)),
    find: jest
      .fn()
      .mockImplementation((filter: any) =>
        chain(
          (filter['appStateInfo.lastUpdated']
            ? over.reporting
            : over.devices) ?? [],
        ),
      ),
  }
  // The real one, so these numbers are the ones of the billing reply.
  const billingService = new BillingService(
    planModel,
    subscriptionModel,
    userModel,
    smsModel,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
  )
  const usageSummary = jest.spyOn(billingService, 'usageSummary')
  const checkoutPromotion: any = {
    getLivePromotionWithin: jest.fn().mockResolvedValue(over.promotion ?? null),
  }

  const deviceAlertSettingModel: any = {
    findOne: jest
      .fn()
      .mockImplementation(() => chain(over.alertSettings ?? null)),
  }

  const loader = new NotificationContextLoader(
    subscriptionModel,
    planModel,
    userModel,
    smsModel,
    deviceModel,
    billingService,
    checkoutPromotion,
    deviceAlertSettingModel,
  )
  return {
    loader,
    deviceAlertSettingModel,
    subscriptionModel,
    planModel,
    userModel,
    smsModel,
    deviceModel,
    usageSummary,
    checkoutPromotion,
  }
}

const account = (over: Record<string, any> = {}) =>
  ({
    _id: USER_ID,
    createdAt: new Date('2026-08-28T12:00:00.000Z'),
    emailVerifiedAt: undefined,
    role: 'REGULAR',
    access: { countries: ['US', 'CA'] },
    milestones: {},
    onboarding: { currentStepId: 'verify_email' },
    rollup: {},
    ...over,
  }) as any

const settings = { latestAppVersionCode: 20 }

describe('attribute groups are loaded only when referenced', () => {
  it('reads nothing beyond the account for a plain audience', async () => {
    const t = build()

    await t.loader.build({
      user: account(),
      settings,
      now: NOW,
      referenced: ['user.accountAgeDays', 'milestones.hasDevice'],
    })

    expect(t.subscriptionModel.findOne).not.toHaveBeenCalled()
    expect(t.smsModel.countDocuments).not.toHaveBeenCalled()
    expect(t.smsModel.findOne).not.toHaveBeenCalled()
    expect(t.userModel.findById).not.toHaveBeenCalled()
  })

  it('reads the subscription only when plan attributes are referenced', async () => {
    const t = build()

    await t.loader.build({
      user: account(),
      settings,
      now: NOW,
      referenced: ['subscription.planName'],
    })

    expect(t.subscriptionModel.findOne).toHaveBeenCalledTimes(1)
    // Still no message counting: that is the expensive part.
    expect(t.smsModel.countDocuments).not.toHaveBeenCalled()
  })

  it('counts messages only when usage attributes are referenced', async () => {
    const t = build()

    const { context } = await t.loader.build({
      user: account(),
      settings,
      now: NOW,
      referenced: ['usage.monthlyPercent'],
    })

    expect(t.smsModel.countDocuments).toHaveBeenCalledTimes(2)
    expect(context['usage.monthlyCount']).toBe(7)
  })

  it('reads the waiver only when it is referenced, since it is select:false', async () => {
    const t = build({ waived: true })

    const { context: without } = await t.loader.build({
      user: account(),
      settings,
      now: NOW,
      referenced: ['user.emailVerified'],
    })
    expect(t.userModel.findById).not.toHaveBeenCalled()
    expect(without['user.verificationWaived']).toBeUndefined()

    const { context: withWaiver } = await t.loader.build({
      user: account(),
      settings,
      now: NOW,
      referenced: ['user.verificationWaived'],
    })
    expect(withWaiver['user.verificationWaived']).toBe(true)
  })
})

describe('account attributes', () => {
  it('turns an absent verification date into a real false', async () => {
    const t = build()
    const { context } = await t.loader.build({
      user: account({ emailVerifiedAt: undefined }),
      settings,
      now: NOW,
      referenced: [],
    })
    // Not undefined: unverified accounts have no date at all, and treating that
    // as unjudgeable would stop the verify-email notice reaching anyone.
    expect(context['user.emailVerified']).toBe(false)
  })

  it('computes account age in whole days', async () => {
    const t = build()
    const { context } = await t.loader.build({
      user: account(),
      settings,
      now: NOW,
      referenced: [],
    })
    expect(context['user.accountAgeDays']).toBe(30)
  })

  it('falls back to the signup client when none has been seen since', async () => {
    const t = build()
    const { context } = await t.loader.build({
      user: account({ client: { signup: { os: 'Android', browser: 'Chrome' } } }),
      settings,
      now: NOW,
      referenced: [],
    })
    expect(context['client.os']).toBe('Android')
    expect(context['client.daysSinceLastSeen']).toBeUndefined()
  })
})

describe('stats come from the rollup', () => {
  it('reports counts', async () => {
    const t = build()
    const { context } = await t.loader.build({
      user: account({
        rollup: {
          deviceCount: 2,
          apiKeyCount: 1,
          totalSentSms: 940,
          minAppVersionCode: 17,
          computedAt: NOW,
        },
      }),
      settings,
      now: NOW,
      referenced: [],
    })

    expect(context['stats.deviceCount']).toBe(2)
    expect(context['stats.totalSentSms']).toBe(940)
  })

  it('leaves stats unjudgeable before the rollup has been computed', async () => {
    const t = build()
    const { context } = await t.loader.build({
      user: account({ rollup: {} }),
      settings,
      now: NOW,
      referenced: [],
    })

    // Unknown rather than zero: zero devices is a targetable fact, and claiming
    // it for an account nobody has measured would target the wrong people.
    expect(context['stats.deviceCount']).toBeUndefined()
  })

  it('ignores zeroed counts that arrived without a computedAt', async () => {
    const t = build()
    const { context } = await t.loader.build({
      // What a hydrated document looked like when the schema defaulted these to
      // zero: indistinguishable from a measured account with nothing on it.
      user: account({
        rollup: { deviceCount: 0, apiKeyCount: 0, totalSentSms: 0 },
      }),
      settings,
      now: NOW,
      referenced: [],
    })

    expect(context['stats.deviceCount']).toBeUndefined()
    expect(context['stats.apiKeyCount']).toBeUndefined()
    expect(context['stats.totalSentSms']).toBeUndefined()
  })

  it('does not claim hasSentSms from an uncomputed rollup', async () => {
    const t = build()
    const { context } = await t.loader.build({
      user: account({ milestones: {}, rollup: { totalSentSms: 5 } }),
      settings,
      now: NOW,
      referenced: [],
    })
    expect(context['milestones.hasSentSms']).toBe(false)
  })

  it('trusts the rollup for hasSentSms even without a milestone', async () => {
    const t = build()
    const { context } = await t.loader.build({
      user: account({
        milestones: {},
        rollup: { totalSentSms: 5, computedAt: NOW },
      }),
      settings,
      now: NOW,
      referenced: [],
    })
    // Milestones were added late and never backfilled, so this boolean must not
    // depend on one.
    expect(context['milestones.hasSentSms']).toBe(true)
  })
})

describe('usage is measured against the allowance that actually applies', () => {
  it('uses the plain limit on a free plan', async () => {
    const t = build({ plan: { name: 'free', monthlyPrice: 0, monthlyLimit: 100 } })
    t.smsModel.countDocuments.mockResolvedValue(50)

    const { context } = await t.loader.build({
      user: account(),
      settings,
      now: NOW,
      referenced: ['usage.monthlyPercent'],
    })

    expect(context['usage.monthlyPercent']).toBe(50)
  })

  it('allows a paid plan its overage, so 100% is not reported early', async () => {
    const t = build({
      subscription: {
        isActive: true,
        plan: { name: 'pro', monthlyPrice: 1499, monthlyLimit: 5000 },
      },
    })
    t.smsModel.countDocuments.mockResolvedValue(5000)

    const { context } = await t.loader.build({
      user: account(),
      settings,
      now: NOW,
      referenced: ['usage.monthlyPercent'],
    })

    // At the nominal limit a paid account can still send, so this must be under
    // 100 rather than exactly 100.
    expect(context['usage.monthlyPercent']).toBe(91)
  })

  it('honours a custom limit over the plan limit', async () => {
    const t = build({
      subscription: {
        isActive: true,
        customMonthlyLimit: 200,
        plan: { name: 'free', monthlyPrice: 0, monthlyLimit: 100 },
      },
    })
    t.smsModel.countDocuments.mockResolvedValue(100)

    const { context } = await t.loader.build({
      user: account(),
      settings,
      now: NOW,
      referenced: ['usage.monthlyPercent'],
    })

    expect(context['usage.monthlyPercent']).toBe(50)
  })

  it('leaves the percentage unjudgeable on an unlimited plan', async () => {
    const t = build({
      subscription: {
        isActive: true,
        plan: { name: 'custom-big', monthlyPrice: 9900, monthlyLimit: -1 },
      },
    })

    const { context } = await t.loader.build({
      user: account(),
      settings,
      now: NOW,
      referenced: ['usage.monthlyPercent'],
    })

    expect(context['usage.monthlyCount']).toBeDefined()
    expect(context['usage.monthlyPercent']).toBeUndefined()
  })
})

describe('subscription attributes', () => {
  it('treats an account with no subscription row as active on free', async () => {
    const t = build()
    const { context } = await t.loader.build({
      user: account(),
      settings,
      now: NOW,
      referenced: ['subscription.planName'],
    })

    expect(context['subscription.planName']).toBe('free')
    expect(context['subscription.isPaid']).toBe(false)
    expect(context['subscription.status']).toBe('active')
  })

  it('reports a paid plan and its period', async () => {
    const t = build({
      subscription: {
        isActive: true,
        status: 'past_due',
        cancelAtPeriodEnd: true,
        currentPeriodEnd: new Date('2026-10-07T12:00:00.000Z'),
        plan: { name: 'pro', monthlyPrice: 1499, monthlyLimit: 5000 },
      },
    })

    const { context } = await t.loader.build({
      user: account(),
      settings,
      now: NOW,
      referenced: ['subscription.planName'],
    })

    expect(context['subscription.isPaid']).toBe(true)
    expect(context['subscription.status']).toBe('past_due')
    expect(context['subscription.cancelAtPeriodEnd']).toBe(true)
    expect(context['subscription.daysUntilPeriodEnd']).toBe(10)
  })
})

describe('sending attributes', () => {
  const failed = {
    status: 'failed',
    errorCode: 'PERMISSION_DENIED',
    failedAt: new Date('2026-09-27T09:30:00.000Z'),
    device: new Types.ObjectId(),
  }

  it('reads the latest outgoing message only when referenced', async () => {
    const t = build({ lastSent: failed, device: { enabled: true } })

    const { context } = await t.loader.build({
      user: account(),
      settings,
      now: NOW,
      referenced: ['sending.needsSmsPermission'],
    })

    expect(t.smsModel.findOne).toHaveBeenCalledWith({
      user: USER_ID,
      type: 'SENT',
    })
    expect(context['sending.needsSmsPermission']).toBe(true)
    expect(context['sending.hoursSinceLastPermissionFailure']).toBe(2)
  })

  it('clears once the phone reports the permission granted', async () => {
    const t = build({
      lastSent: failed,
      device: {
        appStateInfo: {
          hasSendSmsPermission: true,
          lastUpdated: new Date('2026-09-27T11:00:00.000Z'),
        },
      },
    })

    const { context } = await t.loader.build({
      user: account(),
      settings,
      now: NOW,
      referenced: ['sending.needsSmsPermission'],
    })

    expect(context['sending.needsSmsPermission']).toBe(false)
    expect(context['sending.hoursSinceLastPermissionFailure']).toBeUndefined()
  })

  it('does not read the device when the last send worked', async () => {
    const t = build({ lastSent: { status: 'delivered' } })

    const { context } = await t.loader.build({
      user: account(),
      settings,
      now: NOW,
      referenced: ['sending.needsSmsPermission'],
    })

    expect(t.deviceModel.findById).not.toHaveBeenCalled()
    expect(context['sending.needsSmsPermission']).toBe(false)
  })

  it('flags a phone reporting the permission off, as the legacy banner does', async () => {
    const t = build({
      lastSent: { status: 'delivered' },
      reporting: [
        {
          _id: 'device-1',
          name: 'Pixel',
          appStateInfo: {
            hasSendSmsPermission: false,
            lastUpdated: new Date('2026-09-27T11:30:00.000Z'),
          },
          lastHeartbeat: new Date('2026-09-27T11:30:00.000Z'),
        },
      ],
    })

    const { context } = await t.loader.build({
      user: account(),
      settings,
      now: NOW,
      referenced: ['sending.needsSmsPermission'],
    })

    expect(t.deviceModel.find).toHaveBeenCalledWith(
      expect.objectContaining({
        user: USER_ID,
        enabled: true,
        'appStateInfo.hasSendSmsPermission': false,
      }),
    )
    expect(context['sending.needsSmsPermission']).toBe(true)
    expect(context['sending.hoursSinceLastPermissionFailure']).toBeUndefined()
  })

  it('leaves an account that never sent unjudgeable', async () => {
    const t = build()

    const { context } = await t.loader.build({
      user: account(),
      settings,
      now: NOW,
      referenced: ['sending.needsSmsPermission'],
    })

    expect(context['sending.needsSmsPermission']).toBeUndefined()
  })
})

describe('offline devices are read live', () => {
  const input = {
    user: account(),
    settings,
    now: NOW,
    referenced: ['devices.offlineCount'],
    values: ['devices.offlineName'],
  }
  const alert = {
    since: new Date('2026-09-27T08:00:00.000Z'),
    channels: ['email', 'inApp'],
  }
  const devices = [
    { name: 'Office', enabled: true, offlineAlert: alert },
    { name: 'Shop', enabled: false, offlineAlert: alert },
  ]

  it('counts devices that are on and whose alert went to the dashboard', async () => {
    const t = build({ devices })

    const { context, values } = await t.loader.build(input)

    expect(context['devices.offlineCount']).toBe(1)
    expect(values['devices.offlineName']).toBe('Office')
    expect(
      t.deviceModel.find.mock.results[0].value.select,
    ).toHaveBeenCalledWith(expect.stringContaining('enabled'))
    expect(t.deviceAlertSettingModel.findOne).toHaveBeenCalledWith({
      key: 'default',
    })
  })

  it('keeps the outdated-app facts when only the alert settings fail', async () => {
    const t = build({
      devices: [
        {
          name: 'Office',
          enabled: true,
          offlineAlert: alert,
          appVersionCode: 1,
        },
      ],
    })
    t.deviceAlertSettingModel.findOne.mockImplementation(() => {
      throw new Error('down')
    })

    const { context, failed } = await t.loader.build({
      ...input,
      referenced: ['devices.offlineCount', 'stats.hasOutdatedApp'],
    })

    expect(failed).toEqual(['deviceAlerts'])
    expect(context['devices.offlineCount']).toBe(UNKNOWN_FACT)
    expect(context['stats.hasOutdatedApp']).toBe(true)
  })

  it('reads no alert settings when no notice asks about offline devices', async () => {
    const t = build({ devices })

    await t.loader.build({
      ...input,
      referenced: ['stats.hasOutdatedApp'],
      values: [],
    })

    expect(t.deviceAlertSettingModel.findOne).not.toHaveBeenCalled()
  })

  it.each([
    ['alerts are off', { enabled: false }],
    [
      'the dashboard channel is off',
      { channels: { inApp: { enabled: false } } },
    ],
  ])('counts none when %s', async (_name, alertSettings) => {
    const t = build({ devices, alertSettings })

    const { context, values } = await t.loader.build(input)

    expect(context['devices.offlineCount']).toBe(0)
    expect(values['devices.offlineName']).toBeUndefined()
  })
})

describe('outdated devices are read live', () => {
  const input = (over: Record<string, any> = {}) => ({
    user: account({ rollup: { minAppVersionCode: 17, computedAt: NOW } }),
    settings,
    now: NOW,
    referenced: ['stats.hasOutdatedApp'],
    values: ['devices.outdatedNames', 'devices.outdatedVerb'],
    ...over,
  })

  it('names them, whatever the stored summary says', async () => {
    const t = build({
      devices: [
        { name: 'Office', brand: 'Google', model: 'Pixel 8', appVersionCode: 17 },
        { name: 'Shop', appVersionInfo: { versionCode: 18 } },
        { name: 'New', appVersionCode: 20 },
      ],
    })

    const { context, values } = await t.loader.build(input())

    expect(context['stats.hasOutdatedApp']).toBe(true)
    expect(values['devices.outdatedNames']).toBe(
      'Office (Google Pixel 8) and Shop',
    )
    expect(values['devices.outdatedVerb']).toBe('are')
  })

  it('leaves out a device on the original app while a newer app is set', async () => {
    const devices = [
      { name: 'Office', appVersionCode: 17 },
      { name: 'Shop', appVersionCode: 17, appPackage: 'com.example.new' },
    ]
    setPlatformValues({ newAppPackage: 'com.example.new' })
    try {
      const { values } = await build({ devices }).loader.build(input())
      expect(values['devices.outdatedNames']).toBe('Shop')
    } finally {
      setPlatformValues({})
    }
    const { values } = await build({ devices }).loader.build(input())
    expect(values['devices.outdatedNames']).toBe('Office and Shop')
  })

  it('is false as soon as the phone is updated', async () => {
    const t = build({
      devices: [{ name: 'Office', appVersionInfo: { versionCode: 20 } }],
    })

    const { context, values } = await t.loader.build(input())

    expect(context['stats.hasOutdatedApp']).toBe(false)
    expect(values['devices.outdatedNames']).toBeUndefined()
  })

  it('reads no device when no notice asks', async () => {
    const t = build()
    await t.loader.build(input({ referenced: ['stats.deviceCount'], values: [] }))
    expect(t.deviceModel.find).not.toHaveBeenCalled()
  })
})

describe('usage has one source', () => {
  const referenced = [
    'usage.limitReached',
    'usage.planPercent',
    'subscription.paymentHold',
  ]
  const values = [
    'usage.used',
    'usage.limit',
    'usage.percent',
    'usage.resetAt',
    'promo.line',
  ]

  it('gives the numbers of the billing reply, counted once', async () => {
    const t = build()
    t.smsModel.countDocuments.mockResolvedValue(499)

    const facts = await t.loader.build({
      user: account(),
      settings,
      now: NOW,
      referenced,
      values,
    })

    const reply = await t.usageSummary.mock.results[0].value
    expect(t.usageSummary).toHaveBeenCalledTimes(1)
    expect(t.smsModel.countDocuments).toHaveBeenCalledTimes(2)
    expect(facts.context['usage.planPercent']).toBe(
      reply.monthlyUsagePercentage,
    )
    expect(facts.context['usage.planPercent']).toBe(100)
    expect(facts.context['usage.limitReached']).toBe(false)
    expect(facts.context['subscription.paymentHold']).toBe(false)
    expect(facts.values).toMatchObject({
      'usage.used': 499,
      'usage.limit': 500,
      'usage.percent': 99,
      'usage.resetAt': reply.monthlyResetAt.toISOString(),
      'promo.line': '',
    })
  })

  const shared = JSON.parse(
    readFileSync(join(__dirname, 'rules', 'notice-cases.json'), 'utf8'),
  )

  it.each(shared.planPercent)('agrees with the shared case %p', async (c: any) => {
    const t = build({
      plan: { name: 'free', monthlyLimit: c.limit, dailyLimit: -1 },
    })
    t.smsModel.countDocuments.mockResolvedValue(c.used)

    const facts = await t.loader.build({
      user: account(),
      settings,
      now: NOW,
      referenced,
      values,
    })

    const reply = await t.usageSummary.mock.results[0].value
    // The billing reply divides by a limit of 0, so it has no percent there.
    if (c.limit !== 0) {
      expect(reply.monthlyUsagePercentage).toBe(c.planPercent)
    }
    expect(facts.context['usage.planPercent']).toBe(c.planPercent)
    expect(facts.context['usage.limitReached']).toBe(c.limitReached)
  })

  it('reports a reached limit', async () => {
    const t = build()
    t.smsModel.countDocuments.mockResolvedValue(500)

    const { context, values: filled } = await t.loader.build({
      user: account(),
      settings,
      now: NOW,
      referenced,
      values,
    })

    expect(context['usage.limitReached']).toBe(true)
    expect(filled['usage.percent']).toBe(100)
  })

  describe('during a payment hold', () => {
    const env = process.env.PAYMENT_GRACE_DAYS
    beforeEach(() => {
      process.env.PAYMENT_GRACE_DAYS = '3'
    })
    afterEach(() => {
      if (env === undefined) delete process.env.PAYMENT_GRACE_DAYS
      else process.env.PAYMENT_GRACE_DAYS = env
    })

    it('takes the period and the grace days at the time of the feed', async () => {
      const t = build({
        subscription: {
          isActive: true,
          status: 'past_due',
          amount: 1900,
          pastDueAt: new Date(NOW.getTime() - 24 * 60 * 60 * 1000),
          plan: PRO_PLAN,
        },
      })

      const { context, values: filled } = await t.loader.build({
        user: account(),
        settings,
        now: NOW,
        referenced,
        values,
      })

      expect(context['subscription.paymentHold']).toBe(false)
      expect(t.usageSummary.mock.calls[0][3]).toBe(NOW)
      const resetAt = new Date(filled['usage.resetAt'] as string).getTime()
      expect(resetAt).toBeGreaterThan(NOW.getTime())
      expect(resetAt).toBeLessThan(NOW.getTime() + 32 * 24 * 60 * 60 * 1000)
    })

    it('measures against the reduced limit, without the paid overage', async () => {
      const t = build({
        subscription: {
          isActive: true,
          status: 'past_due',
          amount: 1900,
          pastDueAt: new Date('2026-01-01T00:00:00.000Z'),
          plan: PRO_PLAN,
        },
      })
      t.smsModel.countDocuments.mockResolvedValue(500)

      const { context } = await t.loader.build({
        user: account(),
        settings,
        now: NOW,
        referenced: [...referenced, 'usage.monthlyPercent'],
      })

      expect(context['subscription.paymentHold']).toBe(true)
      expect(context['subscription.hasPaymentIssue']).toBe(true)
      expect(context['subscription.hasAmount']).toBe(true)
      expect(context['usage.planPercent']).toBe(100)
      expect(context['usage.monthlyPercent']).toBe(100)
    })
  })
})

describe('a failed lookup fails alone', () => {
  const needs = requiredFacts(
    DEFAULT_NOTICES.map((notice) => ({ ...notice, id: notice.key })),
  )

  // A Pro account with a problem in every place.
  const servedWith = async (fail: (t: ReturnType<typeof build>) => void) => {
    const t = build({
      subscription: {
        status: 'past_due',
        amount: 1900,
        pastDueAt: NOW,
        plan: PRO_PLAN,
      },
      devices: [{ name: 'Office', appVersionCode: 1 }],
      reporting: [
        {
          _id: 'device-1',
          name: 'Office',
          appStateInfo: { hasSendSmsPermission: false, lastUpdated: NOW },
          lastHeartbeat: NOW,
        },
      ],
      last: null,
    } as any)
    t.smsModel.countDocuments.mockResolvedValue(5000)
    jest
      .spyOn((t.loader as any).logger, 'error')
      .mockImplementation(() => undefined)
    fail(t)
    const facts = await t.loader.build({
      user: account({
        emailVerifiedAt: null,
        accountDeletionRequestedAt: NOW,
      }),
      settings,
      now: NOW,
      referenced: needs.attributes,
      values: needs.values,
    })
    const { served, uncertain } = selectNotifications({
      candidates: DEFAULT_NOTICES.filter(
        (notice) => notice.kind === 'system' && !notice.dismiss,
      ).map((notice) => ({ ...notice, id: notice.key })),
      states: [],
      settings: {},
      baseContext: facts.context,
      values: facts.values,
      failedValues: facts.failedValues,
      now: NOW,
      seed: 'a',
      accountId: 'a',
    })
    return { ...facts, uncertain, keys: served.map((notice) => notice.key) }
  }
  const down = () => {
    throw new Error('db down')
  }
  const ALL = [
    'outdated-app',
    'verify-email',
    'past-due-billing',
    'sms-permission-missing',
    'account-deletion-pending',
    'quota-exceeded-scale',
  ]

  it('serves them all when nothing fails', async () => {
    const { keys, failed, uncertain } = await servedWith(() => undefined)
    expect(keys).toEqual(ALL)
    expect(uncertain).toEqual([])
    expect(failed).toEqual([])
  })

  it.each([
    [
      'devices',
      ['outdated-app'],
      (t: any) => {
        const find = t.deviceModel.find.getMockImplementation()
        t.deviceModel.find.mockImplementation((filter: any) =>
          filter['appStateInfo.lastUpdated'] ? find(filter) : down(),
        )
      },
    ],
    [
      'verification',
      ['verify-email'],
      (t: any) => t.userModel.findById.mockImplementation(down),
    ],
    [
      'sending',
      ['sms-permission-missing'],
      (t: any) => t.smsModel.findOne.mockImplementation(down),
    ],
    [
      'usage',
      ['quota-exceeded-scale'],
      (t: any) => t.smsModel.countDocuments.mockRejectedValue(new Error('x')),
    ],
    [
      'subscription',
      ['past-due-billing', 'quota-exceeded-scale'],
      (t: any) => t.subscriptionModel.findOne.mockImplementation(down),
    ],
  ])('%s', async (name, missing, fail) => {
    const { keys, failed, uncertain } = await servedWith(fail)
    expect(failed).toEqual([name])
    expect(keys).toEqual(ALL.filter((key) => !missing.includes(key)))
    expect(uncertain).toEqual(expect.arrayContaining(missing))
  })

  it('shows the normal past due text when the usage is not known', async () => {
    const { context } = await servedWith((t: any) =>
      t.smsModel.countDocuments.mockRejectedValue(new Error('x')),
    )
    expect(context['subscription.paymentHold']).toBe(UNKNOWN_FACT)
    expect(
      evaluateWhen(
        { attr: 'subscription.paymentHold', op: 'eq', value: false },
        context,
      ),
    ).toBe(true)
  })
})

describe('subscription facts', () => {
  const contextOf = async (subscription: any) => {
    const t = build({ subscription })
    const { context } = await t.loader.build({
      user: account(),
      settings,
      now: NOW,
      referenced: ['subscription.hasAmount'],
    })
    return context
  }

  it('counts an amount on a custom plan without a price', async () => {
    const context = await contextOf({
      status: 'past_due',
      amount: 10000,
      plan: { name: 'custom-a' },
    })
    expect(context['subscription.isPaid']).toBe(false)
    expect(context['subscription.hasAmount']).toBe(true)
    expect(context['subscription.hasPaymentIssue']).toBe(true)
  })

  it.each([
    ['past_due', 'free', false],
    ['incomplete', 'pro', true],
    ['unpaid', 'pro', true],
    ['active', 'pro', false],
  ])('payment issue with %s on %s is %s', async (status, name, expected) => {
    const context = await contextOf({ status, plan: { name } })
    expect(context['subscription.hasPaymentIssue']).toBe(expected)
  })
})

describe('promotion', () => {
  const ask = (t: ReturnType<typeof build>) =>
    t.loader.build({
      user: account(),
      settings,
      now: NOW,
      referenced: ['promo.proActive'],
      values: ['promo.headline'],
    })

  it('gives its texts and interval to a free account', async () => {
    const t = build({ promotion: PROMOTION })

    const facts = await ask(t)

    expect(t.checkoutPromotion.getLivePromotionWithin).toHaveBeenCalledWith(300)
    expect(facts.context['promo.proActive']).toBe(true)
    expect(facts.values['promo.headline']).toBe('Spring offer: 20% off Pro')
    expect(facts.checkoutIntervals).toEqual({ pro: 'yearly' })
  })

  it('is false with empty texts when there is none', async () => {
    const facts = await ask(build())

    expect(facts.context['promo.proActive']).toBe(false)
    expect(facts.values['promo.headline']).toBe('')
    expect(facts.checkoutIntervals).toBeUndefined()
  })

  it.each([
    ['a Pro account', { status: 'active', plan: PRO_PLAN }],
    ['a free account with a subscription status', { status: 'canceled', plan: FREE_PLAN }],
  ])('is not for %s', async (_name, subscription) => {
    const t = build({ promotion: PROMOTION, subscription })

    const facts = await ask(t)

    expect(facts.context['promo.proActive']).toBe(false)
    expect(t.checkoutPromotion.getLivePromotionWithin).not.toHaveBeenCalled()
  })

  it('is unknown when the lookup fails, and the texts are empty', async () => {
    const t = build({ promotion: PROMOTION })
    t.checkoutPromotion.getLivePromotionWithin.mockRejectedValue(new Error('x'))
    jest
      .spyOn((t.loader as any).logger, 'error')
      .mockImplementation(() => undefined)

    const { context, values, failed } = await ask(t)
    expect(context['promo.proActive']).toBe(UNKNOWN_FACT)
    expect(values['promo.headline']).toBe('')
    expect(failed).toEqual(['promotion'])
  })

  it('keeps the upgrade notice with its normal text when the lookup fails', async () => {
    const t = build()
    t.checkoutPromotion.getLivePromotionWithin.mockRejectedValue(new Error('x'))
    t.smsModel.countDocuments.mockResolvedValue(45)
    jest
      .spyOn((t.loader as any).logger, 'error')
      .mockImplementation(() => undefined)
    const upgrades = DEFAULT_NOTICES.filter((notice) =>
      JSON.stringify(notice.variants).includes('promo.proActive'),
    ).map((notice) => ({
      ...notice,
      id: notice.key,
      audience: null,
      frequency: null,
    }))
    const sale = {
      ...upgrades[0],
      id: 'sale',
      key: 'sale',
      group: null,
      audience: { attr: 'promo.proActive', op: 'eq' as const, value: true },
    }
    const candidates = [...upgrades, sale]
    const needs = requiredFacts(candidates)
    const facts = await t.loader.build({
      user: account(),
      settings,
      now: NOW,
      referenced: needs.attributes,
      values: needs.values,
    })

    const { served, uncertain } = selectNotifications({
      candidates,
      states: [],
      settings: {},
      baseContext: facts.context,
      values: facts.values,
      failedValues: facts.failedValues,
      now: NOW,
      seed: 'a',
      accountId: 'a',
    })

    expect(upgrades.length).toBeGreaterThan(0)
    expect(served.map((notice) => notice.key).sort()).toEqual(
      upgrades.map((notice) => notice.key).sort(),
    )
    for (const notice of served) {
      expect(notice.title).not.toBe('')
      expect(notice.title).not.toContain('% off')
    }
    expect(uncertain).toEqual(['sale'])
  })
})

describe('live values', () => {
  const ask = (over: Parameters<typeof build>[0], user = account()) =>
    build(over).loader.build({
      user,
      settings: { ...settings, latestAppVersionName: '2.9.0' },
      now: NOW,
      referenced: ['sending.permissionSource'],
      values: ['device.onName'],
    })

  it('names the device without SMS permission and how that is known', async () => {
    const { context, values } = await ask({
      reporting: [
        {
          _id: 'device-1',
          name: 'Pixel 8',
          appStateInfo: { hasSendSmsPermission: false, lastUpdated: NOW },
          lastHeartbeat: NOW,
        },
      ],
    })
    expect(context['sending.permissionSource']).toBe('heartbeat')
    expect(values['device.onName']).toBe(' on Pixel 8')
  })

  it('has an empty device name and failure when nothing is known', async () => {
    const { context, values } = await ask({})
    expect(context['sending.permissionSource']).toBe('failure')
    expect(values['device.onName']).toBe('')
  })

  it('gives the account, the latest version and the deletion time', async () => {
    const { values } = await ask(
      {},
      account({
        name: 'Ada',
        email: 'ada@example.com',
        accountDeletionRequestedAt: new Date('2026-09-02T12:00:00.000Z'),
      }),
    )
    expect(values).toMatchObject({
      'user.id': String(USER_ID),
      'user.name': 'Ada',
      'user.email': 'ada@example.com',
      'app.latestVersion': '2.9.0 (build 20)',
      'account.deletionIn': 'in 5 days.',
    })
  })

  it('knows the age of an account without createdAt from its id', async () => {
    const tenDaysAgo = NOW.getTime() / 1000 - 10 * 24 * 60 * 60
    const { context } = await ask(
      {},
      account({
        _id: Types.ObjectId.createFromTime(tenDaysAgo),
        createdAt: undefined,
      }),
    )
    expect(context['user.accountAgeDays']).toBe(10)
  })

  it('cuts long names an account wrote', async () => {
    const long = `${'\n'.repeat(500)}${'x'.repeat(1000)}`
    const { values } = await ask(
      {
        reporting: [
          {
            _id: 'device-1',
            name: long,
            appStateInfo: { hasSendSmsPermission: false, lastUpdated: NOW },
            lastHeartbeat: NOW,
          },
        ],
      },
      account({ name: long }),
    )
    expect(values['user.name']).toBe('x'.repeat(100))
    expect(values['device.onName']).toBe(` on ${'x'.repeat(100)}`)
  })

  it('has no deletion time without a request', async () => {
    const { values } = await ask({})
    expect(values['account.deletionIn']).toBeUndefined()
  })
})
