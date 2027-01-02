import { describe, expect, it } from 'vitest'
import { delay, http, HttpResponse } from 'msw'
import userEvent from '@testing-library/user-event'
import { renderWithProviders, screen, waitFor } from '@/test/render'
import { server } from '@/test/msw/server'
import { API_BASE_URL, mockUser } from '@/test/fixtures'
import { Toaster } from '@/components/ui/toaster'
import GetStartedCard from './index'

// Fail-closed policy: the checklist may only render from complete data. A
// backend failure must never show a fresh user "stuck on Verify your email".

describe('GetStartedCard states', () => {
  it('renders the error card with retry when whoAmI fails (no checklist)', async () => {
    server.use(
      http.get(`${API_BASE_URL}/auth/who-am-i`, () =>
        HttpResponse.json({ message: 'down' }, { status: 500 })
      )
    )

    renderWithProviders(<GetStartedCard />)

    await waitFor(() =>
      expect(
        screen.getByText(/Couldn't load your setup status/)
      ).toBeInTheDocument()
    )
    expect(screen.getByRole('button', { name: /retry/i })).toBeInTheDocument()
    // Never render steps computed from missing data.
    expect(screen.queryByText('Verify your email')).not.toBeInTheDocument()
  })

  it('renders progress and the active step for a mid-funnel user', async () => {
    server.use(
      http.get(`${API_BASE_URL}/auth/who-am-i`, () =>
        HttpResponse.json({
          data: { ...mockUser, emailVerifiedAt: null, onboardingCompletedAt: null },
        })
      )
    )

    renderWithProviders(<GetStartedCard />)

    // 5 of 6 done (only verify_email pending with the default fixtures).
    await waitFor(() =>
      expect(screen.getByText('5 of 6')).toBeInTheDocument()
    )
    expect(screen.getByRole('progressbar')).toBeInTheDocument()
    // The active step is expanded with its inline resend action.
    expect(screen.getByText('Verify your email')).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: /resend email/i })
    ).toBeInTheDocument()
    // The user's email address is surfaced.
    expect(screen.getByText(mockUser.email)).toBeInTheDocument()
  })

  it('shows full progress for an all-done user (before auto-complete lands)', async () => {
    renderWithProviders(<GetStartedCard />)

    await waitFor(() => expect(screen.getByText('6 of 6')).toBeInTheDocument())
    expect(screen.getByText('All steps complete!')).toBeInTheDocument()
  })

  // Reopening a finished step used to render an empty row: the body was gated
  // on the step NOT being done. Someone who wanted to replace a leaked or lost
  // API key had no route back to that action from the checklist.
  it('lets a completed API key step be reopened to generate another key', async () => {
    const user = userEvent.setup()
    renderWithProviders(<GetStartedCard />)

    await waitFor(() => expect(screen.getByText('6 of 6')).toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'Generate an API key' }))

    // The action is back, and says plainly that it makes an additional key.
    expect(
      await screen.findByRole('button', { name: /generate another api key/i })
    ).toBeInTheDocument()
    expect(screen.getByText(/You already have a key/)).toBeInTheDocument()
  })

  // The counterpart to the test above. Allowing a done step to stay selected
  // must not break the original behaviour: if the step you are sitting on
  // completes underneath you (the card polls), the selection should move on
  // rather than stranding you on a finished step.
  it('advances off a step that completes while you are sitting on it', async () => {
    const user = userEvent.setup()
    let apiKeyCount = 0
    server.use(
      http.get(`${API_BASE_URL}/gateway/stats`, () =>
        HttpResponse.json({
          data: {
            totalSentSMSCount: 0,
            totalReceivedSMSCount: 0,
            totalDeviceCount: 0,
            totalApiKeyCount: apiKeyCount,
          },
        })
      )
    )

    renderWithProviders(<GetStartedCard />)

    // Done with these stats: verify_email (fixture user is verified) and
    // choose_plan (fixture subscription is a paid plan).
    await waitFor(() => expect(screen.getByText('2 of 6')).toBeInTheDocument())

    await user.click(screen.getByRole('button', { name: 'Generate an API key' }))
    expect(
      await screen.findByRole('button', { name: /^generate api key$/i })
    ).toBeInTheDocument()

    // The key now exists; the next poll completes the step under the user.
    apiKeyCount = 3

    await waitFor(
      () => expect(screen.getByText('3 of 6')).toBeInTheDocument(),
      { timeout: 15000 }
    )

    // The selection moved on rather than stranding the user on a finished
    // step, so that step's action is no longer the one being offered.
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: /^generate api key$/i })
      ).not.toBeInTheDocument()
    )
  }, 20000)

  it('keeps the API key wording while the settings route does not exist', async () => {
    renderWithProviders(<GetStartedCard />)
    await waitFor(() => expect(screen.getByText('6 of 6')).toBeInTheDocument())
    expect(screen.getByText('Generate an API key')).toBeInTheDocument()
    expect(screen.getByText('Register your device')).toBeInTheDocument()
    expect(screen.queryByText('Connect your phone')).not.toBeInTheDocument()
  })

  it('keeps the API key wording while sign-in is off for the account', async () => {
    server.use(
      http.get(`${API_BASE_URL}/auth/device-link-settings`, () =>
        HttpResponse.json({ data: { enabled: false, defaultTab: 'code' } })
      )
    )
    renderWithProviders(<GetStartedCard />)
    await waitFor(() => expect(screen.getByText('6 of 6')).toBeInTheDocument())
    expect(screen.getByText('Generate an API key')).toBeInTheDocument()
    expect(screen.queryByText('Connect your phone')).not.toBeInTheDocument()
  })

  it('uses the sign-in wording while sign-in is on for the account', async () => {
    server.use(
      http.get(`${API_BASE_URL}/auth/device-link-settings`, () =>
        HttpResponse.json({ data: { enabled: true, defaultTab: 'code' } })
      ),
      // The settings answer is there before the steps show
      http.get(`${API_BASE_URL}/auth/who-am-i`, async () => {
        await delay(150)
        return HttpResponse.json({ data: mockUser })
      })
    )
    renderWithProviders(<GetStartedCard />)
    expect(await screen.findByText('Connect your phone')).toBeInTheDocument()
    expect(screen.getByText(/ of 5$/)).toBeInTheDocument()
    expect(screen.queryByText('Create an API key for your code')).not.toBeInTheDocument()
    expect(screen.queryByText('Generate an API key')).not.toBeInTheDocument()
  })

  it('waits for a late settings answer and then uses the sign-in mode', async () => {
    let answered = false
    server.use(
      http.get(`${API_BASE_URL}/auth/device-link-settings`, async () => {
        await delay(300)
        answered = true
        return HttpResponse.json({ data: { enabled: true, defaultTab: 'code' } })
      })
    )
    renderWithProviders(<GetStartedCard />)
    expect(await screen.findByText('Connect your phone')).toBeInTheDocument()
    // The steps showed only after the answer, so they never changed on screen
    expect(answered).toBe(true)
    expect(screen.queryByText('Create an API key for your code')).not.toBeInTheDocument()
    expect(screen.queryByText('Generate an API key')).not.toBeInTheDocument()
  })

  it('uses the sign-in mode when the settings query fails', async () => {
    server.use(
      http.get(`${API_BASE_URL}/auth/device-link-settings`, () =>
        HttpResponse.json({ message: 'down' }, { status: 500 })
      )
    )
    renderWithProviders(<GetStartedCard />)
    expect(await screen.findByText('Connect your phone')).toBeInTheDocument()
    expect(screen.queryByText('Generate an API key')).not.toBeInTheDocument()
  })

  // No phone yet, so the download step is still open
  const noDeviceStats = http.get(`${API_BASE_URL}/gateway/stats`, () =>
    HttpResponse.json({
      data: {
        totalSentSMSCount: 0,
        totalReceivedSMSCount: 0,
        totalDeviceCount: 0,
        totalApiKeyCount: 0,
      },
    })
  )

  // A user who connected by sign-in and has no key of their own
  const signedInNoKey = (user: Record<string, unknown>) => {
    const patches: unknown[] = []
    server.use(
      http.get(`${API_BASE_URL}/auth/device-link-settings`, () =>
        HttpResponse.json({ data: { enabled: true, defaultTab: 'code' } })
      ),
      http.get(`${API_BASE_URL}/auth/who-am-i`, async () => {
        await delay(150)
        return HttpResponse.json({ data: { ...mockUser, ...user } })
      }),
      http.get(`${API_BASE_URL}/gateway/stats`, () =>
        HttpResponse.json({
          data: {
            totalSentSMSCount: 1,
            totalReceivedSMSCount: 0,
            totalDeviceCount: 1,
            totalApiKeyCount: 0,
          },
        })
      ),
      http.patch(`${API_BASE_URL}/auth/onboarding`, async ({ request }) => {
        patches.push(await request.json())
        return HttpResponse.json({ data: {} })
      })
    )
    return patches
  }

  // The server's own order puts the key step after the download step
  it('skips to the next step shown while sign-in is on', async () => {
    const user = userEvent.setup()
    const patches = signedInNoKey({ onboarding: { currentStepId: 'download_app' } })
    server.use(noDeviceStats)
    renderWithProviders(<GetStartedCard />)

    // The sign-in order is on screen before the click
    expect(await screen.findByText('Connect your phone')).toBeInTheDocument()
    await user.click(await screen.findByRole('button', { name: /Skip/ }))

    await waitFor(() =>
      expect(patches).toContainEqual({
        skipStepId: 'download_app',
        currentStepId: 'register_device',
      })
    )
  })

  // Earlier dashboards left sign-in users on the key step
  it('opens the first open step for a user saved on the old key step', async () => {
    signedInNoKey({
      onboarding: { currentStepId: 'api_key', skippedStepIds: ['api_key'] },
    })
    server.use(noDeviceStats)
    renderWithProviders(<GetStartedCard />)

    expect(await screen.findByText(/ of 5$/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Download APK/ })).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: /generate api key/i })
    ).not.toBeInTheDocument()
  })

  it('completes setup without a key while sign-in is on', async () => {
    const patches = signedInNoKey({ onboarding: { currentStepId: 'choose_plan' } })
    renderWithProviders(<GetStartedCard />)

    await waitFor(() => expect(patches).toContainEqual({ complete: true }))
  })

  it('completes an account from before 2026 that has a device and sent SMS but no key', async () => {
    const patches: unknown[] = []
    server.use(
      http.get(`${API_BASE_URL}/auth/who-am-i`, () =>
        HttpResponse.json({
          data: { ...mockUser, createdAt: '2025-06-01T00:00:00.000Z' },
        })
      ),
      http.get(`${API_BASE_URL}/gateway/stats`, () =>
        HttpResponse.json({
          data: {
            totalSentSMSCount: 5,
            totalReceivedSMSCount: 0,
            totalDeviceCount: 1,
            totalApiKeyCount: 0,
          },
        })
      ),
      http.patch(`${API_BASE_URL}/auth/onboarding`, async ({ request }) => {
        patches.push(await request.json())
        return HttpResponse.json({ data: {} })
      })
    )
    renderWithProviders(<GetStartedCard />)

    await waitFor(() => expect(patches).toContainEqual({ complete: true }))
  })

  it('keeps the key step required with a skipped key while sign-in is off', async () => {
    const patches: unknown[] = []
    server.use(
      http.get(`${API_BASE_URL}/auth/who-am-i`, () =>
        HttpResponse.json({
          data: {
            ...mockUser,
            onboarding: { currentStepId: 'api_key', skippedStepIds: ['api_key'] },
          },
        })
      ),
      http.get(`${API_BASE_URL}/gateway/stats`, () =>
        HttpResponse.json({
          data: {
            totalSentSMSCount: 1,
            totalReceivedSMSCount: 0,
            totalDeviceCount: 1,
            totalApiKeyCount: 0,
          },
        })
      ),
      http.patch(`${API_BASE_URL}/auth/onboarding`, async ({ request }) => {
        patches.push(await request.json())
        return HttpResponse.json({ data: {} })
      })
    )
    renderWithProviders(<GetStartedCard />)

    await waitFor(() => expect(screen.getByText('5 of 6')).toBeInTheDocument())
    expect(
      screen.getByRole('button', { name: /^generate api key$/i })
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Skip/ })).not.toBeInTheDocument()
    // Give the auto-complete effects a chance to run
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(patches).not.toContainEqual({ complete: true })
  })

  it('tells the user when a skip fails', async () => {
    const user = userEvent.setup()
    signedInNoKey({ onboarding: { currentStepId: 'download_app' } })
    server.use(
      noDeviceStats,
      http.patch(`${API_BASE_URL}/auth/onboarding`, () =>
        HttpResponse.json({ message: 'down' }, { status: 500 })
      )
    )
    renderWithProviders(
      <>
        <GetStartedCard />
        <Toaster />
      </>
    )

    await user.click(await screen.findByRole('button', { name: /Skip/ }))

    expect(
      await screen.findByText('Could not update setup. Try again.')
    ).toBeInTheDocument()
  })
})
