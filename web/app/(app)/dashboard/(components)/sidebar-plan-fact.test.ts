import { describe, expect, it } from 'vitest'
import type { Plan, SubscriptionUsage } from '@/lib/api/types'
import { checkoutPath } from '@/lib/plans'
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

const scaleUsage = (over: Partial<SubscriptionUsage> = {}): SubscriptionUsage =>
  proUsage({ monthlyLimit: 25000, deviceLimit: 15, ...over })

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
  href: checkoutPath('pro', undefined, 'app_sidebar'),
}
const SCALE_LINK = {
  label: 'Upgrade to Scale',
  href: checkoutPath('scale', undefined, 'app_sidebar'),
}

describe('pickPlanFact on Free', () => {
  it('shows devices by default, with five slots and the Pro device count', () => {
    expect(pick()).toEqual({
      kind: 'devices',
      label: 'Devices',
      value: '1 of 1',
      used: 1,
      limit: 1,
      slots: { total: 5, filled: 1, included: 1 },
      tone: 'normal',
      line: 'Pro connects 5 devices.',
      link: PRO_LINK,
    })
  })

  it('treats no plan name, or a padded mixed-case one, as Free', () => {
    expect(pick({ planName: undefined })?.kind).toBe('devices')
    expect(pick({ planName: '  FREE ' })?.link).toEqual(PRO_LINK)
  })

  it('cycles devices, monthly and daily on each load', () => {
    const monthly = pick({ rotation: 1 })
    expect(monthly).toMatchObject({
      kind: 'monthly',
      label: 'SMS this month',
      value: '9 of 300',
      tone: 'normal',
      line: 'Pro sends 5,000 a month, no daily cap.',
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

  it('drops devices from the cycle when the device query failed', () => {
    expect(pick({ activeDevices: undefined, rotation: 0 })?.kind).toBe('monthly')
    expect(pick({ activeDevices: undefined, rotation: 1 })?.kind).toBe('daily')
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
      line: '50 left this month. Pro sends 5,000 a month.',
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
      line: 'Monthly limit reached. Pro sends 5,000 a month.',
    })
    expect(pick({ usage: freeUsage({ processedSmsToday: 50 }) })).toMatchObject({
      kind: 'daily',
      tone: 'destructive',
      line: 'Daily limit reached. Pro has no daily cap.',
    })
  })

  it('treats a limit of 0 as reached', () => {
    expect(pick({ usage: freeUsage({ dailyLimit: 0, processedSmsToday: 0 }) })).toMatchObject({
      kind: 'daily',
      value: '0 of 0',
      limit: 0,
      tone: 'destructive',
      line: 'Daily limit reached. Pro has no daily cap.',
    })
  })

  it('shows the fullest limit first', () => {
    const usage = freeUsage({ processedSmsLastMonth: 250, processedSmsToday: 48 })
    expect(pick({ usage })?.kind).toBe('daily')
  })

  it('has no link, line or Pro slots for a new account', () => {
    const fact = pick({ quiet: true })
    expect(fact?.kind).toBe('devices')
    expect(fact?.link).toBeUndefined()
    expect(fact?.line).toBeUndefined()
    expect(fact?.slots).toEqual({ total: 1, filled: 1, included: 1 })
  })

  it('offers the link to a new account once a limit is nearly full', () => {
    const fact = pick({ quiet: true, usage: freeUsage({ processedSmsLastMonth: 260 }) })
    expect(fact?.link).toEqual(PRO_LINK)
  })

  it('keeps the link but drops the Pro line and slots while plan data is missing', () => {
    const fact = pick({ plans: undefined })
    expect(fact?.line).toBeUndefined()
    expect(fact?.slots).toEqual({ total: 1, filled: 1, included: 1 })
    expect(fact?.link).toEqual(PRO_LINK)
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
      line: '500 left this month. Scale sends 25,000 a month.',
      link: SCALE_LINK,
    })
  })

  it('says the monthly limit is used, not reached, past 100% on a paid plan', () => {
    const fact = pick({
      planName: ' pro ',
      usage: proUsage({ processedSmsLastMonth: 5200 }),
      activeDevices: 2,
    })
    expect(fact).toMatchObject({
      kind: 'monthly',
      value: '5,200 of 5,000',
      used: 5200,
      limit: 5000,
      tone: 'destructive',
      line: 'Monthly limit used. Scale sends 25,000 a month.',
    })
  })

  it('offers Scale when Pro devices reach 80%', () => {
    const fact = pick({ planName: 'pro', usage: proUsage(), activeDevices: 4 })
    expect(fact).toMatchObject({
      kind: 'devices',
      value: '4 of 5',
      tone: 'warning',
      line: '1 device slot left. Scale connects 15 devices.',
      link: SCALE_LINK,
    })
    expect(fact?.slots).toBeUndefined()
  })

  it('keeps full paid devices in the warning tone', () => {
    const fact = pick({ planName: 'pro', usage: proUsage(), activeDevices: 5 })
    expect(fact).toMatchObject({
      kind: 'devices',
      tone: 'warning',
      line: 'Device limit reached. Scale connects 15 devices.',
    })
  })

  it('shows status only for Pro on a payment hold with Free limits', () => {
    const usage = proUsage({
      monthlyLimit: 300,
      dailyLimit: 50,
      deviceLimit: 1,
      processedSmsLastMonth: 1200,
      processedSmsToday: 10,
      paymentHold: true,
    })
    const fact = pick({ planName: 'pro', usage, activeDevices: 2 })
    expect(fact).toMatchObject({
      kind: 'monthly',
      value: '1,200 of 300',
      tone: 'destructive',
      line: 'Monthly limit used.',
    })
    expect(fact?.link).toBeUndefined()
  })

  it('shows Scale monthly usage and never a link', () => {
    const fact = pick({
      planName: 'scale',
      usage: scaleUsage({ processedSmsLastMonth: 24000 }),
      activeDevices: 3,
    })
    expect(fact).toMatchObject({
      kind: 'monthly',
      tone: 'warning',
      line: '1,000 left this month.',
    })
    expect(fact?.link).toBeUndefined()
  })

  it('watches Scale devices and daily limits too, still without a link', () => {
    const devices = pick({ planName: 'scale', usage: scaleUsage(), activeDevices: 14 })
    expect(devices).toMatchObject({
      kind: 'devices',
      value: '14 of 15',
      tone: 'warning',
      line: '1 device slot left.',
    })
    expect(devices?.link).toBeUndefined()

    const daily = pick({
      planName: 'custom-acme',
      usage: scaleUsage({ dailyLimit: 1000, processedSmsToday: 900 }),
      activeDevices: 1,
    })
    expect(daily).toMatchObject({ kind: 'daily', tone: 'warning', line: '100 left today.' })
    expect(daily?.link).toBeUndefined()
  })

  it('shows a custom plan without a monthly cap as a plain count', () => {
    const usage = proUsage({ monthlyLimit: -1, processedSmsLastMonth: 70000 })
    const fact = pick({ planName: 'custom-acme', usage })
    expect(fact).toMatchObject({ kind: 'monthly', value: '70,000', tone: 'normal' })
    expect(fact?.limit).toBeUndefined()
    expect(fact?.link).toBeUndefined()
  })
})
