'use client'

import { useState, useEffect, useCallback } from 'react'
import { useSearchParams, useRouter } from 'next/navigation'
import { useSession } from 'next-auth/react'
import { useQueryClient } from '@tanstack/react-query'
import type { AxiosError } from 'axios'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Loader2, CheckCircle, XCircle, Mail, ArrowRight } from 'lucide-react'
import {
  useCurrentUser,
  useSendEmailVerification,
  useVerificationEmailStatus,
  useVerifyEmail,
  queryKeys,
  type CorrectEmailResult,
  type VerificationEmailStatus,
} from '@/lib/api'
import { Routes } from '@/config/routes'
import { formatWait, useCountdown } from '@/hooks/use-countdown'
import { apiErrorText } from '@/lib/utils/errorHandler'
import EmailAddressSection from './email-address-section'
import MissingEmailHelp from './missing-email-help'

// The signup email and two resends
const EMAILS_BEFORE_HELP = 3
// Longer than this means the daily maximum is reached
const LONGEST_WAIT_SECONDS = 3600

// Reusable components
const ErrorAlert = ({ message }: { message: string }) => (
  <Alert
    variant='destructive'
    className='bg-destructive/10 text-destructive border-destructive/30'
  >
    <XCircle className='h-5 w-5 text-destructive' />
    <AlertTitle className='text-lg font-semibold'>Error</AlertTitle>
    <AlertDescription>{message}</AlertDescription>
  </Alert>
)

const SuccessAlert = ({ title, message }: { title: string; message: string }) => (
  <Alert className='bg-success/10 text-success border-success/30 [&>svg]:text-success'>
    <CheckCircle className='h-5 w-5 text-success' />
    <AlertTitle className='text-lg font-semibold'>{title}</AlertTitle>
    <AlertDescription>{message}</AlertDescription>
  </Alert>
)

const InfoAlert = ({ title, message }: { title: string; message: string }) => (
  <Alert className='border-primary/25 bg-primary/[0.06] text-foreground [&>svg]:text-primary'>
    <Mail className='h-5 w-5 text-primary' />
    <AlertTitle className='text-lg font-semibold'>{title}</AlertTitle>
    <AlertDescription>{message}</AlertDescription>
  </Alert>
)

const LoadingSpinner = () => (
  <div className='flex justify-center py-6'>
    <Loader2 className='h-10 w-10 animate-spin text-primary' />
  </div>
)

const DashboardButton = () => (
  <Button className='w-full py-5 mt-2' asChild>
    <Link href={Routes.dashboard}>
      Go to Dashboard
      <ArrowRight className='ml-2 h-5 w-5' />
    </Link>
  </Button>
)

const LoginButton = () => (
  <Button className='w-full py-5 mt-2' asChild>
    <Link href='/login'>
      Go to Login
      <ArrowRight className='ml-2 h-5 w-5' />
    </Link>
  </Button>
)

export default function VerifyEmailPage() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const userId = searchParams.get('userId')
  const verificationCode = searchParams.get('verificationCode')
  const verificationEmailSent = searchParams.get('verificationEmailSent')
  const changeRequested = searchParams.get('change') === '1'
  
  const [successMessage, setSuccessMessage] = useState<string>('')
  const [errorMessage, setErrorMessage] = useState<string>('')
  // Set when an email change succeeded but no link went to the new address.
  const [changeNotice, setChangeNotice] = useState<string>('')

  // Without a session, who-am-i answers 401 and the client would send the visitor to logout.
  const { status: sessionStatus } = useSession()
  const hasSession = sessionStatus === 'authenticated'
  const {
    data: cachedUser,
    isPending: isUserPending,
    isError: isAuthError
  } = useCurrentUser({ enabled: hasSession })
  // A disabled query still returns cached data, which may belong to a signed-out account.
  const user = hasSession ? cachedUser : undefined
  const isCheckingAuth =
    sessionStatus === 'loading' || (hasSession && isUserPending)

  const isEmailVerified = !!user?.emailVerifiedAt
  const isLoggedIn = !isAuthError && !!user
  const showAddress = isLoggedIn && !isEmailVerified && !!user?.email
  const linkSent = !!verificationEmailSent && !changeNotice

  const queryClient = useQueryClient()
  const { data: emailStatus, dataUpdatedAt } = useVerificationEmailStatus({
    enabled: showAddress,
  })
  const secondsLeft = useCountdown(
    emailStatus?.retryAfterSeconds ?? 0,
    dataUpdatedAt
  )
  const showHelp =
    showAddress &&
    !!emailStatus &&
    (emailStatus.sentCount >= EMAILS_BEFORE_HELP ||
      secondsLeft > LONGEST_WAIT_SECONDS)
  const waitIsOver =
    showAddress && !!emailStatus?.retryAfterSeconds && secondsLeft === 0

  const { mutate: verifyEmailMutation, isPending: isVerifying } =
    useVerifyEmail()
  const { mutate: sendVerificationEmailMutation, isPending: isSending } =
    useSendEmailVerification()

  const verifyEmail = useCallback(() => {
    if (!userId || !verificationCode) return
    verifyEmailMutation(
      { userId, verificationCode },
      {
        onSuccess: () => {
          setSuccessMessage('Your email has been successfully verified')
          setErrorMessage('')
        },
        onError: (error) => {
          setErrorMessage(apiErrorText(error, 'Failed to verify email'))
        },
      }
    )
  }, [userId, verificationCode, verifyEmailMutation])

  const sendVerificationEmail = () =>
    sendVerificationEmailMutation(undefined, {
      onSuccess: () => {
        setChangeNotice('')
        setErrorMessage('')
        if (!verificationEmailSent) {
          router.push('/verify-email?verificationEmailSent=true')
        } else {
          setSuccessMessage('Verification email has been sent to your inbox')
        }
      },
      onError: (error) => {
        setSuccessMessage('')
        // The countdown, read again by now, already shows how long to wait.
        const status = queryClient.getQueryState<VerificationEmailStatus>(
          queryKeys.verificationEmailStatus
        )
        const waitEndsAt = status?.data
          ? status.dataUpdatedAt + status.data.retryAfterSeconds * 1000
          : 0
        const mustWait =
          (error as AxiosError)?.response?.status === 429 &&
          waitEndsAt > Date.now()
        setErrorMessage(
          mustWait
            ? ''
            : apiErrorText(error, 'Failed to send verification email')
        )
      },
    })

  const handleEmailChanged = ({ sent, message }: CorrectEmailResult) => {
    setSuccessMessage('')
    setErrorMessage('')
    setChangeNotice(sent ? '' : message)
    if (sent && (!verificationEmailSent || changeRequested)) {
      router.replace('/verify-email?verificationEmailSent=true')
    }
  }

  // Handle verification when code is provided
  useEffect(() => {
    if (userId && verificationCode && !isVerifying && !successMessage && !errorMessage) {
      if (isEmailVerified) {
        setSuccessMessage('Your email has already been verified')
      } else if (!isCheckingAuth) {
        verifyEmail()
      }
    }
  }, [userId, verificationCode, isCheckingAuth, isEmailVerified, isVerifying, successMessage, errorMessage, verifyEmail])

  // Render content based on current state
  const renderContent = () => {
    // Show loading state
    if (isCheckingAuth) {
      return (
        <>
          <CardHeader>
            <CardTitle className='text-2xl font-semibold'>Email Verification</CardTitle>
            <CardDescription>Checking verification status...</CardDescription>
          </CardHeader>
          <CardContent>
            <LoadingSpinner />
          </CardContent>
        </>
      )
    }

    // Handle verification process
    if (userId && verificationCode) {
      return (
        <>
          <CardHeader>
            <CardTitle className='text-2xl font-semibold'>Email Verification</CardTitle>
            <CardDescription>
              {isVerifying ? 'Verifying your email address...' : 'Email Verification Status'}
            </CardDescription>
          </CardHeader>
          <CardContent className='space-y-4'>
            {isVerifying ? (
              <LoadingSpinner />
            ) : successMessage ? (
              <SuccessAlert title="Success" message={successMessage} />
            ) : errorMessage ? (
              <ErrorAlert message={errorMessage} />
            ) : null}
          </CardContent>
          <CardFooter>
            {successMessage && <DashboardButton />}
          </CardFooter>
        </>
      )
    }

    // Handle "check your email" state
    if (verificationEmailSent) {
      return (
        <>
          <CardHeader>
            <CardTitle className='text-2xl font-semibold'>Check Your Email</CardTitle>
            {!showAddress && (
              <CardDescription>
                We've sent you a verification email. Please check your inbox and click
                the link to verify your account.
              </CardDescription>
            )}
          </CardHeader>
          <CardContent className='space-y-4'>
            {showAddress && (
              <EmailAddressSection
                email={user?.email ?? ''}
                linkSent={linkSent}
                notice={changeNotice}
                startOpen={changeRequested}
                onChanged={handleEmailChanged}
              />
            )}
            {successMessage && (
              <InfoAlert title="Email Sent" message={successMessage} />
            )}
            {errorMessage && (
              <ErrorAlert message={errorMessage} />
            )}
            {showHelp && (
              <MissingEmailHelp
                email={user?.email ?? ''}
                sender={emailStatus?.sender}
              />
            )}
            {isEmailVerified && (
              <SuccessAlert 
                title="Already Verified" 
                message="Your email has already been verified" 
              />
            )}
          </CardContent>
          <CardFooter className='flex flex-col gap-3'>
            {isEmailVerified ? (
              <DashboardButton />
            ) : (
              <div className='flex items-center gap-2 justify-center w-full'>
                <span className='text-sm text-muted-foreground'>
                  Didn't receive the email?
                </span>
                <Button
                  variant='link'
                  onClick={() => sendVerificationEmail()}
                  disabled={isSending || secondsLeft > 0}
                  className='text-sm p-0 h-auto font-semibold tabular-nums'
                >
                  {isSending ? (
                    <>
                      <Loader2 className='mr-2 h-4 w-4 animate-spin' />
                      Sending...
                    </>
                  ) : secondsLeft > 0 ? (
                    `Resend in ${formatWait(secondsLeft)}`
                  ) : (
                    'Click to resend'
                  )}
                </Button>
              </div>
            )}
          </CardFooter>
        </>
      )
    }

    // Handle "send verification email" state
    return (
      <>
        <CardHeader>
          <CardTitle className='text-2xl font-semibold'>Email Verification</CardTitle>
          <CardDescription>
            {isLoggedIn 
              ? isEmailVerified
                ? 'Your email is already verified'
                : 'Verify your email address to access all features'
              : 'You need to be logged in to verify your email'
            }
          </CardDescription>
        </CardHeader>
        <CardContent className='space-y-4'>
          {showAddress && (
            <EmailAddressSection
              email={user?.email ?? ''}
              linkSent={linkSent}
              notice={changeNotice}
              startOpen={changeRequested}
              onChanged={handleEmailChanged}
            />
          )}
          {successMessage && (
            <InfoAlert title="Email Sent" message={successMessage} />
          )}
          {errorMessage && (
            <ErrorAlert message={errorMessage} />
          )}
          {showHelp && (
            <MissingEmailHelp
              email={user?.email ?? ''}
              sender={emailStatus?.sender}
            />
          )}
          {isEmailVerified && (
            <SuccessAlert 
              title="Already Verified" 
              message="Your email has already been verified" 
            />
          )}
          {!isLoggedIn && (
            <Alert
              variant='destructive'
              className='bg-destructive/10 text-destructive border-destructive/30'
            >
              <XCircle className='h-5 w-5 text-destructive' />
              <AlertTitle className='text-lg font-semibold'>Not Logged In</AlertTitle>
              <AlertDescription>
                You need to be logged in to verify your email
              </AlertDescription>
            </Alert>
          )}
        </CardContent>
        <CardFooter>
          {isLoggedIn ? (
            isEmailVerified ? (
              <DashboardButton />
            ) : (
              <Button
                className='w-full py-5 tabular-nums'
                onClick={() => sendVerificationEmail()}
                disabled={isSending || secondsLeft > 0}
              >
                {isSending ? (
                  <Loader2 className='mr-2 h-5 w-5 animate-spin' />
                ) : (
                  <Mail className='mr-2 h-5 w-5' />
                )}
                {secondsLeft > 0
                  ? `Resend in ${formatWait(secondsLeft)}`
                  : 'Send Verification Email'}
              </Button>
            )
          ) : (
            <LoginButton />
          )}
        </CardFooter>
      </>
    )
  }

  return (
    <div className='flex min-h-screen items-center justify-center bg-background p-4'>
      <Card className='w-full max-w-md'>
        {renderContent()}
        <span role='status' className='sr-only'>
          {waitIsOver && 'You can resend the email now.'}
        </span>
      </Card>
    </div>
  )
}
