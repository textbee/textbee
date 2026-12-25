'use client'

import { useEffect, useRef, useState } from 'react'
import { Routes } from '@/config/routes'
import { toast } from '@/hooks/use-toast'
import {
  CredentialResponse,
  GoogleLogin,
  GoogleOAuthProvider,
} from '@react-oauth/google'
import { getSession, signIn } from 'next-auth/react'
import { useRouter, useSearchParams } from 'next/navigation'
import { useTheme } from 'next-themes'
import { readAttribution } from '@/lib/analytics/attribution'
import { track } from '@/lib/analytics/track'
import { safeRedirect } from '@/lib/auth-redirect'
import { isSignInReturnPath, loadPage } from '@/lib/device-link'
import { saveLastLoginMethod, useLastLoginMethod } from '@/lib/last-login-method'
import LastUsedLabel from './last-used-label'

// The provider lives here rather than in the app-wide tree so the Google
// Identity SDK is only loaded on the two pages that render this button
// (login and register) instead of on every dashboard page.
export default function LoginWithGoogle({
  showLastUsed = false,
  signedIn = false,
}: {
  showLastUsed?: boolean
  // On a page with a session: no One Tap prompt, and a full page load after
  // the sign-in, so no data of the earlier session stays in memory.
  signedIn?: boolean
}) {
  const clientId = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID
  // Without a client id there is no Google sign-in to offer, and rendering the
  // provider anyway would load Google's SDK on a self-hosted instance that
  // never configured it.
  if (!clientId) return null

  return (
    <GoogleOAuthProvider clientId={clientId} locale='en'>
      <GoogleLoginButton showLastUsed={showLastUsed} signedIn={signedIn} />
    </GoogleOAuthProvider>
  )
}

function GoogleLoginButton({
  showLastUsed,
  signedIn,
}: {
  showLastUsed: boolean
  signedIn: boolean
}) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const redirect = searchParams.get('redirect')
  const { resolvedTheme } = useTheme()
  const containerRef = useRef<HTMLDivElement>(null)
  const [buttonWidth, setButtonWidth] = useState<number>()
  const lastMethod = useLastLoginMethod()

  // Google renders the button at a fixed pixel width between 200 and 400.
  // Small changes are ignored because each new width re-runs One Tap.
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const measure = () => {
      const width = Math.min(400, Math.max(200, el.offsetWidth))
      setButtonWidth((prev) =>
        prev && Math.abs(prev - width) < 8 ? prev : width
      )
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  const onGoogleLoginSuccess = async (
    credentialResponse: CredentialResponse
  ) => {
    // This button also serves /login, so attribution is sent every time and the
    // API applies it only when it creates the account.
    const attribution = readAttribution()
    const destination =
      safeRedirect(redirect, window.location.origin) ?? Routes.dashboard

    // redirect:false on purpose: with redirect:true the browser navigates away
    // and this promise never resolves, so a first sign-in could never be told
    // apart from a returning one.
    const result = await signIn('google-id-token-login', {
      redirect: false,
      idToken: credentialResponse.credential,
      ...(attribution && { attribution: JSON.stringify(attribution) }),
    })

    if (result?.error) {
      // next-auth reports its own failures as one-word codes.
      const apiMessage = result.error.includes(' ') ? result.error : null
      toast({
        title: 'Error',
        description: apiMessage ?? 'Could not sign you in with Google',
        variant: 'destructive',
      })
      return
    }

    saveLastLoginMethod('google')

    toast({
      title: 'Success',
      description: 'You are logged in with Google',
      variant: 'default',
    })

    const session = await getSession()
    if (session?.user?.isNewUser) track('sign_up', { method: 'google' })

    // A sign-in return page arrives as its own document, with its own headers
    if (signedIn || isSignInReturnPath(destination)) loadPage(destination)
    else router.push(destination)
  }

  const onGoogleLoginError = () => {
    toast({
      title: 'Error',
      description: 'Something went wrong',
      variant: 'destructive',
    })
  }
  // Wait for the theme and width so the button and One Tap render only once.
  // A light color-scheme stops the iframe painting a white box in dark mode.
  return (
    <div
      ref={containerRef}
      className='relative flex min-h-10 w-full justify-center [color-scheme:light]'
    >
      {resolvedTheme && buttonWidth && (
        <GoogleLogin
          onSuccess={onGoogleLoginSuccess}
          onError={onGoogleLoginError}
          useOneTap={!signedIn}
          width={buttonWidth}
          size='large'
          shape='rectangular'
          theme={resolvedTheme === 'dark' ? 'filled_black' : 'outline'}
          text='continue_with'
        />
      )}
      {showLastUsed && lastMethod === 'google' && (
        // Google draws the button in its own frame, so clicks must pass through.
        <LastUsedLabel className='pointer-events-none absolute -top-2.5 right-2.5' />
      )}
    </div>
  )
}
