import { describe, expect, it } from 'vitest'
import type { Plan, SubscriptionUsage } from '@/lib/api/types'
import { pickPlanFact, type PlanFactInput } from './sidebar-plan-fact'

// Real plan limits, so the copy reads as it does in production
const plans: Plan[] = [
  { name: 'free', dailyLimit: 50, monthlyLimit: 300, deviceLimit: 1 },
  { name: 'pro', dailyLimit: -1, monthlyLimit: 5000, deviceLimit: 5 },
  { name: 'scale', dailyLimit: -1, monthlyLimit: 25000, deviceLimit: 15 },
]

const freeUsage = (over: Partial<SubscriptionUsage> = {}): SubscriptionUsage => ({
  dailyLimit: 50,
  monthlyLimit: 300,
  deviceLimit: 1,
  processedSmsToday: 4,
  processedSmsLastMonth: 9,
  ...over,
})

const proUsage = (over: Partial<SubscriptionUsage> = {}): SubscriptionUsage => ({
  dailyLimit: -1,
  monthlyLimit: 5000,
  deviceLimit: 5,
  processedSmsToday: 10,
  processedSmsLastMonth: 1200,
  ...over,
})

const pick = (over: Partial<PlanFactInput> = {}) =>
  pickPlanFact({
    planName: 'free',
    usage: freeUsage(),
    activeDevices: 1,
    plans,
    rotation: 0,
    quiet: false,
    ...over,
  })

const PRO_LINK = {
  label: 'Upgrade to Pro',
  href: '/checkout/pro?billingInterval=yearly&from=app_sidebar',
}
const SCALE_LINK = {
  label: 'Upgrade to Scale',
  href: '/checkout/scale?billingInterval=yearly&from=app_sidebar',
}

describe('pickPlanFact on Free', () => {
  it('shows devices by default, with five slots and the Pro device count', () => {
    expect(pick()).toEqual({
      kind: 'devices',
      label: 'Devices',
      value: '1 of 1',
      used: 1,
      limit: 1,
      slots: { total: 5, filled: 1 },
      tone: 'normal',
      line: 'Pro connects 5.',
      link: PRO_LINK,
    })
  })

  it('treats no plan name as Free', () => {
    expect(pick({ planName: undefined })?.kind).toBe('devices')
  })

  it('cycles devices, monthly and daily on each load', () => {
    const monthly = pick({ rotation: 1 })
    expect(monthly).toMatchObject({
      kind: 'monthly',
      label: 'SMS this month',
      value: '9 of 300',
      tone: 'normal',
      line: 'Pro sends 5,000, no daily cap.',
      link: PRO_LINK,
    })
    expect(monthly?.slots).toBeUndefined()

    expect(pick({ rotation: 2 })).toMatchObject({
      kind: 'daily',
      label: 'SMS today',
      value: '4 of 50',
      line: 'Pro has no daily cap.',
    })
    expect(pick({ rotation: 3 })?.kind).toBe('devices')
  })

  it('skips daily while nothing went out today', () => {
    const usage = freeUsage({ processedSmsToday: 0 })
    expect(pick({ usage, rotation: 1 })?.kind).toBe('monthly')
    expect(pick({ usage, rotation: 2 })?.kind).toBe('devices')
  })

  it('does not count the full device slot as an alert', () => {
    expect(pick({ activeDevices: 2, rotation: 1 })).toMatchObject({
      kind: 'monthly',
      tone: 'normal',
    })
    expect(pick({ activeDevices: 2 })).toMatchObject({
      kind: 'devices',
      value: '2 of 1',
      tone: 'normal',
    })
  })

  it('shows a monthly limit at 80% in the warning tone', () => {
    expect(pick({ usage: freeUsage({ processedSmsLastMonth: 250 }) })).toMatchObject({
      kind: 'monthly',
      value: '250 of 300',
      tone: 'warning',
      line: '50 left this month. Pro sends 5,000.',
      link: PRO_LINK,
    })
  })

  it('shows a daily limit at 80% in the warning tone', () => {
    expect(pick({ usage: freeUsage({ processedSmsToday: 44 }) })).toMatchObject({
      kind: 'daily',
      value: '44 of 50',
      tone: 'warning',
      line: '6 left today. Pro has no daily cap.',
    })
  })

  it('shows a reached limit in the destructive tone', () => {
    expect(pick({ usage: freeUsage({ processedSmsLastMonth: 300 }) })).toMatchObject({
      kind: 'monthly',
      tone: 'destructive',
      line: 'Monthly limit reached. Pro sends 5,000.',
    })
    expect(pick({ usage: freeUsage({ processedSmsToday: 50 }) })).toMatchObject({
      kind: 'daily',
      tone: 'destructive',
      line: 'Daily limit reached. Pro has no daily cap.',
    })
  })

  it('shows the fullest limit first', () => {
    const usage = freeUsage({ processedSmsLastMonth: 250, processedSmsToday: 48 })
    expect(pick({ usage })?.kind).toBe('daily')
  })

  it('has no link or line for a new account', () => {
    const fact = pick({ quiet: true })
    expect(fact?.kind).toBe('devices')
    expect(fact?.link).toBeUndefined()
    expect(fact?.line).toBeUndefined()
  })

  it('offers the link to a new account once a limit is nearly full', () => {
    const fact = pick({ quiet: true, usage: freeUsage({ processedSmsLastMonth: 260 }) })
    expect(fact?.link).toEqual(PRO_LINK)
  })

  it('has no link during a payment hold, even at a limit', () => {
    const fact = pick({
      usage: freeUsage({ processedSmsLastMonth: 300, paymentHold: true }),
    })
    expect(fact).toMatchObject({ tone: 'destructive', line: 'Monthly limit reached.' })
    expect(fact?.link).toBeUndefined()
  })

  it('keeps the link but drops the Pro line while plan data is missing', () => {
    const fact = pick({ plans: undefined })
    expect(fact?.line).toBeUndefined()
    expect(fact?.slots).toEqual({ total: 1, filled: 1 })
    expect(fact?.link).toEqual(PRO_LINK)
  })

  it('leaves devices out of the cycle when the count is unknown', () => {
    expect(pick({ activeDevices: undefined, rotation: 0 })?.kind).toBe('monthly')
  })
})

describe('pickPlanFact on paid plans', () => {
  it('shows Pro monthly usage without a link or line', () => {
    const fact = pick({ planName: 'pro', usage: proUsage(), activeDevices: 2, rotation: 0 })
    expect(fact).toEqual({
      kind: 'monthly',
      label: 'SMS this month',
      value: '1,200 of 5,000',
      used: 1200,
      limit: 5000,
      tone: 'normal',
    })
  })

  it('offers Scale when Pro monthly usage reaches 80%', () => {
    const fact = pick({
      planName: 'Pro',
      usage: proUsage({ processedSmsLastMonth: 4500 }),
      activeDevices: 2,
    })
    expect(fact).toMatchObject({
      kind: 'monthly',
      tone: 'warning',
      line: '500 left this month. Scale sends 25,000.',
      link: SCALE_LINK,
    })
  })

  it('offers Scale when Pro devices reach 80%', () => {
    const fact = pick({ planName: 'pro', usage: proUsage(), activeDevices: 4 })
    expect(fact).toMatchObject({
      kind: 'devices',
      value: '4 of 5',
      tone: 'warning',
      line: '1 device slot left. Scale connects 15.',
      link: SCALE_LINK,
    })
    expect(fact?.slots).toBeUndefined()
  })

  it('shows Scale monthly usage and never a link', () => {
    const usage = proUsage({ monthlyLimit: 25000, deviceLimit: 15, processedSmsLastMonth: 24000 })
    const fact = pick({ planName: 'scale', usage, activeDevices: 15 })
    expect(fact).toMatchObject({
      kind: 'monthly',
      tone: 'warning',
      line: '1,000 left this month.',
    })
    expect(fact?.link).toBeUndefined()
  })

  it('shows a custom plan without a monthly cap as a plain count', () => {
    const usage = proUsage({ monthlyLimit: -1, processedSmsLastMonth: 70000 })
    const fact = pick({ planName: 'custom-acme', usage })
    expect(fact).toMatchObject({ kind: 'monthly', value: '70,000', tone: 'normal' })
    expect(fact?.limit).toBeUndefined()
    expect(fact?.link).toBeUndefined()
  })
})
