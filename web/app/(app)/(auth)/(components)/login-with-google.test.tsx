import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import LoginWithGoogle from './login-with-google'
import { readLastLoginMethod, saveLastLoginMethod } from '@/lib/last-login-method'

const signIn = vi.fn()
const toast = vi.hoisted(() => vi.fn())
vi.mock('@/hooks/use-toast', () => ({ toast }))
vi.mock('next-auth/react', () => ({
  signIn: (...a: unknown[]) => signIn(...a),
  getSession: () => Promise.resolve(null),
}))
const push = vi.hoisted(() => vi.fn())
const search = vi.hoisted(() => ({ value: '' }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push }),
  useSearchParams: () => new URLSearchParams(search.value),
}))
const google = vi.hoisted(() => ({ credential: 'token' }))
const loadPage = vi.hoisted(() => vi.fn())
vi.mock('@/lib/device-link', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/device-link')>()),
  loadPage,
}))

vi.mock('next-themes', () => ({ useTheme: () => ({ resolvedTheme: 'light' }) }))
vi.mock('@react-oauth/google', () => ({
  GoogleOAuthProvider: ({ children }: { children: React.ReactNode }) => children,
  GoogleLogin: ({
    onSuccess,
    useOneTap,
    login_hint,
  }: {
    onSuccess: (response: { credential: string }) => void
    useOneTap: boolean
    login_hint?: string
  }) => (
    <button
      data-one-tap={useOneTap}
      data-hint={login_hint}
      onClick={() => onSuccess({ credential: google.credential })}
    >
      Google
    </button>
  ),
}))

describe('LoginWithGoogle last used', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    window.localStorage.clear()
    vi.stubEnv('NEXT_PUBLIC_GOOGLE_CLIENT_ID', 'client-id')
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      }
    )
  })

  it('shows the label when Google was last used', async () => {
    saveLastLoginMethod('google')
    render(<LoginWithGoogle showLastUsed />)
    expect(await screen.findByText('Last used')).toBeInTheDocument()
  })

  it('hides the label after a password login', async () => {
    saveLastLoginMethod('password')
    render(<LoginWithGoogle showLastUsed />)
    await screen.findByRole('button', { name: 'Google' })
    expect(screen.queryByText('Last used')).not.toBeInTheDocument()
  })

  it('hides the label where it is not asked for', async () => {
    saveLastLoginMethod('google')
    render(<LoginWithGoogle />)
    await screen.findByRole('button', { name: 'Google' })
    expect(screen.queryByText('Last used')).not.toBeInTheDocument()
  })

  it('saves the method after a successful sign-in', async () => {
    signIn.mockResolvedValue({ error: null, ok: true })
    render(<LoginWithGoogle />)
    await userEvent.click(await screen.findByRole('button', { name: 'Google' }))
    await waitFor(() => expect(readLastLoginMethod()).toBe('google'))
  })

  it('does not save the method after a failed sign-in', async () => {
    signIn.mockResolvedValue({ error: 'failed', ok: false })
    render(<LoginWithGoogle />)
    await userEvent.click(await screen.findByRole('button', { name: 'Google' }))
    await waitFor(() => expect(signIn).toHaveBeenCalled())
    expect(readLastLoginMethod()).toBeNull()
  })
})

describe('LoginWithGoogle errors', () => {
  const MESSAGE =
    'This email is linked to another Google account. Sign in with your password or reset it.'

  beforeEach(() => {
    vi.clearAllMocks()
    window.localStorage.clear()
    vi.stubEnv('NEXT_PUBLIC_GOOGLE_CLIENT_ID', 'client-id')
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      }
    )
  })

  it('shows the message the API returned', async () => {
    signIn.mockResolvedValue({ error: MESSAGE, ok: false, status: 401 })
    render(<LoginWithGoogle />)
    await userEvent.click(await screen.findByRole('button', { name: 'Google' }))

    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({ description: MESSAGE, variant: 'destructive' })
      )
    )
  })

  it('keeps the generic message for other failures', async () => {
    signIn.mockResolvedValue({ error: 'CredentialsSignin', ok: false, status: 401 })
    render(<LoginWithGoogle />)
    await userEvent.click(await screen.findByRole('button', { name: 'Google' }))

    await waitFor(() =>
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({
          description: 'Could not sign you in with Google',
          variant: 'destructive',
        })
      )
    )
  })
})

describe('LoginWithGoogle after sign-in', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubEnv('NEXT_PUBLIC_GOOGLE_CLIENT_ID', 'client-id')
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      }
    )
  })

  it('reaches the phone sign-in page with a full page load', async () => {
    search.value = `redirect=${encodeURIComponent('/link-device?code=K7QX-2M9P')}`
    signIn.mockResolvedValue({ error: null, ok: true })
    try {
      render(<LoginWithGoogle />)
      await userEvent.click(await screen.findByRole('button', { name: 'Google' }))
      await waitFor(() =>
        expect(loadPage).toHaveBeenCalledWith('/link-device?code=K7QX-2M9P')
      )
      expect(push).not.toHaveBeenCalled()
    } finally {
      search.value = ''
    }
  })

  it('never follows the address the login library answers with', async () => {
    search.value = `redirect=${encodeURIComponent('/link-device?code=K7QX-2M9P')}`
    signIn.mockResolvedValue({ error: null, ok: true, url: 'https://textbee.dev/login' })
    try {
      render(<LoginWithGoogle />)
      await userEvent.click(await screen.findByRole('button', { name: 'Google' }))
      await waitFor(() =>
        expect(loadPage).toHaveBeenCalledWith('/link-device?code=K7QX-2M9P')
      )
    } finally {
      search.value = ''
    }
  })

  it('keeps the soft navigation for every other page', async () => {
    signIn.mockResolvedValue({ error: null, ok: true })
    render(<LoginWithGoogle />)
    await userEvent.click(await screen.findByRole('button', { name: 'Google' }))
    await waitFor(() => expect(push).toHaveBeenCalledWith('/dashboard'))
    expect(loadPage).not.toHaveBeenCalled()
  })

  describe('for an account that is signed in', () => {
    const tokenFor = (email: string) =>
      `h.${btoa(JSON.stringify({ email })).replace(/=+$/, '')}.s`
    afterEach(() => {
      google.credential = 'token'
    })

    it('signs in with the same email and loads the page again', async () => {
      google.credential = tokenFor('bob@gmail.com')
      signIn.mockResolvedValue({ error: null, ok: true })
      render(<LoginWithGoogle accountEmail='bob@gmail.com' />)

      const button = await screen.findByRole('button', { name: 'Google' })
      expect(button).toHaveAttribute('data-one-tap', 'false')
      expect(button).toHaveAttribute('data-hint', 'bob@gmail.com')
      await userEvent.click(button)
      await waitFor(() => expect(loadPage).toHaveBeenCalledWith('/dashboard'))
      expect(push).not.toHaveBeenCalled()
    })

    it.each([
      [tokenFor('ada@gmail.com'), /uses ada@gmail\.com.*uses bob@gmail\.com/],
      ['token', /Could not read the email/],
    ])('refuses another Google account (%s)', async (credential, text) => {
      google.credential = credential
      render(<LoginWithGoogle accountEmail='bob@gmail.com' />)

      await userEvent.click(await screen.findByRole('button', { name: 'Google' }))
      expect(toast).toHaveBeenCalledWith(
        expect.objectContaining({ description: expect.stringMatching(text) })
      )
      expect(signIn).not.toHaveBeenCalled()
    })
  })
})
