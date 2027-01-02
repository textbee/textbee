import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { checkoutPath } from '@/lib/plans'
import SidebarPlanCard, { PLAN_FACT_ROTATION_KEY } from './sidebar-plan-card'

const useSubscription = vi.fn()
const useDevices = vi.fn()
const useCurrentUser = vi.fn()
const useBillingPlans = vi.fn()

vi.mock('@/lib/api', () => ({
  useSubscription: () => useSubscription(),
  useDevices: () => useDevices(),
  useCurrentUser: () => useCurrentUser(),
  useBillingPlans: () => useBillingPlans(),
}))

const plans = [
  { name: 'free', dailyLimit: 50, monthlyLimit: 300, deviceLimit: 1 },
  { name: 'pro', dailyLimit: -1, monthlyLimit: 5000, deviceLimit: 5 },
  { name: 'scale', dailyLimit: -1, monthlyLimit: 25000, deviceLimit: 15 },
]

const ready = <T,>(data: T) => ({ data, isLoading: false, error: null })

const subscription = (name: string, usage: Record<string, unknown> = {}) =>
  ready({
    plan: { name },
    usage: {
      dailyLimit: name === 'free' ? 50 : -1,
      monthlyLimit: name === 'free' ? 300 : name === 'pro' ? 5000 : 25000,
      deviceLimit: name === 'free' ? 1 : name === 'pro' ? 5 : 15,
      processedSmsToday: 4,
      processedSmsLastMonth: 9,
      ...usage,
    },
  })

const devices = (enabled: number, disabled = 0) =>
  ready([
    ...Array.from({ length: enabled }, (_, i) => ({ _id: `on_${i}`, enabled: true })),
    ...Array.from({ length: disabled }, (_, i) => ({ _id: `off_${i}`, enabled: false })),
  ])

const oldUser = ready({ createdAt: '2026-01-01T00:00:00.000Z' })

const proLink = () => screen.getByRole('link', { name: 'Upgrade to Pro' })
const slotStates = () =>
  Array.from(screen.getByTestId('plan-slots').children).map((slot) =>
    slot.getAttribute('data-slot')
  )

beforeEach(() => {
  window.localStorage.clear()
  useSubscription.mockReturnValue(subscription('free'))
  useDevices.mockReturnValue(devices(1, 1))
  useCurrentUser.mockReturnValue(oldUser)
  useBillingPlans.mockReturnValue(ready(plans))
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('SidebarPlanCard', () => {
  it('shows Free devices by default with slots and the Pro link', () => {
    render(<SidebarPlanCard />)

    expect(screen.getByText('Devices')).toBeInTheDocument()
    expect(screen.getByText('1 of 1')).toBeInTheDocument()
    expect(screen.getByText('Pro connects 5 devices.')).toBeInTheDocument()
    expect(proLink()).toHaveAttribute('href', checkoutPath('pro', undefined, 'app_sidebar'))
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
    expect(screen.getByTestId('plan-slots')).toHaveAttribute('aria-hidden', 'true')
    expect(slotStates()).toEqual(['used', 'next', 'next', 'next', 'next'])
    expect(screen.getByTestId('plan-slots').lastElementChild).toHaveClass('border-dashed')
  })

  it('moves to the next fact on each page load', () => {
    const first = render(<SidebarPlanCard />)
    expect(screen.getByText('Devices')).toBeInTheDocument()
    first.unmount()

    const second = render(<SidebarPlanCard />)
    expect(screen.getByText('SMS this month')).toBeInTheDocument()
    expect(screen.getByText('9 of 300')).toBeInTheDocument()
    expect(screen.getByText('Pro sends 5,000 a month, no daily cap.')).toBeInTheDocument()
    second.unmount()

    render(<SidebarPlanCard />)
    expect(screen.getByText('SMS today')).toBeInTheDocument()
    expect(screen.getByText('Pro has no daily cap.')).toBeInTheDocument()
    expect(window.localStorage.getItem(PLAN_FACT_ROTATION_KEY)).toBe('3')
  })

  it('shows devices when storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    render(<SidebarPlanCard />)
    expect(screen.getByText('Devices')).toBeInTheDocument()
  })

  it('shows a limit at 80% in the warning color', () => {
    useSubscription.mockReturnValue(subscription('free', { processedSmsLastMonth: 250 }))
    render(<SidebarPlanCard />)

    const bar = screen.getByRole('progressbar', { name: 'SMS this month' })
    expect(bar).toHaveAttribute('aria-valuenow', '250')
    expect(bar).toHaveAttribute('aria-valuemax', '300')
    expect(bar.firstElementChild).toHaveClass('bg-warning')
    expect(screen.getByText('50 left this month. Pro sends 5,000 a month.')).toHaveClass('text-warning')
    expect(proLink()).toBeInTheDocument()
  })

  it('shows a reached limit in the destructive color', () => {
    useSubscription.mockReturnValue(subscription('free', { processedSmsToday: 50 }))
    render(<SidebarPlanCard />)

    expect(screen.getByText('50 of 50')).toBeInTheDocument()
    expect(
      screen.getByRole('progressbar', { name: 'SMS today' }).firstElementChild
    ).toHaveClass('bg-destructive')
    expect(screen.getByText('Daily limit reached. Pro has no daily cap.')).toHaveClass(
      'text-destructive'
    )
  })

  it('shows Pro monthly usage without a link', () => {
    useSubscription.mockReturnValue(subscription('pro', { processedSmsLastMonth: 1200 }))
    useDevices.mockReturnValue(devices(2))
    render(<SidebarPlanCard />)

    expect(screen.getByText('SMS this month')).toBeInTheDocument()
    expect(screen.getByText('1,200 of 5,000')).toBeInTheDocument()
    expect(screen.getByRole('progressbar').firstElementChild).toHaveClass('bg-foreground')
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('offers Scale when Pro is near a limit', () => {
    useSubscription.mockReturnValue(subscription('pro', { processedSmsLastMonth: 1200 }))
    useDevices.mockReturnValue(devices(4))
    render(<SidebarPlanCard />)

    expect(screen.getByText('4 of 5')).toBeInTheDocument()
    expect(screen.getByText('1 device slot left. Scale connects 15 devices.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Upgrade to Scale' })).toHaveAttribute(
      'href',
      checkoutPath('scale', undefined, 'app_sidebar')
    )
  })

  it('shows Scale usage and never a link', () => {
    useSubscription.mockReturnValue(subscription('scale', { processedSmsLastMonth: 24000 }))
    useDevices.mockReturnValue(devices(3))
    render(<SidebarPlanCard />)

    expect(screen.getByText('24,000 of 25,000')).toBeInTheDocument()
    expect(screen.getByText('1,000 left this month.')).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('shows status only for a new account', () => {
    useCurrentUser.mockReturnValue(ready({ createdAt: new Date().toISOString() }))
    render(<SidebarPlanCard />)

    expect(screen.getByText('1 of 1')).toBeInTheDocument()
    expect(screen.queryByText('Pro connects 5 devices.')).not.toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
    expect(slotStates()).toEqual(['used'])
  })

  it('has no link for Pro on a payment hold', () => {
    useSubscription.mockReturnValue(
      subscription('pro', { monthlyLimit: 300, processedSmsLastMonth: 1200, paymentHold: true })
    )
    useDevices.mockReturnValue(devices(1))
    render(<SidebarPlanCard />)

    expect(screen.getByText('Monthly limit used.')).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it.each(['past_due', 'unpaid', 'incomplete'])('has no link for Pro that is %s', (status) => {
    const state = subscription('pro', { processedSmsLastMonth: 4500 })
    useSubscription.mockReturnValue({ ...state, data: { ...state.data, status } })
    useDevices.mockReturnValue(devices(1))
    render(<SidebarPlanCard />)

    expect(screen.getByText('4,500 of 5,000')).toBeInTheDocument()
    expect(screen.getByText('500 left this month.')).toBeInTheDocument()
    expect(screen.queryByRole('link')).not.toBeInTheDocument()
  })

  it('keeps showing usage when a refetch fails', () => {
    useSubscription.mockReturnValue({ ...subscription('free'), error: new Error('x') })
    render(<SidebarPlanCard />)
    expect(screen.getByText('1 of 1')).toBeInTheDocument()
  })

  it('renders nothing while loading, on error, or without usage', () => {
    useSubscription.mockReturnValue({ data: undefined, isLoading: true, error: null })
    const loading = render(<SidebarPlanCard />)
    expect(loading.container).toBeEmptyDOMElement()
    loading.unmount()

    useSubscription.mockReturnValue({ data: undefined, isLoading: false, error: new Error('x') })
    const failed = render(<SidebarPlanCard />)
    expect(failed.container).toBeEmptyDOMElement()
    failed.unmount()

    useSubscription.mockReturnValue(ready({ plan: { name: 'free' } }))
    const empty = render(<SidebarPlanCard />)
    expect(empty.container).toBeEmptyDOMElement()
    empty.unmount()

    useSubscription.mockReturnValue(subscription('free'))
    useDevices.mockReturnValue({ data: undefined, isLoading: true, error: null })
    const devicesLoading = render(<SidebarPlanCard />)
    expect(devicesLoading.container).toBeEmptyDOMElement()
  })
})
