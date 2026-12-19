import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { LegacyAlertStack } from './legacy-alert-stack'
import { LegacyModalHost } from './legacy-modal-host'

const useCurrentUser = vi.fn()

vi.mock('@/lib/api', () => ({
  useCurrentUser: () => useCurrentUser(),
}))

vi.mock('@/app/(app)/dashboard/(components)/alerts/upgrade-to-pro-alert', () => ({
  default: () => <div data-testid='upgrade' />,
}))
vi.mock('@/app/(app)/dashboard/(components)/alerts/join-discord-banner', () => ({
  default: () => <div data-testid='discord-banner' />,
}))
vi.mock('@/components/shared/join-community-modal', () => ({
  JoinCommunityModal: () => <div data-testid='discord-modal' />,
}))
vi.mock('@/components/shared/survey-modal', () => ({
  SurveyModal: () => <div data-testid='survey' />,
}))
vi.mock('@/app/(app)/dashboard/(components)/devices/update-app-modal', () => ({
  default: () => <div data-testid='update-modal' />,
}))
// The account alerts are out of scope here
vi.mock('@/app/(app)/dashboard/(components)/alerts/account-deletion-alert', () => ({ default: () => null }))
vi.mock('@/app/(app)/dashboard/(components)/alerts/past-due-billing-alert', () => ({ default: () => null }))
vi.mock('@/app/(app)/dashboard/(components)/alerts/sms-permission-alert', () => ({ default: () => null }))
vi.mock('@/app/(app)/dashboard/(components)/alerts/verify-email-alert', () => ({ default: () => null }))
vi.mock('@/app/(app)/dashboard/(components)/devices/update-app-notification-bar', () => ({
  default: () => null,
}))

const renderBoth = () =>
  render(
    <>
      <LegacyAlertStack />
      <LegacyModalHost />
    </>
  )

const newAccount = { createdAt: new Date().toISOString() }

beforeEach(() => {
  useCurrentUser.mockReturnValue({ data: newAccount })
})

describe('legacy banners for new accounts', () => {
  it('shows the upgrade banner at once and holds the Discord invitations', () => {
    renderBoth()

    expect(screen.getByTestId('upgrade')).toBeInTheDocument()
    expect(screen.queryByTestId('discord-banner')).not.toBeInTheDocument()
    expect(screen.queryByTestId('discord-modal')).not.toBeInTheDocument()
    // Not promotional, so not held
    expect(screen.getByTestId('update-modal')).toBeInTheDocument()
    expect(screen.getByTestId('survey')).toBeInTheDocument()
  })

  it('does the same while the account is loading', () => {
    useCurrentUser.mockReturnValue({ data: undefined })
    renderBoth()

    expect(screen.getByTestId('upgrade')).toBeInTheDocument()
    expect(screen.queryByTestId('discord-banner')).not.toBeInTheDocument()
  })

  it('shows the Discord invitations once setup is finished', () => {
    useCurrentUser.mockReturnValue({
      data: { ...newAccount, onboarding: { completedAt: new Date().toISOString() } },
    })
    renderBoth()

    expect(screen.getByTestId('upgrade')).toBeInTheDocument()
    expect(screen.getByTestId('discord-banner')).toBeInTheDocument()
    expect(screen.getByTestId('discord-modal')).toBeInTheDocument()
  })
})
