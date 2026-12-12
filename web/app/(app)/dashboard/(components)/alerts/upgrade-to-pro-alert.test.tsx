import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { mockBillingPlans, mockBillingPlansWithPromotion } from '@/test/fixtures'
import { formatDateTime } from '@/lib/format'
import UpgradeToProAlert from './upgrade-to-pro-alert'

const useSubscription = vi.fn()
const useBillingPlans = vi.fn()

vi.mock('@/lib/api', () => ({
  useSubscription: () => useSubscription(),
  useBillingPlans: () => useBillingPlans(),
}))

const freeAt = (monthlyUsagePercentage: number, processedSmsLastMonth = 3 * monthlyUsagePercentage) => ({
  data: {
    plan: { name: 'free' },
    usage: { monthlyUsagePercentage, monthlyLimit: 300, processedSmsLastMonth },
  },
  isLoading: false,
  error: null,
})

beforeEach(() => {
  useSubscription.mockReturnValue(freeAt(10))
  // Pro on sale: $96.00 instead of $120.00 yearly, 20% off for as long as you stay subscribed.
  useBillingPlans.mockReturnValue({ data: mockBillingPlansWithPromotion() })
})

describe('UpgradeToProAlert', () => {
  it('shows the promotion banner to a free account, every time', () => {
    const { unmount } = render(<UpgradeToProAlert />)

    expect(screen.getByText('Spring offer: 20% off Pro until March 31')).toBeInTheDocument()
    expect(
      screen.getByText(
        'Pro is $96.00 a year instead of $120.00, for as long as you stay subscribed. Applied at checkout.'
      )
    ).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Get 20% off' })).toHaveAttribute(
      'href',
      '/checkout/pro?billingInterval=yearly&from=app_usage_alert'
    )
    unmount()

    vi.spyOn(Math, 'random').mockReturnValue(0.99)
    render(<UpgradeToProAlert />)
    expect(screen.getByText('Spring offer: 20% off Pro until March 31')).toBeInTheDocument()
    vi.restoreAllMocks()
  })

  it('names the duration of a promotion that does not last forever', () => {
    useBillingPlans.mockReturnValue({
      data: mockBillingPlansWithPromotion({ duration: 'repeating', durationInMonths: 3 }),
    })
    render(<UpgradeToProAlert />)

    expect(screen.getByText('Spring offer: 20% off Pro, for 3 months')).toBeInTheDocument()
    expect(
      screen.getByText(/instead of \$120\.00, for 3 months\. Applied at checkout\. Ends March 31\./)
    ).toBeInTheDocument()
  })

  it.each([
    [80, /Approaching limit/],
    [100, /Monthly limit reached/],
  ])('keeps the limit headline at %i%% and adds the sale line', (percent, headline) => {
    useSubscription.mockReturnValue(freeAt(percent))
    render(<UpgradeToProAlert />)

    expect(screen.getByText(headline)).toBeInTheDocument()
    expect(
      screen.getByText('Spring offer: 20% off Pro until March 31.')
    ).toBeInTheDocument()
  })

  it('keeps the Scale message without a sale line for a paid Pro account', () => {
    useSubscription.mockReturnValue({
      data: {
        plan: { name: 'pro' },
        status: 'active',
        usage: { monthlyUsagePercentage: 90, monthlyLimit: 5000, processedSmsLastMonth: 4500 },
      },
      isLoading: false,
      error: null,
    })
    render(<UpgradeToProAlert />)

    expect(screen.getByText(/Approaching Pro limit/)).toBeInTheDocument()
    expect(screen.queryByText(/% off/)).not.toBeInTheDocument()
  })

  it('shows the usual upgrade message and no offer when no promotion is live', () => {
    useBillingPlans.mockReturnValue({ data: mockBillingPlans })
    render(<UpgradeToProAlert />)

    expect(
      screen.getByText('Unlock premium features, priority support, and advanced capabilities with Pro!')
    ).toBeInTheDocument()
    expect(screen.queryByText(/%/)).not.toBeInTheDocument()
    expect(screen.queryByText(/discount/i)).not.toBeInTheDocument()
  })

  it('keeps a new free account at 0% on the plain upgrade message', () => {
    useSubscription.mockReturnValue(freeAt(0, 0))
    useBillingPlans.mockReturnValue({ data: mockBillingPlans })
    render(<UpgradeToProAlert />)

    expect(screen.getByRole('link', { name: /pro|upgrade/i })).toHaveAttribute(
      'href',
      '/checkout/pro?billingInterval=yearly&from=app_usage_alert'
    )
  })

  it('says when sending starts again at the monthly limit', () => {
    const resetAt = '2026-10-17T12:15:00.000Z'
    const state = freeAt(100, 300)
    useSubscription.mockReturnValue({
      ...state,
      data: { ...state.data, usage: { ...state.data.usage, monthlyResetAt: resetAt } },
    })
    render(<UpgradeToProAlert />)

    expect(
      screen.getByText(
        `⚠️ Monthly limit reached! Sending is stopped until ${formatDateTime(resetAt)}. Upgrade to keep sending now.`
      )
    ).toBeInTheDocument()
    expect(screen.getByText(/You've used 300 of 300 SMS this month\./)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Upgrade Now!' })).toHaveAttribute(
      'href',
      '/checkout/pro?billingInterval=yearly&from=app_usage_alert'
    )
  })

  it('shows nothing during a payment hold, which has its own alert', () => {
    const state = freeAt(100, 300)
    useSubscription.mockReturnValue({
      ...state,
      data: { ...state.data, usage: { ...state.data.usage, paymentHold: true } },
    })
    const { container } = render(<UpgradeToProAlert />)

    expect(container).toBeEmptyDOMElement()
  })

  it.each([undefined, 'not a date'])('reads well with the reset date %s', (monthlyResetAt) => {
    const state = freeAt(100, 300)
    useSubscription.mockReturnValue({
      ...state,
      data: { ...state.data, usage: { ...state.data.usage, monthlyResetAt } },
    })
    render(<UpgradeToProAlert />)

    expect(screen.getByText(/stopped until your limit resets\. Upgrade/)).toBeInTheDocument()
  })

  it('does not call 299 of 300 the limit, although it rounds to 100%', () => {
    useSubscription.mockReturnValue(freeAt(100, 299))
    render(<UpgradeToProAlert />)

    expect(screen.getByText(/Approaching limit/)).toBeInTheDocument()
    expect(screen.getByText(/You've used 99% of your monthly SMS limit \(299\/300\)/)).toBeInTheDocument()
  })

  it.each([
    [79, 237, /Unlock premium features, priority support/],
    [80, 240, /Approaching limit/],
  ])('switches to the warning at 80%% (%i%%)', (percent, used, text) => {
    useSubscription.mockReturnValue(freeAt(percent, used))
    useBillingPlans.mockReturnValue({ data: mockBillingPlans })
    render(<UpgradeToProAlert />)

    expect(screen.getByText(text)).toBeInTheDocument()
  })

  it.each([
    [4975, /Approaching Pro limit/, 'Upgrade to Scale'],
    [5000, /Monthly limit exceeded! Upgrade to Scale/, 'Upgrade to Scale!'],
  ])('offers Scale to a Pro account at %i of 5000', (used, headline, button) => {
    useSubscription.mockReturnValue({
      data: {
        plan: { name: 'pro' },
        status: 'active',
        usage: { monthlyUsagePercentage: 100, monthlyLimit: 5000, processedSmsLastMonth: used },
      },
      isLoading: false,
      error: null,
    })
    render(<UpgradeToProAlert />)

    expect(screen.getByText(headline)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: button })).toHaveAttribute(
      'href',
      '/checkout/scale?billingInterval=yearly&from=app_usage_alert'
    )
  })
  it.each(
    ['past_due', 'unpaid', 'incomplete'].flatMap((status) => [
      [status, 4500, '⚠️ Approaching Pro limit!', "You've used 90% of your monthly SMS limit (4500/5000)."],
      [status, 5000, '⚠️ Monthly limit exceeded!', "You've used 5000 of 5000 SMS this month."],
    ] as const)
  )('shows usage but no button to a Pro account that is %s at %i', (status, used, headline, usage) => {
    useSubscription.mockReturnValue({
      data: {
        plan: { name: 'pro' },
        status,
        usage: {
          monthlyUsagePercentage: used / 50,
          monthlyLimit: 5000,
          processedSmsLastMonth: used,
        },
      },
      isLoading: false,
      error: null,
    })
    render(<UpgradeToProAlert />)

    expect(screen.getByText(headline)).toBeInTheDocument()
    expect(screen.getByText(usage)).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })
})
