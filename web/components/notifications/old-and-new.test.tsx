import type { ReactElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient } from '@tanstack/react-query'
import AccountDeletionAlert from '@/app/(app)/dashboard/(components)/alerts/account-deletion-alert'
import JoinDiscordBanner from '@/app/(app)/dashboard/(components)/alerts/join-discord-banner'
import PastDueBillingAlert from '@/app/(app)/dashboard/(components)/alerts/past-due-billing-alert'
import SmsPermissionAlert from '@/app/(app)/dashboard/(components)/alerts/sms-permission-alert'
import UpgradeToProAlert from '@/app/(app)/dashboard/(components)/alerts/upgrade-to-pro-alert'
import VerifyEmailAlert from '@/app/(app)/dashboard/(components)/alerts/verify-email-alert'
import UpdateAppModal from '@/app/(app)/dashboard/(components)/devices/update-app-modal'
import UpdateAppNotificationBar from '@/app/(app)/dashboard/(components)/devices/update-app-notification-bar'
import { latestAppVersionLabel } from '@/app/(app)/dashboard/(components)/devices/update-app-helpers'
import { JoinCommunityModal } from '@/components/shared/join-community-modal'
import { SurveyModal } from '@/components/shared/survey-modal'
import { queryKeys, type ServedNotification } from '@/lib/api'
import { showableNotices } from '@/lib/notices/select'
import { act, cleanup, renderWithProviders } from '@/test/render'
import {
  mockBillingPlans,
  mockBillingPlansWithPromotion,
  mockDevices,
  mockFreeSubscription,
  mockSubscription,
  mockUser,
} from '@/test/fixtures'
import { serveNotice } from '@/test/serve-notice'
import { NotificationModal } from './notification-modal'
import { NotificationTile } from './notification-tile'

// Each old banner next to the notice that replaces it, for the same account.
// This file goes away together with the old banners.

type Cache = Array<[readonly string[], unknown]>

const user = (extra: Record<string, unknown> = {}): Cache => [
  [queryKeys.currentUser, { ...mockUser, ...extra }],
]
const subscription = (
  base: { usage: Record<string, unknown> },
  usage: Record<string, unknown> = {},
  extra: Record<string, unknown> = {},
): Cache => [
  [
    queryKeys.subscription,
    { ...base, ...extra, usage: { ...base.usage, ...usage } },
  ],
]
const plans = (list: unknown): Cache => [[queryKeys.billingPlans, list]]
const devices = (...list: Array<Record<string, unknown>>): Cache => [
  [
    queryKeys.devices,
    { data: list.map((device) => ({ ...mockDevices[0], ...device })) },
  ],
]

const show = (ui: ReactElement, cache: Cache = []) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  })
  for (const [key, data] of cache) queryClient.setQueryData(key, data)
  return renderWithProviders(ui, { queryClient })
}

const nothing = () => undefined
const bar = (notice: ServedNotification) => (
  <NotificationTile
    notification={showableNotices([notice])[0]}
    email={mockUser.email}
    onImpression={nothing}
    onClick={nothing}
    onPress={nothing}
    onDismiss={nothing}
  />
)
const popUp = (notice: ServedNotification) => (
  <NotificationModal
    notification={notice}
    open
    email={mockUser.email}
    onSeen={nothing}
    onClose={nothing}
    onPress={nothing}
    onLink={nothing}
  />
)

const classesOf = (element: Element) =>
  (element.getAttribute('class') ?? '').split(/\s+/).filter(Boolean).sort()

/** The text as a reader sees it: columns and lines are apart. */
const textOf = (node: Node): string => {
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? ''
  const text = [...node.childNodes].map(textOf).join('')
  const apart =
    node instanceof Element &&
    (['DIV', 'P', 'LI', 'H2'].includes(node.tagName) ||
      node.classList.contains('block') ||
      node.classList.contains('w-full'))
  return apart ? ` ${text} ` : text
}

// The old links say "usage alert", the new ones name the notice.
const placeOf = (link: Element) => {
  const url = new URL(link.getAttribute('href')!, 'https://app.example')
  url.searchParams.delete('from')
  url.searchParams.delete('ref')
  return { to: url.href, target: link.getAttribute('target') }
}

const read = (root: Element) => ({
  text: textOf(root).replace(/\s+/g, ' ').trim(),
  buttons: [...root.querySelectorAll('a, button')].map((button) => ({
    label: button.textContent,
    link: button.hasAttribute('href') ? placeOf(button) : null,
    icon: classesOf(button.querySelector('svg') ?? document.createElement('i')),
    look: classesOf(button),
  })),
  look: classesOf(root),
})

function readBar(ui: ReactElement, cache?: Cache) {
  const { container } = show(ui, cache)
  const root = container.querySelector('.border')!
  expect(root).not.toBeNull()
  const result = read(root)
  cleanup()
  return result
}

function readPopUp(ui: ReactElement, cache?: Cache) {
  show(ui, cache)
  act(() => void vi.advanceTimersByTime(1100))
  const root = document.querySelector('[role=dialog]')!
  expect(root).not.toBeNull()
  const result = {
    ...read(root),
    form: root.querySelector('iframe')?.getAttribute('src'),
    row: root.querySelector('a, button')?.parentElement?.className,
  }
  cleanup()
  return result
}

beforeEach(() => {
  window.localStorage.clear()
  vi.useFakeTimers({ now: new Date('2030-03-10T12:00:00.000Z') })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('the app update bar', () => {
  it.each([
    [[{ model: 'A' }], 'is', 'Google A'],
    [[{ model: 'A' }, { model: 'B' }], 'are', 'Google A and Google B'],
  ])('is the same: %j', (list, verb, names) => {
    const old = readBar(
      <UpdateAppNotificationBar />,
      devices(...list.map((device) => ({ ...device, appVersionCode: 1 }))),
    )
    const now = readBar(
      bar(
        serveNotice('outdated-app', {
          values: {
            'devices.outdatedNames': names,
            'devices.outdatedVerb': verb,
            'app.latestVersion': latestAppVersionLabel,
          },
        }),
      ),
    )
    expect(now.text).toBe(old.text)
    expect(now.buttons.map(({ label, link, icon }) => ({ label, link, icon }))).toEqual(
      old.buttons.map(({ label, link, icon }) => ({ label, link, icon })),
    )
    for (const name of ['sticky', 'top-4', 'z-20', 'border-primary/30', 'bg-card/95']) {
      expect(old.look).toContain(name)
      expect(now.look).toContain(name)
    }
  })
})

describe('the email bar', () => {
  // The old banner picks text and button apart. A notice has fixed pairs.
  it.each([
    ['v1', 0, 0],
    ['v2', 1, 1],
    ['v3', 2, 2],
    ['v4', 3, 3],
    ['v5', 4, 0],
  ])('is the same: %s', (variant, text, button) => {
    vi.spyOn(Math, 'random')
      .mockReturnValueOnce((text + 0.5) / 5)
      .mockReturnValueOnce((button + 0.5) / 4)
    const old = readBar(<VerifyEmailAlert />, user({ emailVerifiedAt: null }))
    expect(readBar(bar(serveNotice('verify-email', { variant })))).toEqual(old)
  })
})

describe('the payment bar', () => {
  it.each([
    ['v1', false],
    ['v2', true],
  ])('is the same: %s', (variant, paymentHold) => {
    const old = readBar(<PastDueBillingAlert />, [
      ...user(),
      ...subscription(mockSubscription, { paymentHold }, { status: 'past_due' }),
    ])
    expect(readBar(bar(serveNotice('past-due-billing', { variant })))).toEqual(old)
  })
})

describe('the SMS permission bar', () => {
  it.each([
    ['v1', 'failure', null, ''],
    ['v1', 'failure', 'My - *Pixel* [8]', ' on My - *Pixel* [8]'],
    ['v2', 'heartbeat', 'Pixel 8', ' on Pixel 8'],
  ])('is the same: %s, %s, %s', (variant, source, deviceName, onName) => {
    const old = readBar(<SmsPermissionAlert />, [
      [
        queryKeys.smsPermissionStatus,
        { needsSmsPermission: true, source, deviceName },
      ],
    ])
    const now = readBar(
      bar(
        serveNotice('sms-permission-missing', {
          variant,
          values: { 'device.onName': onName },
        }),
      ),
    )
    // All red notices have one background, a little stronger than this one had.
    const change = (name: string) =>
      name === 'bg-destructive/5' ? 'bg-destructive/[0.07]' : name
    expect(now).toEqual({ ...old, look: old.look.map(change).sort() })
  })
})

describe('the account deletion bar', () => {
  it.each([
    [10, 'in 20 days.'],
    [29, 'in 1 day.'],
    [40, 'very soon.'],
  ])('is the same %i days after the request', (days, deletionIn) => {
    const requested = new Date(Date.now() - days * 24 * 60 * 60 * 1000)
    const old = readBar(
      <AccountDeletionAlert />,
      user({ accountDeletionRequestedAt: requested.toISOString() }),
    )
    expect(
      readBar(
        bar(
          serveNotice('account-deletion-pending', {
            values: { 'account.deletionIn': deletionIn },
          }),
        ),
      ),
    ).toEqual(old)
  })
})

describe('the upgrade bar', () => {
  const resetAt = mockFreeSubscription.usage.monthlyResetAt
  const usage = (used: number, limit: number) => ({
    processedSmsLastMonth: used,
    monthlyLimit: limit,
    monthlyUsagePercentage: Math.round((used / limit) * 100),
  })
  const values = (used: number, limit: number, percent: number, line = '') => ({
    'usage.used': used,
    'usage.limit': limit,
    'usage.percent': percent,
    'usage.resetAt': resetAt,
    'promo.line': line,
  })

  it.each([
    ['v1', 0],
    ['v2', 1],
    ['v3', 2],
    ['v4', 3],
  ])('is the same below 80 percent: %s', (variant, index) => {
    vi.spyOn(Math, 'random').mockReturnValue((index + 0.5) / 4)
    const old = readBar(<UpgradeToProAlert />, [
      ...subscription(mockFreeSubscription),
      ...plans(mockBillingPlans),
    ])
    expect(readBar(bar(serveNotice('upgrade-to-pro', { variant })))).toEqual(old)
  })

  it('is the same with a promotion', () => {
    const old = readBar(<UpgradeToProAlert />, [
      ...subscription(mockFreeSubscription),
      ...plans(mockBillingPlansWithPromotion()),
    ])
    const notice = serveNotice('upgrade-to-pro', {
      variant: 'v5',
      values: {
        'promo.headline': 'Spring offer: 20% off Pro until March 31',
        'promo.detail':
          'Pro is $96.00 a year instead of $120.00, for as long as you stay subscribed. Applied at checkout.',
        'promo.button': 'Get 20% off',
      },
    })
    notice.actions[0].interval = 'yearly'
    expect(readBar(bar(notice))).toEqual(old)
  })

  it.each([
    ['quota-approaching-pro', 240, 80],
    ['quota-approaching-pro', 299, 99],
    ['quota-exceeded-pro', 300, 100],
    ['quota-exceeded-pro', 320, 107],
  ])('is the same on Free: %s at %i', (key, used, percent) => {
    const old = readBar(<UpgradeToProAlert />, [
      ...subscription(mockFreeSubscription, usage(used, 300)),
      ...plans(mockBillingPlans),
    ])
    expect(
      readBar(bar(serveNotice(key, { values: values(used, 300, percent) }))),
    ).toEqual(old)
  })

  it('is the same on Free near the limit with a promotion', () => {
    const old = readBar(<UpgradeToProAlert />, [
      ...subscription(mockFreeSubscription, usage(240, 300)),
      ...plans(mockBillingPlansWithPromotion()),
    ])
    const notice = serveNotice('quota-approaching-pro', {
      values: values(240, 300, 80, 'Spring offer: 20% off Pro until March 31.'),
    })
    notice.actions[0].interval = 'yearly'
    expect(readBar(bar(notice))).toEqual(old)
  })

  it.each([
    ['quota-approaching-scale', 'v1', 4500, 90, 'active'],
    ['quota-approaching-scale', 'v2', 4500, 90, 'past_due'],
    ['quota-exceeded-scale', 'v1', 5200, 104, 'active'],
    ['quota-exceeded-scale', 'v2', 5200, 104, 'past_due'],
  ])('is the same on Pro: %s %s', (key, variant, used, percent, status) => {
    const old = readBar(
      <UpgradeToProAlert />,
      subscription(mockSubscription, usage(used, 5000), {
        status,
        plan: { ...mockSubscription.plan, name: 'pro' },
      }),
    )
    expect(
      readBar(
        bar(serveNotice(key, { variant, values: values(used, 5000, percent) })),
      ),
    ).toEqual(old)
  })
})

describe('the Discord bar', () => {
  it('is the same', () => {
    const old = readBar(<JoinDiscordBanner />)
    const now = readBar(bar(serveNotice('join-discord')))
    expect(now.text).toBe(old.text)
    expect(now.look).toEqual(old.look)
    const [join, close] = now.buttons
    // It opened the same address with a script.
    expect(join.link).toEqual({ to: 'https://textbee.dev/discord', target: '_blank' })
    expect({ ...join, link: null }).toEqual(old.buttons[0])
    expect(close).toEqual(old.buttons[1])
  })
})

describe('pop-ups', () => {
  it('asks for an app update with the same text and buttons', () => {
    const old = readPopUp(
      <UpdateAppModal />,
      devices({ model: 'A', appVersionCode: 1 }),
    )
    const now = readPopUp(
      popUp(
        serveNotice('outdated-app-modal', {
          values: {
            'devices.outdatedNames': 'Google A',
            'app.latestVersion': latestAppVersionLabel,
          },
        }),
      ),
    )
    expect(now.text).toBe(old.text)
    expect(now.buttons).toEqual(old.buttons)
    expect(now.look).toContain('sm:max-w-lg')
    expect(old.look).toContain('sm:max-w-lg')
  })

  it('invites to the community with the same text and buttons', () => {
    window.localStorage.setItem('discord_banner_dismissed', '1')
    vi.spyOn(Math, 'random').mockReturnValue(0)
    const old = readPopUp(<JoinCommunityModal />)
    const now = readPopUp(popUp(serveNotice('join-community-modal')))
    expect(now.text).toBe(old.text)
    // No class turns the order around, so the eye and the Tab key agree.
    expect(now.row).not.toMatch(/reverse|order-/)
    expect(now.buttons.map((button) => button.label)).toEqual(
      old.buttons.map((button) => button.label),
    )
    expect(now.buttons[2].link).toEqual({
      to: 'https://textbee.dev/discord',
      target: '_blank',
    })
    expect(now.look).toContain('sm:max-w-xl')
    expect(old.look).toContain('sm:max-w-xl')
  })

  it('shows the same survey, without the button that only gave a hint', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0)
    const old = readPopUp(<SurveyModal />, user())
    const now = readPopUp(
      popUp(
        serveNotice('survey-invite', {
          values: { 'user.name': mockUser.name, 'user.email': mockUser.email },
        }),
      ),
    )
    const hint = 'Complete Survey'
    const words = (text: string) =>
      text.replace(hint, '').replace('Loading...', '').replace(/\s/g, '')
    expect(words(now.text)).toBe(words(old.text))
    expect(now.buttons).toEqual(old.buttons.filter(({ label }) => label !== hint))
    const form = (src?: string | null) => {
      const { origin, pathname, searchParams } = new URL(src!)
      return [origin, pathname, ...searchParams]
    }
    expect(form(now.form)).toEqual(form(old.form))
    for (const name of ['sm:max-w-4xl', 'overflow-hidden', 'max-h-[90vh]']) {
      expect(old.look).toContain(name)
      expect(now.look).toContain(name)
    }
  })
})
