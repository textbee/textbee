import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { http, HttpResponse } from 'msw'
import { QueryClient } from '@tanstack/react-query'
import { renderWithProviders, screen, userEvent, waitFor } from '@/test/render'
import { API_BASE_URL, mockUser } from '@/test/fixtures'
import { server } from '@/test/msw/server'
import { ApiEndpoints } from '@/config/api'
import { queryKeys } from '@/lib/api'
import VerifyEmailPage from './page'

const { push, replace, toast, searchParams } = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  toast: vi.fn(),
  searchParams: { current: new URLSearchParams() },
}))

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace, refresh: vi.fn() }),
  useSearchParams: () => searchParams.current,
}))

vi.mock('../(components)/login-with-google', () => ({
  default: () => <button type='button'>Continue with Google</button>,
}))

vi.mock('@/hooks/use-toast', () => ({ toast, useToast: () => ({ toast }) }))

const endpoint = (path: string) => `${API_BASE_URL}${path}`

let currentEmail = 'bob@example.com'
let whoAmICalls = 0

const useEligibility = (body: Record<string, unknown> | null) =>
  server.use(
    http.get(endpoint(ApiEndpoints.auth.correctEmail()), () =>
      body
        ? HttpResponse.json(body)
        : HttpResponse.json({ message: 'Not Found' }, { status: 404 })
    )
  )

const useEmailStatus = (body: Record<string, unknown>) =>
  server.use(
    http.get(endpoint(ApiEndpoints.auth.sendEmailVerificationEmail()), () =>
      HttpResponse.json(body)
    )
  )

const useChangeResponse = (status: number, body: Record<string, unknown>) =>
  server.use(
    http.post(endpoint(ApiEndpoints.auth.correctEmail()), async ({ request }) => {
      if (status === 200) {
        const { newEmail } = (await request.json()) as { newEmail: string }
        currentEmail = newEmail
      }
      return HttpResponse.json(body, { status })
    })
  )

const renderPage = (
  query = 'verificationEmailSent=1',
  options?: Parameters<typeof renderWithProviders>[1]
) => {
  searchParams.current = new URLSearchParams(query)
  return renderWithProviders(<VerifyEmailPage />, options)
}

const findLine = (text: string) =>
  screen.findByText((_, el) => el?.tagName === 'P' && el.textContent === text)

const hintFor = (input: HTMLElement) =>
  document.getElementById(input.getAttribute('aria-describedby')!.split(' ')[0])

const fillAndSubmit = async (email: string) => {
  const input = await screen.findByLabelText('New email')
  await userEvent.clear(input)
  await userEvent.type(input, email)
  await userEvent.type(screen.getByLabelText('Password'), 'password123')
  await userEvent.click(
    screen.getByRole('button', { name: 'Change email and send link' })
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  currentEmail = 'bob@example.com'
  whoAmICalls = 0
  server.use(
    http.get(endpoint(ApiEndpoints.auth.whoAmI()), () => {
      whoAmICalls++
      return HttpResponse.json({
        data: { ...mockUser, email: currentEmail, emailVerifiedAt: null },
      })
    })
  )
})

afterEach(() => {
  vi.unstubAllEnvs()
  // @ts-ignore
  delete window.SupportHQWidget
})

describe('VerifyEmailPage address and fix link', () => {
  it('shows the stored address and the change link when eligible', async () => {
    useEligibility({ eligible: true })
    renderPage()

    const address = await screen.findByText('bob@example.com')
    expect(address.tagName).toBe('STRONG')
    expect(
      await findLine(
        'We sent a verification link to bob@example.com. Check your inbox and spam.'
      )
    ).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'Change it' })).toBeInTheDocument()
    expect(screen.queryByText(/contact support/i)).not.toBeInTheDocument()
  })

  it('shows the address without claiming a link in the default state', async () => {
    useEligibility({ eligible: true })
    renderPage('')

    const address = await screen.findByText('bob@example.com')
    expect(address.tagName).toBe('STRONG')
    expect(await findLine('Your account email is bob@example.com.')).toBeInTheDocument()
    expect(screen.queryByText(/we sent a verification link/i)).not.toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'Change it' })).toBeInTheDocument()
  })

  it('offers support instead when the account has activity', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPPORT_HQ_PROJECT_ID', 'test-project')
    const open = vi.fn()
    // @ts-ignore
    window.SupportHQWidget = { open }
    useEligibility({ eligible: false, reason: 'has_activity' })
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: 'Contact support' }))
    expect(open).toHaveBeenCalled()
    expect(screen.queryByRole('button', { name: 'Change it' })).not.toBeInTheDocument()
  })

  it('links to the support page when the chat is not configured', async () => {
    useEligibility({ eligible: false, reason: 'not_available' })
    renderPage()

    const link = await screen.findByRole('link', { name: 'Contact support' })
    expect(link).toHaveAttribute('href', '/dashboard/account/support')
  })

  it('offers a retry when the eligibility check fails', async () => {
    let fail = true
    let eligibilityCalls = 0
    server.use(
      http.get(endpoint(ApiEndpoints.auth.correctEmail()), () => {
        eligibilityCalls++
        return fail
          ? HttpResponse.json({ message: 'Server error' }, { status: 500 })
          : HttpResponse.json({ eligible: true })
      })
    )
    renderPage()

    expect(
      await screen.findByText(/could not check if you can change your email\./i)
    ).toBeInTheDocument()
    expect(screen.queryByText(/wrong email/i)).not.toBeInTheDocument()

    fail = false
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('button', { name: 'Change it' })).toBeInTheDocument()
    expect(eligibilityCalls).toBe(2)
    expect(screen.queryByText(/could not check/i)).not.toBeInTheDocument()
    expect(toast).not.toHaveBeenCalled()
  })

  it('warns about a typo and prefills the suggestion', async () => {
    currentEmail = 'bob@gmail.con'
    useEligibility({ eligible: true })
    renderPage()

    expect(
      await screen.findByText('This address looks like a typo. Did you mean bob@gmail.com?')
    ).toBeInTheDocument()
    await userEvent.click(
      await screen.findByRole('button', { name: 'Change to bob@gmail.com' })
    )
    expect(await screen.findByLabelText('New email')).toHaveValue('bob@gmail.com')
  })

  it('shows the typo warning without the fix button when not eligible', async () => {
    currentEmail = 'bob@gmail.con'
    useEligibility({ eligible: false, reason: 'has_activity' })
    renderPage()

    expect(await screen.findByText(/this address looks like a typo/i)).toBeInTheDocument()
    expect(await screen.findByText('Contact support')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /change to/i })).not.toBeInTheDocument()
  })

  it('opens the form from ?change=1', async () => {
    useEligibility({ eligible: true })
    renderPage('change=1')

    expect(await screen.findByLabelText('New email')).toHaveValue('')
    expect(screen.getByLabelText('Password')).toBeInTheDocument()
    expect(
      screen.getByText('We will send a new verification link to this address.')
    ).toBeInTheDocument()
  })
})

describe('VerifyEmailPage email change', () => {
  it('changes the email, refetches the user and shows the new address', async () => {
    useEligibility({ eligible: true })
    useChangeResponse(200, {
      message: 'We sent a verification link to ada@example.com.',
      email: 'ada@example.com',
      sent: true,
    })
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: 'Change it' }))
    const callsBefore = whoAmICalls
    await fillAndSubmit('ada@example.com')

    expect(await screen.findByText('ada@example.com')).toBeInTheDocument()
    await waitFor(() => expect(whoAmICalls).toBeGreaterThan(callsBefore))
    expect(toast).toHaveBeenCalledWith({
      title: 'Email changed. We sent a link to ada@example.com.',
    })
    expect(screen.queryByLabelText('New email')).not.toBeInTheDocument()
  })

  it('returns to the email sent state after a change from ?change=1', async () => {
    useEligibility({ eligible: true })
    useChangeResponse(200, {
      message: 'We sent a verification link to ada@example.com.',
      email: 'ada@example.com',
      sent: true,
    })
    renderPage('change=1')

    await fillAndSubmit('ada@example.com')
    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith('/verify-email?verificationEmailSent=true')
    )
  })

  it('shows the API message when the email could not be sent', async () => {
    const message =
      'Your email is now ada@example.com. Press resend to get the verification link.'
    useEligibility({ eligible: true })
    useChangeResponse(200, { message, email: 'ada@example.com', sent: false })
    renderPage('change=1')

    await fillAndSubmit('ada@example.com')
    expect(await screen.findByText(message)).toBeInTheDocument()
    expect(await findLine('Your account email is ada@example.com.')).toBeInTheDocument()
    expect(replace).not.toHaveBeenCalled()
    expect(toast).not.toHaveBeenCalled()
  })

  it('stops claiming a link in the email sent state when the change sent none', async () => {
    const message =
      'Your email is now ada@example.com. Press resend to get the verification link.'
    useEligibility({ eligible: true })
    useChangeResponse(200, { message, email: 'ada@example.com', sent: false })
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: 'Change it' }))
    await fillAndSubmit('ada@example.com')
    expect(await findLine('Your account email is ada@example.com.')).toBeInTheDocument()
    expect(screen.getByText(message)).toBeInTheDocument()
    expect(screen.queryByText(/we sent a verification link/i)).not.toBeInTheDocument()
  })

  it('shows a 409 error under the email field', async () => {
    useEligibility({ eligible: true })
    useChangeResponse(409, {
      error: 'This email is already in use. Sign in with it instead.',
    })
    renderPage('change=1')

    await fillAndSubmit('ada@example.com')
    expect(
      await screen.findByText('This email is already in use. Sign in with it instead.')
    ).toBeInTheDocument()
    expect(screen.getByLabelText('New email')).toHaveAttribute('aria-invalid', 'true')
  })

  it('shows a wrong password under the password field', async () => {
    useEligibility({ eligible: true })
    useChangeResponse(400, { error: 'Your password is incorrect.' })
    renderPage('change=1')

    await fillAndSubmit('ada@example.com')
    expect(await screen.findByText('Your password is incorrect.')).toBeInTheDocument()
    expect(screen.getByLabelText('Password')).toHaveAttribute('aria-invalid', 'true')
  })

  it('shows the 429 text from the API', async () => {
    useEligibility({ eligible: true })
    useChangeResponse(429, {
      error: 'Too many email changes. Try again tomorrow or contact support.',
    })
    renderPage('change=1')

    await fillAndSubmit('ada@example.com')
    expect(
      await screen.findByText(
        'Too many email changes. Try again tomorrow or contact support.'
      )
    ).toBeInTheDocument()
  })

  it('falls back to a generic text for a 429 without an error field', async () => {
    useEligibility({ eligible: true })
    useChangeResponse(429, {
      statusCode: 429,
      message: 'ThrottlerException: Too Many Requests',
    })
    renderPage('change=1')

    await fillAndSubmit('ada@example.com')
    expect(
      await screen.findByText('Too many requests. Try again later.')
    ).toBeInTheDocument()
  })

  it('shows the typo hint in the form and submits the typed address', async () => {
    useEligibility({ eligible: true })
    let posted: unknown
    server.use(
      http.post(endpoint(ApiEndpoints.auth.correctEmail()), async ({ request }) => {
        posted = await request.json()
        return HttpResponse.json({
          message: 'We sent a verification link to ada@gmail.con.',
          email: 'ada@gmail.con',
          sent: true,
        })
      })
    )
    renderPage('change=1')

    await userEvent.type(await screen.findByLabelText('New email'), 'ada@gmail.con')
    await userEvent.tab()
    expect(await screen.findByText(/did you mean ada@gmail\.com\?/i)).toBeInTheDocument()
    await userEvent.type(screen.getByLabelText('Password'), 'password123')
    await userEvent.click(
      screen.getByRole('button', { name: 'Change email and send link' })
    )
    await waitFor(() =>
      expect(posted).toEqual({ newEmail: 'ada@gmail.con', currentPassword: 'password123' })
    )
  })

  it('keeps a reserved line for the typo hint so the form does not move', async () => {
    useEligibility({ eligible: true })
    renderPage('change=1')

    const input = await screen.findByLabelText('New email')
    expect(hintFor(input)).toHaveClass('min-h-5')
    await userEvent.type(input, 'ada@gmail.con')
    await userEvent.tab()
    await screen.findByText(/did you mean ada@gmail\.com\?/i)
    expect(hintFor(input)).toHaveClass('min-h-5')
  })

  it('shows the limit message from the API when the link was not sent', async () => {
    const message =
      'Your email is now ada@example.com. You have reached the limit for verification emails. Try again tomorrow or contact support.'
    useEligibility({ eligible: true })
    useChangeResponse(200, { message, email: 'ada@example.com', sent: false })
    renderPage('change=1')

    await fillAndSubmit('ada@example.com')
    expect(await screen.findByText(message)).toBeInTheDocument()
    expect(replace).not.toHaveBeenCalled()
  })

  it('closes the form and clears its fields and errors on Cancel', async () => {
    useEligibility({ eligible: true })
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: 'Change it' }))
    await userEvent.type(await screen.findByLabelText('New email'), 'ada@example.com')
    await userEvent.click(
      screen.getByRole('button', { name: 'Change email and send link' })
    )
    expect(await screen.findByText('Enter your password')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByLabelText('New email')).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Change it' }))
    expect(await screen.findByLabelText('New email')).toHaveValue('')
    expect(screen.queryByText('Enter your password')).not.toBeInTheDocument()
  })

  it('focuses New email when the form opens from the link', async () => {
    useEligibility({ eligible: true })
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: 'Change it' }))
    await waitFor(() => expect(screen.getByLabelText('New email')).toHaveFocus())
  })

  it('focuses New email when the form opens from the typo warning', async () => {
    currentEmail = 'bob@gmail.con'
    useEligibility({ eligible: true })
    renderPage()

    await userEvent.click(
      await screen.findByRole('button', { name: 'Change to bob@gmail.com' })
    )
    await waitFor(() => expect(screen.getByLabelText('New email')).toHaveFocus())
  })

  it('focuses New email when the form opens from ?change=1', async () => {
    useEligibility({ eligible: true })
    renderPage('change=1')

    await waitFor(() => expect(screen.getByLabelText('New email')).toHaveFocus())
  })

  it('refetches eligibility and the user after a 403 and closes the form', async () => {
    let eligibility: Record<string, unknown> = { eligible: true }
    let eligibilityCalls = 0
    server.use(
      http.get(endpoint(ApiEndpoints.auth.correctEmail()), () => {
        eligibilityCalls++
        return HttpResponse.json(eligibility)
      })
    )
    useChangeResponse(403, { error: 'Contact support to change your email.' })
    renderPage('change=1')

    await screen.findByLabelText('New email')
    const userCallsBefore = whoAmICalls
    const eligibilityCallsBefore = eligibilityCalls
    eligibility = { eligible: false, reason: 'has_activity' }
    await fillAndSubmit('ada@example.com')

    await waitFor(() => expect(eligibilityCalls).toBeGreaterThan(eligibilityCallsBefore))
    await waitFor(() => expect(whoAmICalls).toBeGreaterThan(userCallsBefore))
    expect(await screen.findByText('Contact support')).toBeInTheDocument()
    expect(screen.queryByLabelText('New email')).not.toBeInTheDocument()
  })
})

describe('VerifyEmailPage signed out', () => {
  it('verifies a link without calling who-am-i', async () => {
    let posted: unknown
    server.use(
      http.post(endpoint(ApiEndpoints.auth.verifyEmail()), async ({ request }) => {
        posted = await request.json()
        return HttpResponse.json({ message: 'Email verified successfully' })
      })
    )
    renderPage('userId=user_test_1&verificationCode=abc', { session: null })

    expect(
      await screen.findByText('Your email has been successfully verified')
    ).toBeInTheDocument()
    expect(posted).toEqual({ userId: 'user_test_1', verificationCode: 'abc' })
    expect(whoAmICalls).toBe(0)
  })

  it('does not show a cached account or check eligibility without a session', async () => {
    let eligibilityCalls = 0
    server.use(
      http.get(endpoint(ApiEndpoints.auth.correctEmail()), () => {
        eligibilityCalls++
        return HttpResponse.json({ eligible: true })
      })
    )
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    queryClient.setQueryData(queryKeys.currentUser, {
      ...mockUser,
      email: 'bob@example.com',
      emailVerifiedAt: null,
    })
    renderPage('verificationEmailSent=1', { session: null, queryClient })

    expect(
      await screen.findByText(/we've sent you a verification email/i)
    ).toBeInTheDocument()
    expect(screen.queryByText('bob@example.com')).not.toBeInTheDocument()
    expect(eligibilityCalls).toBe(0)
    expect(whoAmICalls).toBe(0)
  })
})

describe('VerifyEmailPage readable errors', () => {
  it('shows the API error text when the wait is not known', async () => {
    useEligibility({ eligible: true })
    server.use(
      http.post(endpoint(ApiEndpoints.auth.sendEmailVerificationEmail()), () =>
        HttpResponse.json(
          { error: 'You can request another verification email in 3 minutes.' },
          { status: 429 }
        )
      )
    )
    renderPage()

    await userEvent.click(await screen.findByRole('button', { name: 'Click to resend' }))
    expect(
      await screen.findByText(
        'You can request another verification email in 3 minutes.'
      )
    ).toBeInTheDocument()
  })

  it('shows the API error text when a verification link is stale', async () => {
    useEligibility({ eligible: true })
    server.use(
      http.post(endpoint(ApiEndpoints.auth.verifyEmail()), () =>
        HttpResponse.json(
          { error: 'This link is for a previous email address. Request a new link.' },
          { status: 400 }
        )
      )
    )
    renderPage('userId=user_test_1&verificationCode=abc')

    expect(
      await screen.findByText(
        'This link is for a previous email address. Request a new link.'
      )
    ).toBeInTheDocument()
  })
})

describe('VerifyEmailPage resend wait and help', () => {
  beforeEach(() => useEligibility({ eligible: true }))

  it.each([
    ['verificationEmailSent=1', 'Click to resend'],
    ['', 'Send Verification Email'],
  ])('counts down, then allows a resend (%s)', async (query, label) => {
    useEmailStatus({ sentCount: 1, retryAfterSeconds: 2 })
    renderPage(query)

    const button = await screen.findByRole('button', { name: /Resend in 0:0[12]/ })
    expect(button).toBeDisabled()
    expect(
      await screen.findByRole('button', { name: label }, { timeout: 4000 })
    ).toBeEnabled()
    expect(screen.getByRole('status')).toHaveTextContent(
      'You can resend the email now.'
    )
  })

  it('shows the error when the wait on screen is over and cannot be read again', async () => {
    let reads = 0
    server.use(
      http.get(endpoint(ApiEndpoints.auth.sendEmailVerificationEmail()), () =>
        ++reads === 1
          ? HttpResponse.json({ sentCount: 1, retryAfterSeconds: 1 })
          : HttpResponse.json({}, { status: 500 })
      ),
      http.post(endpoint(ApiEndpoints.auth.sendEmailVerificationEmail()), () =>
        HttpResponse.json(
          { error: 'You can request another verification email in 3 minutes.' },
          { status: 429 }
        )
      )
    )
    renderPage()

    await screen.findByRole('button', { name: /Resend in/ })
    await userEvent.click(
      await screen.findByRole(
        'button',
        { name: 'Click to resend' },
        { timeout: 4000 }
      )
    )
    expect(await screen.findByText(/You can request another/)).toBeInTheDocument()
  })

  it('starts the next countdown after a resend', async () => {
    let sent = 1
    server.use(
      http.get(endpoint(ApiEndpoints.auth.sendEmailVerificationEmail()), () =>
        HttpResponse.json({
          sentCount: sent,
          retryAfterSeconds: sent === 1 ? 0 : 180,
        })
      ),
      http.post(endpoint(ApiEndpoints.auth.sendEmailVerificationEmail()), () => {
        sent++
        return HttpResponse.json({ message: 'Email verification email sent' })
      })
    )
    renderPage()

    await userEvent.click(
      await screen.findByRole('button', { name: 'Click to resend' })
    )
    expect(
      await screen.findByRole('button', { name: /Resend in (3:00|2:5\d)/ })
    ).toBeDisabled()
  })

  it('shows the countdown, not an error, when the API says to wait', async () => {
    let refused = false
    server.use(
      http.get(endpoint(ApiEndpoints.auth.sendEmailVerificationEmail()), () =>
        HttpResponse.json({ sentCount: 2, retryAfterSeconds: refused ? 180 : 0 })
      ),
      http.post(endpoint(ApiEndpoints.auth.sendEmailVerificationEmail()), () => {
        refused = true
        return HttpResponse.json(
          { error: 'You can request another verification email in 3 minutes.' },
          { status: 429 }
        )
      })
    )
    renderPage()

    await userEvent.click(
      await screen.findByRole('button', { name: 'Click to resend' })
    )
    expect(
      await screen.findByRole('button', { name: /Resend in/ })
    ).toBeDisabled()
    expect(screen.queryByText(/You can request another/)).toBeNull()
  })

  it('clears an earlier error after a resend works', async () => {
    let calls = 0
    server.use(
      http.post(endpoint(ApiEndpoints.auth.sendEmailVerificationEmail()), () =>
        ++calls === 1
          ? HttpResponse.json(
              { error: 'We could not send the email.' },
              { status: 422 }
            )
          : HttpResponse.json({ message: 'Email verification email sent' })
      )
    )
    renderPage('')

    const button = await screen.findByRole('button', {
      name: 'Send Verification Email',
    })
    await userEvent.click(button)
    expect(await screen.findByText('We could not send the email.')).toBeInTheDocument()
    await userEvent.click(button)
    await waitFor(() =>
      expect(screen.queryByText('We could not send the email.')).toBeNull()
    )
  })

  it('keeps the resend button when the API has no status endpoint', async () => {
    let answered = false
    server.use(
      http.get(endpoint(ApiEndpoints.auth.sendEmailVerificationEmail()), () => {
        answered = true
        return HttpResponse.json({ message: 'Not Found' }, { status: 404 })
      })
    )
    renderPage()
    await waitFor(() => expect(answered).toBe(true))

    expect(
      await screen.findByRole('button', { name: 'Click to resend' })
    ).toBeEnabled()
    expect(screen.queryByText('Still no email?')).not.toBeInTheDocument()
  })

  it('shows no help after one resend', async () => {
    useEmailStatus({
      sentCount: 2,
      retryAfterSeconds: 180,
      sender: 'notifications@example.com',
    })
    renderPage()

    await screen.findByRole('button', { name: /Resend in/ })
    expect(screen.queryByText('Still no email?')).not.toBeInTheDocument()
  })

  it('offers a Gmail search and Google sign-in to a Gmail address after two resends', async () => {
    vi.stubEnv('NEXT_PUBLIC_GOOGLE_CLIENT_ID', 'client-id')
    currentEmail = 'bob@gmail.com'
    useEmailStatus({
      sentCount: 3,
      retryAfterSeconds: 300,
      sender: 'notifications@example.com',
    })
    renderPage()

    expect(await screen.findByText('Still no email?')).toBeInTheDocument()
    expect(screen.getByText('notifications@example.com')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Search in Gmail' })).toHaveAttribute(
      'href',
      'https://mail.google.com/mail/#search/in%3Aanywhere%20from%3Anotifications%40example.com'
    )
    expect(
      screen.getByRole('button', { name: 'Continue with Google' })
    ).toBeInTheDocument()
  })

  it('shows the help when the daily maximum is reached on a new address', async () => {
    useEmailStatus({ sentCount: 2, retryAfterSeconds: 12000 })
    renderPage()

    expect(await screen.findByText('Still no email?')).toBeInTheDocument()
    expect(
      screen.getByRole('button', { name: 'Resend in 3 h 20 min' })
    ).toBeDisabled()
  })

  it('leaves Google sign-in out for a Gmail address with a tag', async () => {
    vi.stubEnv('NEXT_PUBLIC_GOOGLE_CLIENT_ID', 'client-id')
    currentEmail = 'bob+sms@gmail.com'
    useEmailStatus({ sentCount: 3, retryAfterSeconds: 300 })
    renderPage()

    expect(await screen.findByText('Still no email?')).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Continue with Google' })
    ).toBeNull()
  })

  it('leaves the Google options out for other addresses', async () => {
    vi.stubEnv('NEXT_PUBLIC_GOOGLE_CLIENT_ID', 'client-id')
    useEmailStatus({
      sentCount: 3,
      retryAfterSeconds: 300,
      sender: 'notifications@example.com',
    })
    renderPage()

    expect(await screen.findByText('Still no email?')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Search in Gmail' })).toBeNull()
    expect(
      screen.queryByRole('button', { name: 'Continue with Google' })
    ).toBeNull()
  })

  it('leaves Google sign-in out when it is not configured', async () => {
    vi.stubEnv('NEXT_PUBLIC_GOOGLE_CLIENT_ID', '')
    currentEmail = 'bob@gmail.com'
    useEmailStatus({ sentCount: 3, retryAfterSeconds: 300 })
    renderPage()

    expect(await screen.findByText('Still no email?')).toBeInTheDocument()
    expect(
      screen.queryByRole('button', { name: 'Continue with Google' })
    ).toBeNull()
  })
})
