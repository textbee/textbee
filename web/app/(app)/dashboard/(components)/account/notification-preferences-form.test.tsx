import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import NotificationPreferencesForm from './notification-preferences-form'

const { toast, mutate, state } = vi.hoisted(() => ({
  toast: vi.fn(),
  mutate: vi.fn(),
  state: {
    user: {} as Record<string, unknown> | undefined,
    isLoading: false,
    isError: false,
    refetch: vi.fn(),
  },
}))

vi.mock('@/hooks/use-toast', () => ({ useToast: () => ({ toast }) }))

vi.mock('@/lib/api', () => ({
  useCurrentUser: () => ({
    data: state.user,
    isLoading: state.isLoading,
    isError: state.isError,
    refetch: state.refetch,
  }),
  useUpdateNotificationPreferences: () => ({ mutate, isPending: false }),
}))

const offlineSwitch = () =>
  screen.getByRole('switch', { name: 'Email me when a device goes offline' })

describe('NotificationPreferencesForm', () => {
  beforeEach(() => {
    mutate.mockReset()
    toast.mockReset()
    state.user = { email: 'ada@example.com' }
    state.isLoading = false
    state.isError = false
  })

  it('shows the switch on when the account has no setting', () => {
    render(<NotificationPreferencesForm />)

    expect(offlineSwitch()).toHaveAttribute('aria-checked', 'true')
  })

  it('shows the switch off when the account turned it off', () => {
    state.user = { notificationPreferences: { deviceOfflineEmail: false } }
    render(<NotificationPreferencesForm />)

    expect(offlineSwitch()).toHaveAttribute('aria-checked', 'false')
  })

  it('saves the new value and confirms it', () => {
    render(<NotificationPreferencesForm />)

    fireEvent.click(offlineSwitch())

    expect(mutate).toHaveBeenCalledWith(
      { deviceOfflineEmail: false },
      expect.anything()
    )
    mutate.mock.calls[0][1].onSuccess()
    expect(toast).toHaveBeenCalledWith({ title: 'Offline emails turned off' })
  })

  it('says why saving failed', () => {
    render(<NotificationPreferencesForm />)

    fireEvent.click(offlineSwitch())
    mutate.mock.calls[0][1].onError(new Error('offline'))

    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({
        variant: 'destructive',
        title: 'Could not save your setting',
      })
    )
  })

  it('offers to turn product emails on when the account unsubscribed', () => {
    state.user = { emailPreferences: { productEmails: false } }
    render(<NotificationPreferencesForm />)

    fireEvent.click(screen.getByRole('button', { name: 'Turn product emails on' }))

    expect(mutate).toHaveBeenCalledWith(
      { productEmails: true },
      expect.anything()
    )
  })

  it('shows no product email note for an account that did not unsubscribe', () => {
    render(<NotificationPreferencesForm />)

    expect(
      screen.queryByRole('button', { name: 'Turn product emails on' })
    ).not.toBeInTheDocument()
  })

  it('lets the reader retry when the account does not load', () => {
    state.user = undefined
    state.isError = true
    render(<NotificationPreferencesForm />)

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))

    expect(state.refetch).toHaveBeenCalled()
  })
})
