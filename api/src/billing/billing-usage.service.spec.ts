import { Types } from 'mongoose'
import { BillingUsageService, presentUsage } from './billing-usage.service'

const usage = (overrides: Record<string, unknown> = {}) => ({
  processedSmsToday: 120,
  processedSmsLastMonth: 3410,
  monthlyPeriodStart: new Date('2026-11-28T00:00:00.000Z'),
  monthlyResetAt: new Date('2026-12-28T00:00:00.000Z'),
  dailyLimit: 1000,
  monthlyLimit: 10000,
  bulkSendLimit: 500,
  deviceLimit: 5,
  webhookLimit: 10,
  templateLimit: -1,
  paymentHold: false,
  dailyRemaining: 880,
  monthlyRemaining: 6590,
  dailyUsagePercentage: 12,
  monthlyUsagePercentage: 34,
  ...overrides,
})

// The record GET /billing/current-subscription returns for a paying account
const paid = (overrides: Record<string, unknown> = {}) => ({
  _id: new Types.ObjectId(),
  user: new Types.ObjectId(),
  plan: {
    _id: new Types.ObjectId(),
    name: 'pro',
    dailyLimit: 1000,
    monthlyLimit: 10000,
    polarProductId: 'prod_secret',
    polarMonthlyProductId: 'prod_monthly_secret',
  },
  polarSubscriptionId: 'sub_secret',
  polarCustomerId: 'cus_secret',
  polarProductId: 'prod_secret',
  discountId: 'disc_secret',
  churnCause: 'customer',
  customDailyLimit: 1000,
  pastDueAt: null,
  status: 'active',
  isActive: true,
  amount: 999,
  currency: 'USD',
  recurringInterval: 'month',
  cancelAtPeriodEnd: false,
  currentPeriodStart: new Date('2026-11-28T00:00:00.000Z'),
  currentPeriodEnd: new Date('2026-12-28T00:00:00.000Z'),
  subscriptionStartDate: new Date('2026-10-28T00:00:00.000Z'),
  usage: usage(),
  ...overrides,
})

const free = () => ({
  plan: { name: 'free', dailyLimit: 50, monthlyLimit: 300, bulkSendLimit: 50 },
  isActive: true,
  usage: usage({
    processedSmsToday: 3,
    processedSmsLastMonth: 40,
    dailyLimit: 50,
    monthlyLimit: 300,
    bulkSendLimit: 50,
    deviceLimit: 1,
    webhookLimit: 5,
    templateLimit: 1,
  }),
})

const counts = { devices: 2, webhooks: 1, templates: 3 }

const keysDeep = (value: unknown, prefix = ''): string[] =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? Object.entries(value).flatMap(([key, inner]) => [
        `${prefix}${key}`,
        ...keysDeep(inner, `${prefix}${key}.`),
      ])
    : []

describe('presentUsage', () => {
  it('returns the fixed field list and nothing of the subscription record', () => {
    const body = presentUsage(paid() as any, counts)
    expect(keysDeep(body).sort()).toEqual(
      [
        'plan',
        'plan.name',
        'plan.interval',
        'plan.price',
        'plan.price.amount',
        'plan.price.currency',
        'status',
        'renewsAt',
        'endsAt',
        'paymentHold',
        'messages',
        'messages.today',
        'messages.today.used',
        'messages.today.limit',
        'messages.today.remaining',
        'messages.period',
        'messages.period.used',
        'messages.period.limit',
        'messages.period.remaining',
        'messages.period.startedAt',
        'messages.period.resetsAt',
        'bulkSendLimit',
        'devices',
        'devices.used',
        'devices.limit',
        'webhooks',
        'webhooks.used',
        'webhooks.limit',
        'templates',
        'templates.used',
        'templates.limit',
      ].sort(),
    )
    expect(JSON.stringify(body)).not.toMatch(
      /secret|polar|discount|churn|_id|customer/i,
    )
  })

  it('shows a paid plan', () => {
    expect(presentUsage(paid() as any, counts)).toEqual({
      plan: {
        name: 'pro',
        interval: 'monthly',
        price: { amount: 999, currency: 'usd' },
      },
      status: 'active',
      renewsAt: '2026-12-28T00:00:00.000Z',
      endsAt: null,
      paymentHold: false,
      messages: {
        today: { used: 120, limit: 1000, remaining: 880 },
        period: {
          used: 3410,
          limit: 10000,
          remaining: 6590,
          startedAt: '2026-11-28T00:00:00.000Z',
          resetsAt: '2026-12-28T00:00:00.000Z',
        },
      },
      bulkSendLimit: 500,
      devices: { used: 2, limit: 5 },
      webhooks: { used: 1, limit: 10 },
      templates: { used: 3, limit: -1 },
    })
  })

  it('shows the free plan as active, with no interval, price or dates', () => {
    const body = presentUsage(free() as any, {
      devices: 1,
      webhooks: 0,
      templates: 1,
    })
    expect(body.plan).toEqual({ name: 'free', interval: null, price: null })
    expect(body.templates).toEqual({ used: 1, limit: 1 })
    expect(body.status).toBe('active')
    expect(body.renewsAt).toBeNull()
    expect(body.endsAt).toBeNull()
    expect(body.messages.today).toEqual({ used: 3, limit: 50, remaining: 47 })
    expect(body.devices).toEqual({ used: 1, limit: 1 })
    expect(body.webhooks).toEqual({ used: 0, limit: 5 })
  })

  it('moves the period end to endsAt when the plan is set to cancel', () => {
    const body = presentUsage(paid({ cancelAtPeriodEnd: true }) as any, counts)
    expect(body.renewsAt).toBeNull()
    expect(body.endsAt).toBe('2026-12-28T00:00:00.000Z')
  })

  it('keeps -1 as unlimited and never shows a negative remainder', () => {
    const body = presentUsage(
      paid({
        recurringInterval: 'year',
        usage: usage({
          dailyLimit: -1,
          monthlyLimit: 10000,
          processedSmsLastMonth: 10500,
          bulkSendLimit: -1,
          deviceLimit: -1,
          webhookLimit: -1,
        }),
      }) as any,
      counts,
    )
    expect(body.plan.interval).toBe('yearly')
    expect(body.messages.today).toEqual({ used: 120, limit: -1, remaining: -1 })
    expect(body.messages.period.remaining).toBe(0)
    expect(body.bulkSendLimit).toBe(-1)
    expect(body.devices.limit).toBe(-1)
    expect(body.webhooks.limit).toBe(-1)
  })

  it('names a plan made for one account custom', () => {
    const body = presentUsage(
      paid({
        plan: { name: 'custom-acme-2026' },
        amount: undefined,
        currency: undefined,
      }) as any,
      counts,
    )
    expect(body.plan).toEqual({
      name: 'custom',
      interval: 'monthly',
      price: null,
    })
  })

  it('shows the end date of a cancelling plan without a billing period', () => {
    const body = presentUsage(
      paid({
        cancelAtPeriodEnd: true,
        currentPeriodEnd: undefined,
        subscriptionEndDate: new Date('2027-01-15T00:00:00.000Z'),
      }) as any,
      counts,
    )
    expect(body.renewsAt).toBeNull()
    expect(body.endsAt).toBe('2027-01-15T00:00:00.000Z')
  })

  it('shows the end date of a plan granted without a billing period', () => {
    const body = presentUsage(
      paid({
        plan: { name: 'custom-manual' },
        recurringInterval: undefined,
        currentPeriodEnd: undefined,
        subscriptionEndDate: new Date('2027-01-15T00:00:00.000Z'),
      }) as any,
      counts,
    )
    expect(body.renewsAt).toBeNull()
    expect(body.endsAt).toBe('2027-01-15T00:00:00.000Z')
    expect(body.plan.interval).toBeNull()
  })

  it('reports a payment hold and the subscription status', () => {
    const body = presentUsage(
      paid({ status: 'past_due', usage: usage({ paymentHold: true }) }) as any,
      counts,
    )
    expect(body.status).toBe('past_due')
    expect(body.paymentHold).toBe(true)
  })
})

describe('BillingUsageService', () => {
  it('counts enabled devices, webhooks that are not deleted and templates', async () => {
    const user = { _id: new Types.ObjectId() }
    const billingService = {
      getCurrentSubscription: jest.fn().mockResolvedValue(paid()),
    }
    const deviceModel = { countDocuments: jest.fn().mockResolvedValue(3) }
    const webhookModel = { countDocuments: jest.fn().mockResolvedValue(2) }
    const templateModel = { countDocuments: jest.fn().mockResolvedValue(4) }
    const service = new BillingUsageService(
      billingService as any,
      deviceModel as any,
      webhookModel as any,
      templateModel as any,
    )

    const body = await service.getUsage(user)

    expect(billingService.getCurrentSubscription).toHaveBeenCalledWith(user)
    expect(deviceModel.countDocuments).toHaveBeenCalledWith({
      user: user._id,
      enabled: true,
    })
    expect(webhookModel.countDocuments).toHaveBeenCalledWith({
      user: user._id,
      deletedAt: null,
    })
    expect(body.devices).toEqual({ used: 3, limit: 5 })
    expect(body.webhooks).toEqual({ used: 2, limit: 10 })
    expect(templateModel.countDocuments).toHaveBeenCalledWith({
      user: user._id,
    })
    expect(body.templates).toEqual({ used: 4, limit: -1 })
    expect(JSON.stringify(body)).not.toContain('sub_secret')
  })
})
