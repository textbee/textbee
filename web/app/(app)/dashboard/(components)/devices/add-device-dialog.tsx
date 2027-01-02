'use client'

import {
  forwardRef,
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react'
import { ExternalLink, ShieldAlert } from 'lucide-react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Routes } from '@/config/routes'
import { useDeviceLinkSettings } from '@/lib/api'
import { cn } from '@/lib/utils'
import {
  BAD_CODE_TEXT,
  CODE_LENGTH,
  firstTab,
  forgetStaleTab,
  normalizeCode,
  openLinkPage,
  rememberTab,
  serverTab,
  signInOffered,
  storeTypedCode,
  type AddDeviceTab,
} from '@/lib/device-link'
import CodeInput, { waitingButtonClass } from '@/components/shared/code-input'
import GenerateApiKey, { type GenerateApiKeyHandle } from '../api-keys/generate-api-key'

// The device that Reconnect in the Devices list names
export type ReconnectTarget = { id: string; name: string }

export type AddDeviceHandle = {
  // With a target, the dialog opens on the code tab to reconnect that device
  open: (target?: ReconnectTarget) => void
}

const linkClass = 'font-medium text-primary underline-offset-4 hover:underline'

/**
 * The full "add a device" flow: what to do first, then the API key and QR.
 *
 * Extracted from device-list so the dashboard quick action can use the same
 * flow. That button opened the key-generation modal directly, which is
 * confusing for a first-time user: it asks them to create an API key when
 * what they wanted was to connect a phone, with no mention of installing the
 * app or granting SMS permissions first.
 *
 * The dialog has two tabs: the code from the app, and this API key flow
 * unchanged. It shows only the API key flow when the server says that phone
 * sign-in is off.
 */
const AddDeviceDialog = forwardRef<AddDeviceHandle>(function AddDeviceDialog(
  _props,
  ref
) {
  const [instructionsOpen, setInstructionsOpen] = useState(false)
  // All decided when the dialog opens and kept until it closes, so a late
  // answer never moves the tab or clears a typed code
  const [signInOn, setSignInOn] = useState(false)
  const [tab, setTab] = useState<AddDeviceTab>('code')
  // The server's first tab, or undefined when no answer was there
  const [serverDefault, setServerDefault] = useState<AddDeviceTab | undefined>()
  const [target, setTarget] = useState<ReconnectTarget | null>(null)
  const apiKeyRef = useRef<GenerateApiKeyHandle>(null)

  const { data: settings, isPending, refetch } = useDeviceLinkSettings()

  useImperativeHandle(
    ref,
    () => ({
      open: (next?: ReconnectTarget) => {
        const offered = signInOffered(settings)
        const choice = settings && serverTab(settings.defaultTab)
        setSignInOn(offered)
        setServerDefault(choice)
        setTarget(offered && next ? next : null)
        if (offered) {
          // A reconnect needs the code from the app; the tab is not remembered
          setTab(next ? 'code' : firstTab(choice))
          if (choice) forgetStaleTab(choice)
        }
        setInstructionsOpen(true)
        // For the next opening. While pending, the first request still runs
        if (!isPending && settings?.enabled !== true) {
          void refetch({ cancelRefetch: false })
        }
      },
    }),
    [settings, isPending, refetch]
  )

  const pickTab = (value: string) => {
    const next: AddDeviceTab = value === 'key' ? 'key' : 'code'
    setTab(next)
    rememberTab(next, serverDefault)
  }

  const onOpenChange = (open: boolean) => {
    setInstructionsOpen(open)
    if (!open) setTarget(null)
  }

  const continueWithKey = () => {
    onOpenChange(false)
    apiKeyRef.current?.open()
  }

  const apiKeySteps = (
    <ol className='list-decimal space-y-3 pl-5 text-left text-sm text-muted-foreground'>
      <li>
        Download textbee app from{' '}
        <a
          href={Routes.downloadAndroidApp}
          target='_blank'
          rel='noreferrer'
          className='font-medium text-primary underline-offset-4 hover:underline'
        >
          {Routes.downloadAndroidApp}
        </a>
        , and install it.
      </li>
      <li>
        Tap Continue to create a new API key and get a QR code in the next
        dialog. If you already have an active API key, you can paste it in
        the app instead
      </li>
      <li>
        Open the textbee.dev app and scan the QR code or paste the key
        manually. Your device should appear in the list when the link
        succeeds.
      </li>
      <li>
        Allow the SMS permission when the app asks. On Android 15 and
        newer, Android blocks it at first: open App info, tap the menu
        (⋮), choose Allow restricted settings, then allow SMS.
      </li>
    </ol>
  )

  const apiKeyFooter = (
    <DialogFooter className='flex-col gap-2 sm:flex-row sm:justify-between'>
      <Button variant='outline' size='sm' asChild>
        <a href={Routes.quickstart} target='_blank' rel='noreferrer'>
          Full guide
          <ExternalLink className='ml-1 h-3 w-3' />
        </a>
      </Button>
      <div className='flex w-full gap-2 sm:w-auto'>
        <Button
          variant='outline'
          size='sm'
          className='flex-1 sm:flex-none'
          onClick={() => onOpenChange(false)}
        >
          Cancel
        </Button>
        <Button
          size='sm'
          className='flex-1 sm:flex-none'
          onClick={continueWithKey}
        >
          Continue
        </Button>
      </div>
    </DialogFooter>
  )

  const description =
    'Register a new device by scanning the QR code or pasting the API key.'

  let content
  if (signInOn) {
    content = (
      <>
        <DialogHeader>
          <DialogTitle className='break-words [overflow-wrap:anywhere]'>
            {target ? `Reconnect ${target.name}` : 'Add a device'}
          </DialogTitle>
        </DialogHeader>
        <Tabs value={tab} onValueChange={pickTab}>
          <TabsList className='grid w-full grid-cols-2'>
            <TabsTrigger value='code'>Enter code</TabsTrigger>
            <TabsTrigger value='key'>QR code or API key</TabsTrigger>
          </TabsList>
          <TabsContent value='code' className='mt-4'>
            <CodeTab target={target} onShowKeyTab={() => pickTab('key')} />
          </TabsContent>
          <TabsContent value='key' className='mt-4 space-y-4'>
            <p className='rounded-lg border px-3 py-2 text-xs text-muted-foreground'>
              New: connect a device without an API key. Update the textbee app
              to version 2.11.0 or newer, then use Enter code.{' '}
              <span className='inline-flex flex-wrap gap-x-3'>
                <a
                  href={Routes.downloadAndroidApp}
                  target='_blank'
                  rel='noreferrer'
                  className={linkClass}
                >
                  Get the latest app
                </a>
                <button
                  type='button'
                  onClick={() => pickTab('code')}
                  className={linkClass}
                >
                  Enter code
                </button>
              </span>
            </p>
            <p className='text-left text-sm text-muted-foreground'>
              {description}
            </p>
            {apiKeySteps}
            {apiKeyFooter}
          </TabsContent>
        </Tabs>
      </>
    )
  } else {
    content = (
      <>
        <DialogHeader>
          <DialogTitle>Add a device</DialogTitle>
          <DialogDescription className='text-left'>
            {description}
          </DialogDescription>
        </DialogHeader>
        {apiKeySteps}
        {apiKeyFooter}
      </>
    )
  }

  return (
    <>
      <GenerateApiKey ref={apiKeyRef} showTrigger={false} purpose='device' />

      <Dialog open={instructionsOpen} onOpenChange={onOpenChange}>
        <DialogContent
          className='sm:max-w-md'
          {...(signInOn && { 'aria-describedby': undefined })}
        >
          {content}
        </DialogContent>
      </Dialog>
    </>
  )
})

function CodeTab({
  target,
  onShowKeyTab,
}: {
  target: ReconnectTarget | null
  onShowKeyTab: () => void
}) {
  const [chars, setChars] = useState('')
  const [bad, setBad] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const inputId = useId()
  const safetyId = useId()
  const errorId = useId()
  const complete = chars.length === CODE_LENGTH

  // Back from the link page through the browser's page cache: the field
  // works again
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) setLeaving(false)
    }
    window.addEventListener('pageshow', onPageShow)
    return () => window.removeEventListener('pageshow', onPageShow)
  }, [])

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (leaving) return
    const code = normalizeCode(chars)
    if (!code) {
      setBad(true)
      return
    }
    setLeaving(true)
    // The page takes the code from session storage, never from the address
    storeTypedCode(code)
    // The link page asks the server to suggest the device to reconnect
    openLinkPage(target?.id)
  }

  return (
    <div className='space-y-4'>
      <form
        onSubmit={submit}
        // Continue is off until the code is complete, so Enter would do
        // nothing; it explains instead
        onKeyDown={(event) => {
          // An Enter that picks a keyboard suggestion is not a submit
          if (event.nativeEvent.isComposing) return
          // Enter on the download link still opens it
          if (!(event.target instanceof HTMLInputElement)) return
          if (event.key === 'Enter' && !complete && !leaving) {
            event.preventDefault()
            setBad(true)
          }
        }}
        noValidate
        className='space-y-3'
      >
        {/* The field is the third step, so the steps lead into it */}
        <ol role='list' className='space-y-3 text-left text-sm'>
          {target ? (
            <>
              <Step number={1}>Open the textbee app on {target.name}</Step>
              <Step number={2}>
                Tap <strong className='font-semibold'>Reconnect</strong>, or{' '}
                <strong className='font-semibold'>Sign in with textbee</strong>
              </Step>
            </>
          ) : (
            <>
              <Step number={1}>
                Install the app:{' '}
                <a
                  href={Routes.downloadAndroidApp}
                  target='_blank'
                  rel='noreferrer'
                  className={linkClass}
                >
                  textbee.dev/download
                </a>
              </Step>
              <Step number={2}>
                Open it and tap{' '}
                <strong className='font-semibold'>Sign in with textbee</strong>
              </Step>
            </>
          )}
          <li className='space-y-3 pt-1'>
            <div className='flex items-center gap-3'>
              <StepNumber current>3</StepNumber>
              <Label htmlFor={inputId} className='text-[15px] font-semibold leading-5'>
                Enter the code the app shows
              </Label>
            </div>
            <CodeInput
              id={inputId}
              chars={chars}
              // The code is stored as typed, so only a typed or pasted code counts
              acceptLinks={false}
              onChars={(next) => {
                setChars(next)
                setBad(false)
              }}
              invalid={bad}
              describedBy={bad ? `${safetyId} ${errorId}` : safetyId}
              readOnly={leaving}
              className='sm:h-14 sm:text-xl'
            />
            {bad && (
              <p id={errorId} role='alert' className='text-sm text-destructive'>
                {BAD_CODE_TEXT}
              </p>
            )}
          </li>
        </ol>
        <p
          id={safetyId}
          className='flex items-start gap-2 text-[13px] leading-[18px] text-muted-foreground'
        >
          <ShieldAlert aria-hidden className='mt-px h-4 w-4 shrink-0' />
          Only use a code from a phone you have with you. Never enter a code that
          someone sent you.
        </p>
        <Button
          type='submit'
          size='lg'
          className={cn('w-full', !complete && waitingButtonClass)}
          disabled={!complete || leaving}
          aria-busy={leaving}
        >
          Continue
        </Button>
      </form>
      <p className='border-t pt-3.5 text-center text-[13px] leading-[18px] text-muted-foreground'>
        No sign-in button in your app?{' '}
        <button type='button' onClick={onShowKeyTab} className={linkClass}>
          Use QR code or API key
        </button>
      </p>
    </div>
  )
}

function Step({ number, children }: { number: number; children: ReactNode }) {
  return (
    <li className='flex items-start gap-3'>
      <StepNumber>{number}</StepNumber>
      <span className='min-w-0 break-words pt-0.5 leading-5 [overflow-wrap:anywhere]'>{children}</span>
    </li>
  )
}

// Hidden from screen readers, which read the place in the list
function StepNumber({ current = false, children }: { current?: boolean; children: ReactNode }) {
  return (
    <span
      aria-hidden
      className={cn(
        'grid h-6 w-6 shrink-0 place-items-center rounded-full border text-xs font-semibold',
        current
          ? 'border-foreground bg-foreground text-background'
          : 'border-foreground/20 text-muted-foreground'
      )}
    >
      {children}
    </span>
  )
}

export default AddDeviceDialog
