import ErrorBoundary from '@/components/ErrorBoundary'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { Routes } from '@/config/routes'
import { useToast } from '@/hooks/use-toast'
import { useDeviceLinkSettings, useGenerateApiKey } from '@/lib/api'
import { signInOffered } from '@/lib/device-link'
import { cn } from '@/lib/utils'
import { QrCode, KeyRound, Copy, Smartphone, Download, AlertTriangle } from 'lucide-react'
import Link from 'next/link'
import React, {
  Suspense,
  forwardRef,
  lazy,
  useId,
  useImperativeHandle,
  useState,
} from 'react'
import QRCode from 'react-qr-code'
import {
  PYTHON_SDK_PACKAGE,
  QUICK_START_LANGUAGES,
  SDK_PACKAGE,
  buildQuickStart,
  type QuickStartId,
} from '../../messaging/(components)/api-guide/snippets'

// The syntax highlighter loads only when a key is shown
const CodeBlock = lazy(
  () => import('../../messaging/(components)/api-guide/code-block')
)

export type GenerateApiKeyHandle = {
  open: () => void
}

type GenerateApiKeyProps = {
  showTrigger?: boolean
  // device: the key is for the app, so the QR code leads. code: the key is
  // for an API client, so the QR code is one click away.
  purpose?: 'code' | 'device'
  // Lets a caller say "Generate another API key" where a key already exists.
  triggerLabel?: string
  triggerVariant?: 'default' | 'outline'
}

const GenerateApiKey = forwardRef<GenerateApiKeyHandle, GenerateApiKeyProps>(
  function GenerateApiKey(
    {
      showTrigger = true,
      triggerLabel = 'Generate API Key',
      triggerVariant = 'default',
      purpose = 'code',
    },
    ref
  ) {
    const [isGenerateKeyModalOpen, setIsGenerateKeyModalOpen] = useState(false)
    const [isConfirmGenerateKeyModalOpen, setIsConfirmGenerateKeyModalOpen] =
      useState(false)

    const handleConfirmGenerateKey = () => {
      setIsConfirmGenerateKeyModalOpen(true)
    }

    useImperativeHandle(ref, () => ({
      open: () => setIsConfirmGenerateKeyModalOpen(true),
    }))

    const {
      isPending: isGeneratingApiKey,
      mutateAsync: generateApiKeyMutation,
      data: generatedApiKey,
    } = useGenerateApiKey()

    const generateApiKey = () =>
      generateApiKeyMutation(undefined, {
        onSuccess: () => {
          setIsConfirmGenerateKeyModalOpen(false)
          setIsGenerateKeyModalOpen(true)
        },
      })

    const { toast } = useToast()
    // While phone sign-in is on, a device on app 2.11.0 or newer needs no key
    const signInOn = signInOffered(useDeviceLinkSettings().data)

    const handleCopyKey = async () => {
      if (!generatedApiKey?.data) return
      try {
        // Undefined on plain http, as on some self-hosted setups
        await navigator.clipboard.writeText(generatedApiKey.data)
        toast({ title: 'API key copied to clipboard' })
      } catch {
        toast({
          title: 'Could not copy the key',
          description: 'Select the key and copy it by hand.',
          variant: 'destructive',
        })
      }
    }

    return (
      <>
        {showTrigger ? (
          <Button variant={triggerVariant} onClick={handleConfirmGenerateKey}>
            {/* With sign-in the key is for code only, not a QR code to scan */}
            {signInOn ? (
              <KeyRound className='mr-2 h-4 w-4' />
            ) : (
              <QrCode className='mr-2 h-4 w-4' />
            )}
            {triggerLabel}
          </Button>
        ) : null}

        <Dialog
          open={isConfirmGenerateKeyModalOpen}
          onOpenChange={setIsConfirmGenerateKeyModalOpen}
        >
          <DialogContent className='sm:max-w-md'>
            <DialogHeader>
              <DialogTitle>Create new API Key</DialogTitle>
              <DialogDescription>
                By clicking generate, you will be able to view your API key.
                Make sure to save it before closing the modal as you will not be
                able to view it again.
              </DialogDescription>
            </DialogHeader>
            <div className='flex flex-col space-y-4'>
              <Button
                onClick={() => generateApiKey()}
                disabled={isGeneratingApiKey}
              >
                {isGeneratingApiKey ? (
                  <div className='flex justify-center items-center h-full'>
                    <Spinner size='sm' className='text-primary-foreground' />
                  </div>
                ) : (
                  'Generate API Key'
                )}
              </Button>
            </div>
          </DialogContent>
        </Dialog>

        <Dialog
          open={isGenerateKeyModalOpen}
          onOpenChange={setIsGenerateKeyModalOpen}
        >
          <DialogContent className='max-h-[90vh] overflow-y-auto sm:max-w-lg'>
            {purpose === 'device' ? (
              <DeviceKeyBody
                apiKey={generatedApiKey?.data}
                signInOn={signInOn}
                onCopy={handleCopyKey}
              />
            ) : (
              <CodeKeyBody
                apiKey={generatedApiKey?.data}
                signInOn={signInOn}
                onCopy={handleCopyKey}
              />
            )}
          </DialogContent>
        </Dialog>
      </>
    )
  },
)

export default GenerateApiKey

type KeyBodyProps = {
  apiKey?: string
  signInOn: boolean
  onCopy: () => void
}

// Opened from Add a device: the QR code and the app steps lead
function DeviceKeyBody({ apiKey, signInOn, onCopy }: KeyBodyProps) {
  return (
    <>
      <DialogHeader>
        <DialogTitle>Your API key</DialogTitle>
        <DialogDescription>
          Use this API key to connect your device or authenticate your
          service.
        </DialogDescription>
      </DialogHeader>

      <div className='space-y-6'>
        <div className='flex justify-center p-4 bg-muted dark:bg-white rounded-lg '>
          {apiKey && (
            <QRCode value={apiKey} size={120} />
          )}
        </div>

        <div className='space-y-2'>
          <div className='flex items-center gap-2'>
            <code className='relative rounded bg-muted px-[0.5rem] py-[0.3rem] font-mono text-sm flex-1'>
              {apiKey}
            </code>
            <Button
              variant='outline'
              size='icon'
              aria-label='Copy API key'
              title='Copy API key'
              onClick={onCopy}
            >
              <Copy className='h-4 w-4' />
            </Button>
          </div>
        </div>

        <div className='space-y-4 text-sm'>
          <div className='space-y-2'>
            <h4 className='font-medium flex items-center gap-2'>
              <Smartphone className='h-4 w-4' />
              For Device Registration
            </h4>
            {signInOn ? (
              <p className='text-muted-foreground'>
                On app 2.11.0 or newer, a device connects without a key:
                tap Sign in with textbee in the app. To use this key, tap
                Use an API key instead, then scan the QR code or enter the
                key. Older apps show the QR code screen first.
              </p>
            ) : (
              <p className='text-muted-foreground'>
                Open the textbee app and scan the QR code, or manually
                enter the API key in the app and click register/update.
              </p>
            )}
          </div>

          <div className='space-y-2'>
            <h4 className='font-medium flex items-center gap-2'>
              <Download className='h-4 w-4' />
              Don&apos;t have the app?
            </h4>
            <p className='text-muted-foreground'>
              Download the APK from{' '}
              <a
                href={Routes.downloadAndroidApp}
                target='_blank'
                rel='noopener noreferrer'
                className='text-primary hover:underline'
              >
                {Routes.downloadAndroidApp}
              </a>{' '}
              and install it.
            </p>
          </div>

          <div className='space-y-2'>
            <h4 className='font-medium'>For External Services</h4>
            <p className='text-muted-foreground'>
              Copy the API key and store it securely for authenticating your
              external service with textbee.
            </p>
          </div>

          <div className='rounded-md bg-warning/10 p-3 mt-4'>
            <div className='flex items-center gap-2 text-warning'>
              <AlertTriangle className='h-4 w-4' />
              <p className='text-sm font-medium'>Important</p>
            </div>
            <p className='mt-2 text-sm text-warning'>
              Once you close this modal, you will not be able to view your
              API key again. Make sure to save it before closing.
            </p>
          </div>
        </div>
      </div>
    </>
  )
}

function KeyField({ apiKey, onCopy }: Pick<KeyBodyProps, 'apiKey' | 'onCopy'>) {
  return (
    <div className='flex items-start gap-2'>
      <code className='flex-1 break-all rounded-md border bg-muted px-3 py-2.5 font-mono text-sm'>
        {apiKey}
      </code>
      <Button onClick={onCopy} aria-label='Copy API key' className='h-11 shrink-0'>
        <Copy className='mr-2 h-4 w-4' />
        Copy
      </Button>
    </div>
  )
}

// Opened from the API keys list: the key is for code, so a first request leads
// and the device QR code waits behind a link
function CodeKeyBody({ apiKey, signInOn, onCopy }: KeyBodyProps) {
  const [language, setLanguage] = useState<QuickStartId>('curl')
  const [showQr, setShowQr] = useState(false)
  const qrPanelId = useId()
  const samples = apiKey ? buildQuickStart(apiKey) : null
  const active =
    QUICK_START_LANGUAGES.find((l) => l.id === language) ??
    QUICK_START_LANGUAGES[0]
  const install =
    language === 'sdk'
      ? `npm install ${SDK_PACKAGE}`
      : language === 'python-sdk'
        ? `pip install ${PYTHON_SDK_PACKAGE}`
        : null

  return (
    <>
      <DialogHeader>
        <DialogTitle>Your API key</DialogTitle>
        <DialogDescription>
          Use it in your code and integrations to send and read SMS.
        </DialogDescription>
      </DialogHeader>

      <div className='space-y-6'>
        <div className='space-y-2'>
          <KeyField apiKey={apiKey} onCopy={onCopy} />
          <p className='flex items-start gap-1.5 text-sm text-warning'>
            <AlertTriangle className='mt-0.5 h-4 w-4 shrink-0' />
            Copy it now. You cannot see this key again after you close this
            window.
          </p>
        </div>

        {samples && (
          <div className='space-y-2'>
            <div className='flex flex-wrap items-center justify-between gap-2'>
              <h4 className='text-sm font-medium'>Send your first SMS</h4>
              <div
                className='flex gap-1 rounded-lg bg-muted p-1'
                role='group'
                aria-label='Code language'
              >
                {QUICK_START_LANGUAGES.map((lang) => (
                  <button
                    key={lang.id}
                    type='button'
                    aria-pressed={language === lang.id}
                    onClick={() => setLanguage(lang.id)}
                    className={cn(
                      'rounded-md px-2.5 py-1 text-xs font-medium transition-colors max-md:px-3 max-md:py-2 max-md:text-sm',
                      language === lang.id
                        ? 'bg-background text-foreground shadow-sm'
                        : 'text-muted-foreground hover:text-foreground'
                    )}
                  >
                    {lang.label}
                  </button>
                ))}
              </div>
            </div>
            {install && (
              <p className='text-sm text-muted-foreground'>
                Install first:{' '}
                <code className='rounded bg-muted px-1 py-0.5 font-mono text-xs'>
                  {install}
                </code>
              </p>
            )}
            {/* A chunk that fails to load must not take the key with it */}
            <ErrorBoundary fallback={<PlainCode code={samples[language]} />}>
              <Suspense fallback={<PlainCode code={samples[language]} />}>
                <CodeBlock code={samples[language]} language={active.highlight} wrap />
              </Suspense>
            </ErrorBoundary>
            <p className='text-sm text-muted-foreground'>
              The key is already in the example. Change the number to your own,
              and make sure a device is connected.{' '}
              <Link
                href='/dashboard/messaging/api-guide'
                target='_blank'
                rel='noopener noreferrer'
                className='text-primary hover:underline'
              >
                Open the API guide
              </Link>
            </p>
          </div>
        )}

        <div className='space-y-3 border-t pt-4 text-sm'>
          <div className='flex items-start gap-3'>
            <Smartphone className='mt-0.5 h-4 w-4 shrink-0 text-muted-foreground' />
            <p className='text-muted-foreground'>
              {signInOn
                ? 'Connecting a device? It needs no key: tap Sign in with textbee in the app. '
                : 'Connecting a device? Scan the QR code in the textbee app, or paste the key. '}
              <button
                type='button'
                onClick={() => setShowQr((v) => !v)}
                aria-expanded={showQr}
                aria-controls={showQr ? qrPanelId : undefined}
                className='text-primary hover:underline'
              >
                {showQr
                  ? 'Hide QR code'
                  : signInOn
                    ? 'Older app? Show QR code'
                    : 'Show QR code'}
              </button>
            </p>
          </div>
          {showQr && (
            <div
              id={qrPanelId}
              className='flex flex-col items-center gap-4 rounded-lg bg-muted p-4 sm:flex-row'
            >
              <div
                role='img'
                aria-label='QR code of this API key'
                className='shrink-0 rounded-md bg-white p-2'
              >
                {apiKey && <QRCode value={apiKey} size={112} />}
              </div>
              <p className='text-muted-foreground'>
                {signInOn
                  ? 'For app versions before 2.11.0. Scan this code in the textbee app, or paste the key. '
                  : 'Scan this code in the textbee app, or paste the key. '}
                No app yet?{' '}
                <a
                  href={Routes.downloadAndroidApp}
                  target='_blank'
                  rel='noopener noreferrer'
                  className='text-primary hover:underline'
                >
                  Download it
                </a>
              </p>
            </div>
          )}
        </div>
      </div>
    </>
  )
}

// Same box as CodeBlock, without highlighting
function PlainCode({ code }: { code: string }) {
  return (
    <pre className='whitespace-pre-wrap break-all rounded-lg bg-muted p-4 pr-11 font-mono text-[0.8125rem] leading-relaxed'>
      {code}
    </pre>
  )
}
