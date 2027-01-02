import { Types } from 'mongoose'
import { BillingService, PolarSubscriptionSync } from './billing.service'
import { decideSync, snapshotHasEnded } from './polar-subscription-sync'

// A small in-memory stand-in for the subscriptions collection, enough for the
// queries switchPlan runs, so event sequences can be replayed against it. It
// enforces the unique { polarSubscriptionId, plan } index like Mongo does.

type Row = Record<string, any>

const same = (a: unknown, b: unknown) => String(a) === String(b)

const isMissing = (value: unknown) => value === null || value === undefined

function matches(row: Row, query: Row): boolean {
  return Object.entries(query).every(([field, condition]) => {
    if (field === '$or') return condition.some((branch: Row) => matches(row, branch))
    const value = row[field]
    if (condition === null) return isMissing(value)
    if (
      condition &&
      typeof condition === 'object' &&
      !(condition instanceof Types.ObjectId) &&
      !(condition instanceof Date)
    ) {
      if ('$ne' in condition) return !same(value, condition.$ne)
      if ('$lte' in condition) return !isMissing(value) && value <= condition.$lte
      if ('$lt' in condition) return !isMissing(value) && value < condition.$lt
      if ('$in' in condition) {
        return condition.$in.some((x: unknown) =>
          x === null ? isMissing(value) : same(value, x),
        )
      }
      if ('$nin' in condition) {
        return !condition.$nin.some((x: unknown) =>
          x === null ? isMissing(value) : same(value, x),
        )
      }
      throw new Error(`fake model: unsupported condition on ${field}`)
    }
    return !isMissing(value) && same(value, condition)
  })
}

function apply(row: Row, update: Row) {
  Object.assign(row, update.$set ?? {})
  for (const [field, value] of Object.entries(update.$max ?? {})) {
    if (isMissing(row[field]) || (value as any) > row[field]) row[field] = value
  }
  for (const field of Object.keys(update.$unset ?? {})) delete row[field]
}

class FakeSubscriptionModel {
  rows: Row[] = []

  constructor(private plans: Row[] = []) {}

  seed(...rows: Row[]) {
    for (const row of rows) this.rows.push({ _id: new Types.ObjectId(), ...row })
    return this
  }

  private checkUnique(candidate: Row) {
    if (typeof candidate.polarSubscriptionId !== 'string') return
    const clash = this.rows.find(
      (row) =>
        row !== candidate &&
        row.polarSubscriptionId === candidate.polarSubscriptionId &&
        same(row.plan, candidate.plan),
    )
    if (clash) {
      throw Object.assign(new Error('E11000 duplicate key'), {
        code: 11000,
        keyPattern: { polarSubscriptionId: 1, plan: 1 },
      })
    }
  }

  findOne(query: Row) {
    const row = this.rows.find((r) => matches(r, query))
    return {
      populate: async () =>
        row ? { ...row, plan: this.plans.find((plan) => same(plan._id, row.plan)) } : null,
    }
  }

  async find(query: Row) {
    return this.rows.filter((row) => matches(row, query)).map((row) => ({ ...row }))
  }

  async findOneAndUpdate(query: Row, update: Row, options: Row = {}) {
    let row = this.rows.find((r) => matches(r, query))
    if (!row) {
      if (!options.upsert) return null
      row = { _id: new Types.ObjectId() }
      for (const [field, value] of Object.entries(query)) {
        if (value === null || typeof value !== 'object' || value instanceof Types.ObjectId) {
          if (value !== null) row[field] = value
        }
      }
      apply(row, update)
      this.checkUnique(row)
      this.rows.push(row)
      return { ...row }
    }
    const before = { ...row }
    apply(row, update)
    try {
      this.checkUnique(row)
    } catch (error) {
      Object.keys(row).forEach((key) => delete row[key])
      Object.assign(row, before)
      throw error
    }
    return { ...(options.returnDocument === 'after' ? row : before) }
  }

  async updateMany(query: Row, update: Row) {
    const hits = this.rows.filter((row) => matches(row, query))
    hits.forEach((row) => apply(row, update))
    return { modifiedCount: hits.length }
  }

  active(user: unknown) {
    return this.rows.filter((row) => row.isActive && same(row.user, user))
  }
}

const t = (iso: string) => new Date(iso)
const now = new Date()
const past = (days: number) => new Date(now.getTime() - days * 86400000)

describe('decideSync', () => {
  const row = (fields: Record<string, any> = {}) => ({ plan: 'pro', isActive: true, ...fields })

  it.each([
    ['a revoke, whatever the status', { revoked: true, status: 'past_due' }],
    ['a canceled status', { status: 'canceled' }],
    ['an expired incomplete status', { status: 'incomplete_expired' }],
    ['an end time that passed', { status: 'active', endedAt: past(1) }],
  ])('ends on %s', (_label, snapshot) => {
    expect(decideSync({ snapshot, rows: [row()], now }).action).toBe('end')
  })

  it.each([
    ['active', { status: 'active' }],
    ['past due, while Polar retries the card', { status: 'past_due' }],
    ['trialing', { status: 'trialing' }],
    ['unpaid, while the card can still be fixed', { status: 'unpaid' }],
    ['scheduled to cancel', { status: 'active', endedAt: null }],
  ])('keeps access when %s', (_label, snapshot) => {
    expect(snapshotHasEnded(snapshot, now)).toBe(false)
  })

  it('never revives an ended subscription', () => {
    for (const ended of [row({ polarEndedAt: past(1), isActive: false }), row({ status: 'canceled' })]) {
      expect(decideSync({ snapshot: { status: 'active' }, rows: [ended], now })).toEqual({
        action: 'ignore',
        reason: 'ended',
      })
    }
  })

  it('ignores an event older than the newest one applied', () => {
    const rows = [row({ polarEventAt: t('2031-10-04T10:00:00Z') })]
    expect(
      decideSync({ snapshot: { status: 'active', modifiedAt: t('2031-10-04T09:59:59Z') }, rows, now }),
    ).toEqual({ action: 'ignore', reason: 'stale' })
    expect(
      decideSync({ snapshot: { status: 'active', modifiedAt: t('2031-10-04T10:00:00Z') }, rows, now }).action,
    ).toBe('activate')
  })

  it('never lets an event without a time override one that has one', () => {
    const rows = [row({ polarEventAt: t('2031-10-04T10:00:00Z') })]
    expect(decideSync({ snapshot: { status: 'active', modifiedAt: null }, rows, now })).toEqual({
      action: 'ignore',
      reason: 'stale',
    })
    expect(decideSync({ snapshot: { status: 'active' }, rows: [row()], now }).action).toBe('activate')
    expect(decideSync({ snapshot: { status: 'canceled' }, rows, now }).action).toBe('end')
  })

  it('keeps the plan of a row that already holds the product', () => {
    const rows = [row({ plan: 'custom0', polarProductId: 'prod_pro_y' })]
    expect(decideSync({ snapshot: { status: 'active', productId: 'prod_pro_y' }, rows, now })).toEqual({
      action: 'activate',
      keepPlan: 'custom0',
    })
    expect(decideSync({ snapshot: { status: 'active', productId: 'prod_scale_y' }, rows, now })).toEqual({
      action: 'activate',
    })
  })
})

describe('BillingService.switchPlan - Polar event sequences', () => {
  const userId = '507f1f77bcf86cd799439011'
  const plans = [
    { _id: new Types.ObjectId(), name: 'pro', polarMonthlyProductId: 'prod_pro_m', polarYearlyProductId: 'prod_pro_y' },
    { _id: new Types.ObjectId(), name: 'scale', polarMonthlyProductId: 'prod_scale_m', polarYearlyProductId: 'prod_scale_y' },
    { _id: new Types.ObjectId(), name: 'custom0' },
    { _id: new Types.ObjectId(), name: 'free' },
  ]
  const plan = (name: string) => plans.find((p) => p.name === name)!
  const planModel = {
    findOne: jest.fn(async (query: any) => {
      if (query.name) return plans.find((p) => p.name === query.name) ?? null
      const product = query.$or?.[0]?.polarMonthlyProductId
      return plans.find((p) => p.polarMonthlyProductId === product || p.polarYearlyProductId === product) ?? null
    }),
  }
  let subs: FakeSubscriptionModel
  let service: BillingService

  const event = (fields: Partial<PolarSubscriptionSync> = {}): PolarSubscriptionSync => ({
    userId,
    newPlanPolarProductId: 'prod_pro_m',
    status: 'active',
    amount: 1499,
    currency: 'usd',
    recurringInterval: 'month',
    polarSubscriptionId: 'sub_A',
    polarCustomerId: 'cus_1',
    cancelAtPeriodEnd: false,
    subscriptionStartDate: t('2031-08-13T04:12:41Z'),
    currentPeriodStart: t('2031-09-13T04:12:41Z'),
    currentPeriodEnd: t('2031-10-13T04:12:41Z'),
    modifiedAt: t('2031-09-13T06:37:00Z'),
    ...fields,
  })
  const revoked = (fields: Partial<PolarSubscriptionSync> = {}) =>
    event({ status: 'canceled', endedAt: t('2031-10-04T09:41:17Z'), modifiedAt: t('2031-10-04T09:41:18Z'), revoked: true, ...fields })
  const activeRows = () => subs.active(userId)
  const rowsOf = (id: string) => subs.rows.filter((r) => r.polarSubscriptionId === id)

  beforeEach(() => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined)
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    jest.spyOn(console, 'error').mockImplementation(() => undefined)
    subs = new FakeSubscriptionModel(plans)
    service = new BillingService(
      planModel as any,
      subs as any,
      { findById: jest.fn().mockResolvedValue(null) } as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      { markMilestone: jest.fn().mockResolvedValue(false) } as any,
      { purchase: jest.fn() } as any,
      {} as any,
      { getLivePromotion: async () => null } as any,
      {} as any,
    )
  })

  afterEach(() => jest.restoreAllMocks())

  it('creates one active row from created, active and updated in any order', async () => {
    await service.switchPlan(event({ modifiedAt: t('2031-08-13T06:36:05Z') }))
    await service.switchPlan(event({ modifiedAt: t('2031-08-13T06:36:03Z') }))
    await service.switchPlan(event({ modifiedAt: t('2031-08-13T06:36:04Z') }))

    expect(subs.rows).toHaveLength(1)
    expect(activeRows()).toHaveLength(1)
    expect(subs.rows[0]).toMatchObject({ polarProductId: 'prod_pro_m', polarEventAt: t('2031-08-13T06:36:05Z') })
  })

  it('stores the discount of the subscription and clears it when removed', async () => {
    await service.switchPlan(event({ discountId: 'disc_test_1' }))
    expect(subs.rows[0].discountId).toBe('disc_test_1')

    await service.switchPlan(event({ discountId: null, modifiedAt: t('2031-09-14T00:00:00Z') }))
    expect(subs.rows[0].discountId).toBeNull()
  })

  it('keeps one row when the same events race each other', async () => {
    await Promise.all([service.switchPlan(event()), service.switchPlan(event()), service.switchPlan(event())])

    expect(subs.rows).toHaveLength(1)
    expect(activeRows()).toHaveLength(1)
  })

  it('stays ended when a canceled update arrives after the revoke', async () => {
    await service.switchPlan(event())
    await service.switchPlan(revoked())
    await service.switchPlan(event({ status: 'canceled', endedAt: t('2031-10-04T09:41:17Z'), modifiedAt: t('2031-10-04T09:41:52Z') }))

    expect(activeRows()).toHaveLength(0)
    expect(subs.rows[0]).toMatchObject({ status: 'canceled', polarEndedAt: t('2031-10-04T09:41:17Z'), subscriptionEndDate: t('2031-10-04T09:41:17Z') })
  })

  it('stays ended when an older active update arrives after the revoke', async () => {
    await service.switchPlan(event())
    await service.switchPlan(revoked())
    await service.switchPlan(event({ status: 'past_due', modifiedAt: t('2031-10-04T10:05:00Z') }))

    expect(activeRows()).toHaveLength(0)
  })

  it('ends on an update that carries the end before the revoke arrives', async () => {
    await service.switchPlan(event())
    await service.switchPlan(event({ status: 'canceled', endedAt: t('2031-10-04T09:41:17Z'), modifiedAt: t('2031-10-04T09:41:18Z') }))

    expect(activeRows()).toHaveLength(0)
  })

  it('keeps access while past due', async () => {
    await service.switchPlan(event())
    await service.switchPlan(event({ status: 'past_due', modifiedAt: t('2031-09-13T06:37:25Z') }))

    expect(activeRows()).toHaveLength(1)
    expect(activeRows()[0].status).toBe('past_due')
  })

  it('keeps access until a scheduled cancellation ends, and clears it on uncancel', async () => {
    await service.switchPlan(event())
    subs.rows[0].churnCause = 'customer'
    await service.switchPlan(event({ cancelAtPeriodEnd: true, endsAt: t('2031-10-13T04:12:41Z'), modifiedAt: t('2031-09-20T00:00:00Z') }))
    expect(activeRows()[0]).toMatchObject({ cancelAtPeriodEnd: true, subscriptionEndDate: t('2031-10-13T04:12:41Z'), churnCause: 'customer' })

    await service.switchPlan(event({ cancelAtPeriodEnd: false, modifiedAt: t('2031-09-21T00:00:00Z') }))
    expect(activeRows()[0]).toMatchObject({ cancelAtPeriodEnd: false, subscriptionEndDate: null })
    expect(activeRows()[0].churnCause).toBeUndefined()
  })

  it('moves Pro to Scale on the same subscription and keeps the Pro row as history', async () => {
    await service.switchPlan(event())
    await service.switchPlan(event({ newPlanPolarProductId: 'prod_scale_m', modifiedAt: t('2031-09-20T00:00:00Z') }))

    expect(activeRows()).toHaveLength(1)
    expect(String(activeRows()[0].plan)).toBe(String(plan('scale')._id))
    expect(activeRows()[0].status).toBe('active')
    expect(rowsOf('sub_A')).toHaveLength(2)
    // The subscription start, and so the billing period, does not move.
    expect(activeRows()[0].subscriptionStartDate).toEqual(t('2031-08-13T04:12:41Z'))
  })

  it('marks the row a plan change leaves behind as replaced', async () => {
    await service.switchPlan(event())
    await service.switchPlan(event({ newPlanPolarProductId: 'prod_scale_m', modifiedAt: t('2031-09-20T00:00:00Z') }))

    const pro = rowsOf('sub_A').find((r) => same(r.plan, plan('pro')._id))
    expect(pro).toMatchObject({ isActive: false, status: 'replaced' })
    expect(pro.subscriptionEndDate).toBeInstanceOf(Date)
  })

  it('keeps the replaced status on history when the subscription ends', async () => {
    await service.switchPlan(event())
    await service.switchPlan(event({ newPlanPolarProductId: 'prod_scale_m', modifiedAt: t('2031-09-20T00:00:00Z') }))
    await service.switchPlan(revoked({ newPlanPolarProductId: 'prod_scale_m' }))

    const status = (name: string) => rowsOf('sub_A').find((r) => same(r.plan, plan(name)._id)).status
    expect(status('pro')).toBe('replaced')
    expect(status('scale')).toBe('canceled')
    expect(rowsOf('sub_A').every((r) => r.polarEndedAt)).toBe(true)
  })

  it('clears the end cause of a row a plan change replaces', async () => {
    await service.switchPlan(event({ cancelAtPeriodEnd: true }))
    subs.rows[0].churnCause = 'customer'
    await service.switchPlan(event({ newPlanPolarProductId: 'prod_scale_m', modifiedAt: t('2031-09-20T00:00:00Z') }))

    expect(rowsOf('sub_A').find((r) => !r.isActive).churnCause).toBeUndefined()
  })

  it('keeps the newer plan when an older event of the same subscription races it', async () => {
    await service.switchPlan(event())
    const stale = await subs.find({ polarSubscriptionId: 'sub_A' })
    await service.switchPlan(event({ newPlanPolarProductId: 'prod_scale_m', modifiedAt: t('2031-09-20T00:00:00Z') }))
    jest.spyOn(subs, 'find').mockResolvedValueOnce(stale)

    await service.switchPlan(event({ modifiedAt: t('2031-09-19T00:00:00Z') }))

    expect(activeRows()).toHaveLength(1)
    expect(String(activeRows()[0].plan)).toBe(String(plan('scale')._id))
    expect(rowsOf('sub_A').find((r) => same(r.plan, plan('pro')._id)).status).toBe('replaced')
  })

  it('keeps the newer plan when an older event passed its checks before the newer one wrote', async () => {
    await service.switchPlan(event())
    const stale = await subs.find({ polarSubscriptionId: 'sub_A' })
    await service.switchPlan(event({ newPlanPolarProductId: 'prod_scale_m', modifiedAt: t('2031-09-20T00:00:00Z') }))
    jest.spyOn(subs, 'find').mockResolvedValueOnce(stale).mockResolvedValueOnce(stale)

    await service.switchPlan(event({ modifiedAt: t('2031-09-19T00:00:00Z') }))

    expect(activeRows()).toHaveLength(1)
    expect(String(activeRows()[0].plan)).toBe(String(plan('scale')._id))
    expect(rowsOf('sub_A').find((r) => same(r.plan, plan('pro')._id))).toMatchObject({ status: 'replaced', subscriptionEndDate: expect.any(Date) })
  })

  it('keeps the row of this event when two live rows have no event time', async () => {
    subs.seed({ user: new Types.ObjectId(userId), plan: plan('pro')._id, isActive: true, status: 'active', polarSubscriptionId: 'sub_A', polarProductId: 'prod_pro_m' })
    // A concurrent writer reactivates the Pro row right after the history step.
    jest.spyOn(subs, 'updateMany').mockResolvedValueOnce({ modifiedCount: 0 })

    await service.switchPlan(event({ newPlanPolarProductId: 'prod_scale_m', modifiedAt: null }))

    expect(activeRows()).toHaveLength(1)
    expect(String(activeRows()[0].plan)).toBe(String(plan('scale')._id))
  })

  it('marks the old plan replaced on a plan change of an outranked subscription', async () => {
    await service.switchPlan(event({ polarSubscriptionId: 'sub_new', newPlanPolarProductId: 'prod_scale_m', subscriptionStartDate: t('2031-06-13T00:00:00Z') }))
    await service.switchPlan(event({ polarSubscriptionId: 'sub_old', subscriptionStartDate: t('2030-02-15T00:00:00Z') }))
    await service.switchPlan(event({ polarSubscriptionId: 'sub_old', newPlanPolarProductId: 'prod_scale_y', subscriptionStartDate: t('2030-02-15T00:00:00Z'), modifiedAt: t('2031-09-20T00:00:00Z') }))

    expect(activeRows()[0].polarSubscriptionId).toBe('sub_new')
    const old = (name: string) => rowsOf('sub_old').find((r) => same(r.plan, plan(name)._id))
    expect(old('pro')).toMatchObject({ isActive: false, status: 'replaced' })
    expect(old('scale')).toMatchObject({ isActive: false, status: 'active' })
  })

  it('marks a row set outside Polar as replaced by a purchase', async () => {
    subs.seed({ user: new Types.ObjectId(userId), plan: plan('custom0')._id, isActive: true, status: 'active' })

    await service.switchPlan(event())

    expect(subs.rows.find((r) => !r.polarSubscriptionId)).toMatchObject({ isActive: false, status: 'replaced' })
  })

  it('hands over to the current plan of the other subscription, not to its replaced row', async () => {
    const old = { polarSubscriptionId: 'sub_old', subscriptionStartDate: t('2030-02-15T00:00:00Z'), modifiedAt: null }
    await service.switchPlan(event(old))
    await service.switchPlan(event({ ...old, newPlanPolarProductId: 'prod_scale_m' }))
    await service.switchPlan(event({ polarSubscriptionId: 'sub_new', subscriptionStartDate: t('2031-06-13T00:00:00Z') }))
    await service.switchPlan(revoked({ polarSubscriptionId: 'sub_new' }))

    expect(activeRows()).toHaveLength(1)
    expect(activeRows()[0].polarSubscriptionId).toBe('sub_old')
    expect(String(activeRows()[0].plan)).toBe(String(plan('scale')._id))
  })

  it('ignores a late event that still carries the old product', async () => {
    await service.switchPlan(event())
    await service.switchPlan(event({ newPlanPolarProductId: 'prod_scale_m', modifiedAt: t('2031-09-20T00:00:00Z') }))
    await service.switchPlan(event({ modifiedAt: t('2031-09-19T23:59:00Z') }))

    expect(String(activeRows()[0].plan)).toBe(String(plan('scale')._id))
  })

  it('moves back from Scale to Pro on the existing Pro row', async () => {
    await service.switchPlan(event())
    await service.switchPlan(event({ newPlanPolarProductId: 'prod_scale_m', modifiedAt: t('2031-09-20T00:00:00Z') }))
    await service.switchPlan(event({ modifiedAt: t('2031-09-25T00:00:00Z') }))

    expect(rowsOf('sub_A')).toHaveLength(2)
    expect(String(activeRows()[0].plan)).toBe(String(plan('pro')._id))
    expect(activeRows()[0]).toMatchObject({ status: 'active', subscriptionEndDate: null })
    expect(rowsOf('sub_A').find((r) => !r.isActive).status).toBe('replaced')
  })

  it('changes monthly to yearly on the same row', async () => {
    await service.switchPlan(event())
    await service.switchPlan(event({ newPlanPolarProductId: 'prod_pro_y', recurringInterval: 'year', amount: 14999, modifiedAt: t('2031-09-20T00:00:00Z') }))

    expect(subs.rows).toHaveLength(1)
    expect(activeRows()[0]).toMatchObject({ recurringInterval: 'year', polarProductId: 'prod_pro_y', amount: 14999 })
  })

  it('changes monthly Pro to yearly Scale', async () => {
    await service.switchPlan(event())
    await service.switchPlan(event({ newPlanPolarProductId: 'prod_scale_y', recurringInterval: 'year', modifiedAt: t('2031-09-20T00:00:00Z') }))

    expect(activeRows()).toHaveLength(1)
    expect(activeRows()[0]).toMatchObject({ recurringInterval: 'year', polarProductId: 'prod_scale_y' })
    expect(String(activeRows()[0].plan)).toBe(String(plan('scale')._id))
  })

  it('gives a new purchase its own row that late events of the old one cannot touch', async () => {
    await service.switchPlan(event())
    await service.switchPlan(revoked())
    await service.switchPlan(event({ polarSubscriptionId: 'sub_B', subscriptionStartDate: t('2031-10-05T00:00:00Z'), modifiedAt: t('2031-10-05T00:00:01Z') }))
    await service.switchPlan(event({ status: 'canceled', modifiedAt: t('2031-10-04T09:41:52Z') }))
    await service.switchPlan(revoked())

    expect(activeRows()).toHaveLength(1)
    expect(activeRows()[0].polarSubscriptionId).toBe('sub_B')
  })

  it('records an end that arrives before the start, so the start cannot revive it', async () => {
    await service.switchPlan(revoked())
    await service.switchPlan(event({ modifiedAt: t('2031-08-13T06:36:05Z') }))

    expect(activeRows()).toHaveLength(0)
    expect(rowsOf('sub_A')).toHaveLength(1)
    expect(rowsOf('sub_A')[0]).toMatchObject({ isActive: false, polarEndedAt: t('2031-10-04T09:41:17Z') })
  })

  it('ends a row stored before ids were kept, and links it', async () => {
    subs.seed({ user: new Types.ObjectId(userId), plan: plan('pro')._id, isActive: true, status: 'active', subscriptionStartDate: t('2031-08-13T04:13:05Z') })

    await service.switchPlan(revoked())

    expect(activeRows()).toHaveLength(0)
    expect(subs.rows).toHaveLength(1)
    expect(subs.rows[0]).toMatchObject({ polarSubscriptionId: 'sub_A', polarEndedAt: t('2031-10-04T09:41:17Z') })
  })

  it('replaces a plan set by hand when the user buys one', async () => {
    subs.seed({ user: new Types.ObjectId(userId), plan: plan('custom0')._id, isActive: true, assignedBy: 'admin@example.com' })

    await service.switchPlan(event())

    expect(activeRows()).toHaveLength(1)
    expect(activeRows()[0].polarSubscriptionId).toBe('sub_A')
  })

  it('keeps a plan an admin set on a Polar subscription through renewals', async () => {
    subs.seed({ user: new Types.ObjectId(userId), plan: plan('custom0')._id, isActive: true, status: 'active', polarSubscriptionId: 'sub_A', polarProductId: 'prod_pro_y' })

    await service.switchPlan(event({ newPlanPolarProductId: 'prod_pro_y', recurringInterval: 'year', currentPeriodEnd: t('2032-12-25T00:00:00Z') }))

    expect(activeRows()).toHaveLength(1)
    expect(String(activeRows()[0].plan)).toBe(String(plan('custom0')._id))
    expect(activeRows()[0].currentPeriodEnd).toEqual(t('2032-12-25T00:00:00Z'))
  })

  it('drops the hand-set plan when the user changes product', async () => {
    subs.seed({ user: new Types.ObjectId(userId), plan: plan('custom0')._id, isActive: true, status: 'active', polarSubscriptionId: 'sub_A', polarProductId: 'prod_pro_y' })

    await service.switchPlan(event({ newPlanPolarProductId: 'prod_scale_y' }))

    expect(String(activeRows()[0].plan)).toBe(String(plan('scale')._id))
  })

  it('ends a hand-set plan when its Polar subscription ends', async () => {
    subs.seed({ user: new Types.ObjectId(userId), plan: plan('custom0')._id, isActive: true, status: 'active', polarSubscriptionId: 'sub_A', polarProductId: 'prod_pro_y' })

    await service.switchPlan(revoked({ newPlanPolarProductId: 'prod_pro_y' }))

    expect(activeRows()).toHaveLength(0)
  })

  it('lets the newest of two live subscriptions win, whichever renews', async () => {
    await service.switchPlan(event({ polarSubscriptionId: 'sub_new', newPlanPolarProductId: 'prod_scale_m', subscriptionStartDate: t('2031-06-13T00:00:00Z') }))
    await service.switchPlan(event({ polarSubscriptionId: 'sub_old', subscriptionStartDate: t('2030-02-15T00:00:00Z') }))

    expect(activeRows()).toHaveLength(1)
    expect(activeRows()[0].polarSubscriptionId).toBe('sub_new')
    // Polar still bills the older one, so it keeps the Polar status.
    expect(rowsOf('sub_old')[0]).toMatchObject({ isActive: false, status: 'active' })
  })

  it('finds the user from the stored row when the event has none', async () => {
    await service.switchPlan(event())
    await service.switchPlan(revoked({ userId: undefined }))

    expect(activeRows()).toHaveLength(0)
  })

  it('rejects an event it cannot place', async () => {
    await expect(service.switchPlan(event({ userId: undefined }))).rejects.toThrow('No user')
    await expect(service.switchPlan(event({ newPlanPolarProductId: 'prod_unknown' }))).rejects.toThrow('Plan not found')
  })

  it('still ends a subscription whose product is unknown', async () => {
    await service.switchPlan(event())
    await service.switchPlan(revoked({ newPlanPolarProductId: 'prod_retired' }))

    expect(activeRows()).toHaveLength(0)
  })

  it('ignores a late event without a time and keeps the newest one recorded', async () => {
    await service.switchPlan(event())
    await service.switchPlan(event({ newPlanPolarProductId: 'prod_scale_m', modifiedAt: t('2031-09-20T00:00:00Z') }))
    await service.switchPlan(event({ modifiedAt: null }))
    await service.switchPlan(event({ modifiedAt: undefined }))

    expect(String(activeRows()[0].plan)).toBe(String(plan('scale')._id))
    expect(subs.rows.every((r) => r.polarEventAt instanceof Date)).toBe(true)
  })

  it('hands over to the other live subscription when the active one ends', async () => {
    await service.switchPlan(event({ polarSubscriptionId: 'sub_old', subscriptionStartDate: t('2030-02-15T00:00:00Z') }))
    await service.switchPlan(event({ polarSubscriptionId: 'sub_new', newPlanPolarProductId: 'prod_scale_m', subscriptionStartDate: t('2031-06-13T00:00:00Z') }))
    expect(activeRows()[0].polarSubscriptionId).toBe('sub_new')

    await service.switchPlan(revoked({ polarSubscriptionId: 'sub_new', newPlanPolarProductId: 'prod_scale_m' }))

    expect(activeRows()).toHaveLength(1)
    expect(activeRows()[0].polarSubscriptionId).toBe('sub_old')
  })

  it('does not hand over to an ended, hand-set or legacy history row', async () => {
    subs.seed({ user: new Types.ObjectId(userId), plan: plan('custom0')._id, isActive: false, assignedBy: 'admin@example.com' })
    subs.seed({ user: new Types.ObjectId(userId), plan: plan('custom0')._id, isActive: false, status: 'active', polarSubscriptionId: 'sub_history' })
    subs.seed({ user: new Types.ObjectId(userId), plan: plan('pro')._id, isActive: false, status: 'canceled', polarSubscriptionId: 'sub_gone' })
    await service.switchPlan(event())
    await service.switchPlan(revoked())

    expect(activeRows()).toHaveLength(0)
  })

  it('does not take a live row without an id for an unrelated old purchase', async () => {
    subs.seed({ user: new Types.ObjectId(userId), plan: plan('pro')._id, isActive: true, status: 'active', subscriptionStartDate: t('2031-03-01T00:00:00Z') })

    await service.switchPlan(revoked({ polarSubscriptionId: 'sub_old' }))

    expect(activeRows()).toHaveLength(1)
    expect(activeRows()[0].polarSubscriptionId).toBeUndefined()
    expect(rowsOf('sub_old')[0]).toMatchObject({ isActive: false })
  })

  it('records the end cause on the current row, not on plan change history', async () => {
    await service.switchPlan(event())
    await service.switchPlan(event({ newPlanPolarProductId: 'prod_scale_m', modifiedAt: t('2031-09-20T00:00:00Z') }))
    await service.switchPlan(revoked())
    await service.recordChurnCause({ polarSubscriptionId: 'sub_A', churnCause: 'payment_failed' })

    const withCause = rowsOf('sub_A').filter((r) => r.churnCause)
    expect(withCause).toHaveLength(1)
    expect(String(withCause[0].plan)).toBe(String(plan('scale')._id))
  })

  it('surfaces a duplicate key error that is not the race it expects', async () => {
    const other = Object.assign(new Error('E11000'), { code: 11000, keyPattern: { user: 1, isActive: 1 } })
    jest.spyOn(subs, 'findOneAndUpdate').mockRejectedValueOnce(other)

    await expect(service.switchPlan(event())).rejects.toBe(other)
  })

  it('drops an update that read the rows before a concurrent revoke wrote', async () => {
    await service.switchPlan(event())
    const stale = await subs.find({ polarSubscriptionId: 'sub_A' })
    await service.switchPlan(revoked())
    jest.spyOn(subs, 'find').mockResolvedValueOnce(stale)

    await service.switchPlan(event({ modifiedAt: t('2031-10-04T09:41:30Z') }))

    expect(activeRows()).toHaveLength(0)
    expect(subs.rows).toHaveLength(1)
  })

  it('drops an older update that raced a newer one', async () => {
    await service.switchPlan(event())
    const stale = await subs.find({ polarSubscriptionId: 'sub_A' })
    await service.switchPlan(event({ amount: 2000, modifiedAt: t('2031-09-20T00:00:00Z') }))
    jest.spyOn(subs, 'find').mockResolvedValueOnce(stale)

    await service.switchPlan(event({ amount: 1000, modifiedAt: t('2031-09-15T00:00:00Z') }))

    expect(activeRows()[0].amount).toBe(2000)
  })

  it('ends a plan change that raced the revoke of the same subscription', async () => {
    await service.switchPlan(event())
    const stale = await subs.find({ polarSubscriptionId: 'sub_A' })
    await service.switchPlan(revoked())
    jest.spyOn(subs, 'find').mockResolvedValueOnce(stale)

    await service.switchPlan(event({ newPlanPolarProductId: 'prod_scale_m', modifiedAt: t('2031-10-04T09:41:30Z') }))

    expect(activeRows()).toHaveLength(0)
    expect(rowsOf('sub_A').every((r) => r.polarEndedAt)).toBe(true)
  })

  it('applies the same event twice without change', async () => {
    await service.switchPlan(event())
    const first = JSON.stringify(subs.rows)
    await service.switchPlan(event())

    expect(JSON.stringify(subs.rows)).toBe(first)
  })

  describe('a checkout request with no paid plan stored', () => {
    const live = {
      id: 'sub_A',
      status: 'active',
      product_id: 'prod_pro_m',
      customer_id: 'cus_1',
      amount: 1499,
      currency: 'usd',
      recurring_interval: 'month',
      cancel_at_period_end: false,
      metadata: { userId },
      customer: { external_id: userId },
      started_at: '2031-08-13T04:12:41Z',
      current_period_start: '2031-09-13T04:12:41Z',
      current_period_end: '2031-10-13T04:12:41Z',
      modified_at: '2031-09-13T06:37:00Z',
    }
    const down = new Error('timeout')

    const request = async (lookups: any[], planName = 'scale') => {
      const list = jest.fn()
      for (const found of lookups) {
        if (found instanceof Error) list.mockRejectedValueOnce(found)
        else list.mockResolvedValueOnce({ items: [found ?? []].flat() })
      }
      const create = jest.fn().mockResolvedValue({
        id: 'co_1',
        url: 'https://pay.test/co_1',
        expires_at: '2031-10-01T00:00:00Z',
      })
      Object.assign(service as any, {
        polarApi: { subscriptions: { list }, checkouts: { create } },
        checkoutSessionModel: {
          findOne: jest.fn().mockResolvedValue(null),
          updateOne: jest.fn().mockResolvedValue({}),
        },
        analyticsService: { checkoutStarted: jest.fn(), purchase: jest.fn() },
      })
      const result: any = await service
        .getCheckoutUrl({
          user: { _id: new Types.ObjectId(userId), email: 'a@example.com' },
          payload: { planName, billingInterval: 'monthly' },
          req: { ip: '127.0.0.1', headers: {} },
        })
        .catch((error) => ({ code: error.response?.code, status: error.status }))
      return { result, create }
    }

    it('opens a checkout when Polar has no subscription', async () => {
      const { result, create } = await request([null, null])

      expect(create).toHaveBeenCalledTimes(1)
      expect(result.redirectUrl).toBe('https://pay.test/co_1')
      expect(subs.rows).toHaveLength(0)
    })

    it.each([
      ['the external id', [live, null]],
      ['the metadata', [null, live]],
      ['one lookup while the other fails', [down, live]],
    ])('stores a live subscription found by %s and offers a plan change', async (_label, lookups) => {
      const { result, create } = await request(lookups)

      expect(create).not.toHaveBeenCalled()
      expect(result.planChange).toMatchObject({ currentPlan: 'pro', newPlan: 'scale' })
      expect(activeRows()).toHaveLength(1)
      expect(activeRows()[0]).toMatchObject({
        polarSubscriptionId: 'sub_A',
        plan: plan('pro')._id,
        currentPeriodEnd: t('2031-10-13T04:12:41Z'),
      })
    })

    it('replaces a stored free plan with the live subscription', async () => {
      subs.seed({ user: new Types.ObjectId(userId), plan: plan('free')._id, isActive: true })
      const { result } = await request([live, null])

      expect(result.planChange).toMatchObject({ currentPlan: 'pro', newPlan: 'scale' })
      expect(activeRows()).toHaveLength(1)
      expect(activeRows()[0].plan).toBe(plan('pro')._id)
    })

    const pastDue = { ...live, id: 'sub_B', status: 'past_due', started_at: '2031-09-01T00:00:00Z' }
    const newer = { ...live, id: 'sub_C', started_at: '2031-09-02T00:00:00Z' }

    it.each([
      ['an active one over a newer past due one', [[pastDue, live], null], 'sub_A'],
      ['an active one over a past due one of the first lookup', [pastDue, live], 'sub_A'],
      ['the newest active one of both lookups', [live, newer], 'sub_C'],
    ])('picks %s', async (_label, lookups, id) => {
      await request(lookups)

      expect(activeRows().map((row) => row.polarSubscriptionId)).toEqual([id])
    })

    it('opens a checkout when the live subscription is of another account', async () => {
      const other = '507f1f77bcf86cd799439022'
      await service.switchPlan(event({ userId: other }))
      const { result, create } = await request([{ ...live, metadata: { userId: other } }, null])

      expect(create).toHaveBeenCalledTimes(1)
      expect(result.redirectUrl).toBe('https://pay.test/co_1')
      expect(activeRows()).toHaveLength(0)
      expect(subs.active(other)).toHaveLength(1)
    })

    it('changes a newer subscription that was stored during the lookup', async () => {
      const get = jest.fn().mockResolvedValue({ ...live, id: 'sub_C', product_id: 'prod_scale_m' })
      const list = jest.fn(async () => {
        await service.switchPlan(
          event({
            polarSubscriptionId: 'sub_C',
            newPlanPolarProductId: 'prod_scale_m',
            subscriptionStartDate: t('2031-09-02T00:00:00Z'),
          }),
        )
        return { items: [live] }
      })
      Object.assign(service as any, { polarApi: { subscriptions: { list, get } } })

      const result: any = await service.getCheckoutUrl({
        user: { _id: new Types.ObjectId(userId) },
        payload: { planName: 'pro', billingInterval: 'monthly' },
        req: { headers: {} },
      })

      expect(get).toHaveBeenCalledWith('sub_C')
      expect(result.planChange).toMatchObject({ currentPlan: 'scale', newPlan: 'pro' })
    })

    it('reports the plan the account already pays for', async () => {
      const { result, create } = await request([live, null], 'pro')

      expect(create).not.toHaveBeenCalled()
      expect(result.code).toBe('ALREADY_ON_PLAN')
      expect(activeRows()).toHaveLength(1)
    })

    it('reports a payment issue and stores when it started', async () => {
      const { result, create } = await request([
        { ...live, status: 'past_due', past_due_at: '2031-09-13T05:00:00Z' },
        null,
      ])

      expect(create).not.toHaveBeenCalled()
      expect(result.code).toBe('PAYMENT_ISSUE')
      expect(activeRows()[0]).toMatchObject({
        status: 'past_due',
        pastDueAt: t('2031-09-13T05:00:00Z'),
      })
    })

    it.each([
      [[down, null]],
      [[null, down]],
      [[down, down]],
    ])('opens no checkout when a lookup fails and none is found', async (lookups) => {
      const { result, create } = await request(lookups)

      expect(create).not.toHaveBeenCalled()
      expect(result).toEqual({ code: 'SUBSCRIPTION_CHECK_FAILED', status: 503 })
    })

    it('opens no checkout when the subscription is on an unknown product', async () => {
      const { result, create } = await request([{ ...live, product_id: 'prod_other' }, null])

      expect(create).not.toHaveBeenCalled()
      expect(result.code).toBe('CONTACT_BILLING')
    })

    it('never revives a subscription stored as ended', async () => {
      await service.switchPlan(revoked())
      const { result, create } = await request([live, null])

      expect(create).not.toHaveBeenCalled()
      expect(result.code).toBe('CONTACT_BILLING')
      expect(activeRows()).toHaveLength(0)
    })
  })
})
