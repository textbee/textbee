'use client'

import { useRef } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { Download, MailCheck, Send, Smartphone } from 'lucide-react'
import { toast } from '@/hooks/use-toast'
import { formatWait, useCountdown } from '@/hooks/use-countdown'
import { useSendEmailVerification, useVerificationEmailStatus } from '@/lib/api'
import { apiErrorText } from '@/lib/utils/errorHandler'
import { Routes } from '@/config/routes'
import GenerateApiKey from '../api-keys/generate-api-key'
import AddDeviceDialog, { type AddDeviceHandle } from '../devices/add-device-dialog'
import PlanPicker from './plan-picker'
import InlineRegisterPanel from './inline-register-panel'

// Inline "we sent a link to x@y.com" + resend with countdown, so users don't
// have to leave the checklist to nudge the verification email.
function VerifyEmailActions({ email }: { email?: string }) {
  const { data: status, dataUpdatedAt } = useVerificationEmailStatus()
  const secondsLeft = useCountdown(status?.retryAfterSeconds ?? 0, dataUpdatedAt)
  const { mutate: resend, isPending } = useSendEmailVerification()

  const onResend = () =>
    resend(undefined, {
      onSuccess: () =>
        toast({ title: 'Verification email sent', description: email }),
      onError: (error) =>
        toast({
          variant: 'destructive',
          title: 'Could not send the email',
          description: apiErrorText(error, 'Please try again in a moment.'),
        }),
    })

  return (
    <div className='w-full space-y-2'>
      {email && (
        <p className='text-xs text-muted-foreground'>
          We sent a verification link to{' '}
          <span className='font-medium text-foreground'>{email}</span>. Check
          your inbox (and spam).{' '}
          <Link
            href={`${Routes.verifyEmail}?change=1`}
            className='font-medium text-foreground underline-offset-4 hover:underline'
          >
            Wrong address? Change it
          </Link>
        </p>
      )}
      <div className='flex flex-wrap items-center gap-2'>
        <Button size='sm' asChild>
          <Link href={Routes.verifyEmail}>
            <MailCheck className='h-4 w-4' />
            Open verification page
          </Link>
        </Button>
        <Button
          variant='outline'
          size='sm'
          className='tabular-nums'
          disabled={isPending || secondsLeft > 0}
          onClick={onResend}
        >
          {secondsLeft > 0 ? `Resend in ${formatWait(secondsLeft)}` : 'Resend email'}
        </Button>
      </div>
    </div>
  )
}

// Opens the add-device dialog, which has the code field while sign-in is on
function ConnectPhoneAction() {
  const addDeviceRef = useRef<AddDeviceHandle>(null)
  return (
    <>
      <AddDeviceDialog ref={addDeviceRef} />
      <Button size='sm' onClick={() => addDeviceRef.current?.open()}>
        <Smartphone className='h-4 w-4' />
        Connect your phone
      </Button>
    </>
  )
}

type StepActionsProps = {
  stepId: string
  // A completed step can still be reopened. Its actions stay available (you
  // may want a second device or a replacement key), but anything that only
  // makes sense for an unfinished step, like Skip, is dropped.
  isDone?: boolean
  isSaving: boolean
  subLoading: boolean
  userEmail?: string
  // Phone sign-in is on for the account
  signIn?: boolean
  onSkipStep: (stepId: string) => void
}

// Call-to-action block for the currently selected onboarding step.
export default function StepActions({
  stepId,
  isDone = false,
  isSaving,
  subLoading,
  userEmail,
  signIn = false,
  onSkipStep,
}: StepActionsProps) {
  switch (stepId) {
    case 'verify_email':
      return <VerifyEmailActions email={userEmail} />
    case 'download_app':
      return (
        <>
          <Button
            variant='outline'
            size='sm'
            onClick={() => window.open(Routes.downloadAndroidApp, '_blank', 'noopener,noreferrer')}
          >
            <Download className='h-4 w-4' />
            Download APK
          </Button>
          {!isDone && (
            <Button
              variant='link'
              size='sm'
              className='h-auto px-2 text-muted-foreground'
              disabled={isSaving}
              onClick={() => onSkipStep('download_app')}
            >
              Skip →
            </Button>
          )}
        </>
      )
    case 'api_key':
      return (
        <GenerateApiKey
          triggerLabel={isDone ? 'Generate another API key' : 'Generate API Key'}
          triggerVariant={isDone ? 'outline' : 'default'}
          purpose='device'
        />
      )
    case 'register_device':
      return signIn ? <ConnectPhoneAction /> : <InlineRegisterPanel />
    case 'choose_plan':
      return (
        <PlanPicker
          isLoading={subLoading}
          isSaving={isSaving}
          isDone={isDone}
          onSkip={() => onSkipStep('choose_plan')}
        />
      )
    case 'first_message':
      return (
        <Button size='sm' asChild>
          <Link href='/dashboard/messaging'>
            <Send className='h-4 w-4' />
            Go to messaging
          </Link>
        </Button>
      )
    default:
      return null
  }
}
