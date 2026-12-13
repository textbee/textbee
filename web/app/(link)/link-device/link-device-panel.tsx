'use client'

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Label } from '@/components/ui/label'
import { Spinner } from '@/components/ui/spinner'
import { ApiEndpoints } from '@/config/api'
import { Routes } from '@/config/routes'
import httpBrowserClient from '@/lib/httpBrowserClient'
import { signOutTo } from '@/lib/sign-out'
import CodeInput, { incompleteCodeButtonClass } from '@/components/shared/code-input'
import {
  BAD_CODE_TEXT,
  CODE_LENGTH,
  isFramed,
  linkPageReturnPath,
  loadPage,
  normalizeCode,
  takeTypedCode,
  useIsFramed,
} from '@/lib/device-link'
import type { DeviceLinkLookup } from '@/lib/api/types'
import { cn } from '@/lib/utils'
import { authButtonClass } from '@/app/(app)/(auth)/(components)/auth-styles'
import Approval from './approval'
import {
  Ltr,
  REQUEST_TIMEOUT,
  TEXT,
  clearAddressCode,
  errorText,
  inTime,
  monotonicNow,
  responseOf,
  sessionEnded,
  textLinkClass,
  timeLeftAtAnswer,
  type AnswerClock,
  type BrowserDevice,
  type Source,
} from './shared'

type HighEntropyReader = {
  getHighEntropyValues?: (
    hints: string[]
  ) => Promise<{ model?: unknown; platform?: unknown }>
}

// The page never waits longer than this for the model
const BROWSER_DEVICE_WAIT_MS = 300

async function readBrowserDevice(): Promise<BrowserDevice> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const reader = (navigator as Navigator & { userAgentData?: HighEntropyReader })
      .userAgentData
    if (typeof reader?.getHighEntropyValues !== 'function') return {}
    const values = await Promise.race([
      reader.getHighEntropyValues(['model', 'platform']),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), BROWSER_DEVICE_WAIT_MS)
      }),
    ])
    const text = (value: unknown) =>
      typeof value === 'string' && value.trim() ? value.trim() : undefined
    const browserModel = text(values?.model)
    const browserPlatform = text(values?.platform)
    return {
      ...(browserModel && { browserModel }),
      ...(browserPlatform && { browserPlatform }),
    }
  } catch {
    return {}
  } finally {
    clearTimeout(timer)
  }
}

// The code field as it opens: empty, or with a code and the error it got.
// A note is a hint, not an error.
type Entry = { id: number; chars: string; error: string | null; note?: string }

type View =
  | { kind: 'starting' }
  | { kind: 'enter'; entry: Entry }
  | { kind: 'loading' }
  | { kind: 'ready'; data: DeviceLinkLookup; clock: AnswerClock }
  | { kind: 'done' }
  | { kind: 'cancelled' }
  | { kind: 'already' }
  | { kind: 'expired' }
  // retry repeats the lookup that failed
  | {
      kind: 'message'
      title: string
      text?: string
      retry?: Retry
    }

type Retry = { kind: 'lookup'; next: Source } | { kind: 'settle'; code: string }

// The first letter of the name, or of the email
function initialOf(name: string, email: string): string {
  const first = Array.from((name || email).trim())[0]
  return first ? first.toUpperCase() : '?'
}

// The link that changes the account, with its question
function SwitchAccount({
  who,
  label,
  className,
  onSwitch,
}: {
  who: string
  label: string
  className: string
  onSwitch: () => void
}) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <button
          type='button'
          className={className}
        >
          {label}
        </button>
      </AlertDialogTrigger>
      <AlertDialogContent className='max-w-[calc(100vw-2rem)] rounded-xl sm:max-w-md'>
        <AlertDialogHeader>
          <AlertDialogTitle>Switch account?</AlertDialogTitle>
          <AlertDialogDescription className='break-words [overflow-wrap:anywhere]'>
            You will be logged out of {who}. Log in with the other account to
            come back to this page. The code keeps working until it expires.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={onSwitch}>
            Log out and switch
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

function AccountRow({
  name,
  email,
  onSwitch,
}: {
  name: string
  email: string
  onSwitch: () => void
}) {
  const who = name || email
  return (
    <div className='flex items-center gap-3 border-b pb-4'>
      <span
        aria-hidden
        className='flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-medium text-muted-foreground'
      >
        {initialOf(name, email)}
      </span>
      <div className='min-w-0 flex-1'>
        {name ? (
          <>
            <p className='truncate text-sm font-medium' title={name}>
              {name}
            </p>
            <p className='truncate text-xs text-muted-foreground' title={email}>
              <Ltr>{email}</Ltr>
            </p>
          </>
        ) : (
          <p className='truncate text-sm font-medium' title={email}>
            <Ltr>{email}</Ltr>
          </p>
        )}
      </div>
      <SwitchAccount
        who={who}
        label='Switch account'
        className='shrink-0 rounded-sm text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
        onSwitch={onSwitch}
      />
    </div>
  )
}

export default function LinkDevicePanel({
  addressCode,
  preferredDevice: addressDevice,
  returnUrl = null,
  sessionEmail,
  sessionName = '',
}: {
  addressCode?: string
  // The device the dashboard's Reconnect named; the server decides whether to suggest it
  preferredDevice?: string
  // Set when the app opened the page and asked to be sent back after an approval
  returnUrl?: string | null
  sessionEmail: string
  // The name of the signed-in session; may be empty
  sessionName?: string
}) {
  const [view, setView] = useState<View>({ kind: 'starting' })
  // The device the dashboard's Reconnect named; a new start drops it, so it
  // is never suggested for another phone
  const [preferredDevice, setPreferredDevice] = useState(addressDevice)
  const [source, setSource] = useState<Source | null>(null)
  const [email, setEmail] = useState(sessionEmail)
  // A lookup started from the code field runs with the field still shown
  const [checking, setChecking] = useState(false)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const started = useRef(false)
  const firstView = useRef(true)
  const entryCount = useRef(0)
  // Counts the requests whose answer may change the view; the answer of an
  // older one is dropped
  const latest = useRef(0)
  const framed = useIsFramed()
  // Read once; the approval sends what the lookup sent
  const browserRead = useRef<Promise<BrowserDevice> | null>(null)
  const [browserDevice, setBrowserDevice] = useState<BrowserDevice>({})

  const enter = useCallback(
    (chars = '', error: string | null = null, note?: string) => {
      entryCount.current += 1
      latest.current += 1
      setView({
        kind: 'enter',
        entry: { id: entryCount.current, chars, error, note },
      })
    },
    []
  )

  const lookup = useCallback(
    async (next: Source, fromField = false) => {
      setSource(next)
      if (fromField) setChecking(true)
      else setView({ kind: 'loading' })
      const again: Retry = { kind: 'lookup', next }
      try {
        browserRead.current ??= readBrowserDevice()
        const device = await browserRead.current
        setBrowserDevice(device)
        const response = await inTime(
          httpBrowserClient.get(
            ApiEndpoints.auth.deviceLink(next.code, preferredDevice),
            { ...REQUEST_TIMEOUT, params: device }
          )
        )
        const at = monotonicNow()
        const data = response.data?.data as DeviceLinkLookup | undefined
        if (!data || typeof data !== 'object') {
          setView({
            kind: 'message',
            title: TEXT.unreachableTitle,
            text: TEXT.failed,
            retry: again,
          })
          return
        }
        if (data.accountEmail) setEmail(data.accountEmail)
        // The code must be typed, so a code that was not typed leaves the address
        if (data.mustTypeCode === true && !next.typed) clearAddressCode()
        if (data.status === 'approved') setView({ kind: 'already' })
        else if (data.status === 'denied') setView({ kind: 'cancelled' })
        else {
          const leftMs = timeLeftAtAnswer(data, response.headers?.date)
          setView({ kind: 'ready', data, clock: { leftMs, at } })
        }
      } catch (error) {
        if (sessionEnded(error)) return
        const status = responseOf(error)?.status
        if (status === 404 || status === 429) {
          // A wrong, expired or used code, or too many tries: back to the
          // field. A typed code stays to be fixed; a code from the address
          // is never put in the field, so it can never pass as typed.
          clearAddressCode()
          enter(next.typed ? next.code : '', errorText(error))
        } else {
          setView({
            kind: 'message',
            title: status === 503 ? TEXT.offTitle : TEXT.unreachableTitle,
            text: errorText(error),
            retry: again,
          })
        }
      } finally {
        setChecking(false)
      }
    },
    [enter, preferredDevice]
  )

  // An approve or cancel answered 404: the request ended. A fresh lookup
  // tells whether this user approved it in another tab, or cancelled it
  const settle = useCallback(async (code: string) => {
    const mine = ++latest.current
    try {
      const device = browserRead.current ? await browserRead.current : {}
      const response = await inTime(
        httpBrowserClient.get(ApiEndpoints.auth.deviceLink(code), {
          ...REQUEST_TIMEOUT,
          params: device,
        })
      )
      if (mine !== latest.current) return
      const status = (response.data?.data as DeviceLinkLookup | undefined)?.status
      if (status === 'approved') setView({ kind: 'already' })
      else if (status === 'denied') setView({ kind: 'cancelled' })
      // Still pending, or an answer it cannot read: not known how it ended
      else {
        setView({
          kind: 'message',
          title: TEXT.unreachableTitle,
          text: TEXT.failed,
          retry: { kind: 'settle', code },
        })
      }
    } catch (error) {
      if (sessionEnded(error) || mine !== latest.current) return
      const status = responseOf(error)?.status
      if (status === 404) {
        setView({ kind: 'expired' })
        return
      }
      // Not known how the request ended: say so and check again on a press
      setView({
        kind: 'message',
        title:
          status === 503
            ? TEXT.offTitle
            : status === 429
              ? TEXT.tooManyTitle
              : TEXT.unreachableTitle,
        text: errorText(error),
        retry: { kind: 'settle', code },
      })
    }
  }, [])

  // Only the approval can expire; a newer view stays
  const markExpired = useCallback(
    () =>
      setView((current) =>
        current.kind === 'ready' ? { kind: 'expired' } : current
      ),
    []
  )

  // Runs once: the stored code is taken only when the address has none, and
  // it is removed on every load
  useEffect(() => {
    if (started.current) return
    started.current = true
    const stored = takeTypedCode()
    // Inside another site's frame the page offers nothing to approve. Read
    // directly: the hook still says null while the page hydrates
    if (isFramed()) return
    if (addressCode !== undefined) {
      const code = normalizeCode(addressCode)
      if (code) {
        void lookup({ code, typed: false, fromDashboard: false })
      } else {
        clearAddressCode()
        // The user typed nothing yet, so this is no error of theirs
        enter('', null, TEXT.linkNoCode)
      }
    } else if (stored) {
      void lookup({ code: stored, typed: true, fromDashboard: true })
    } else {
      enter()
    }
  }, [addressCode, lookup, enter])

  // Opened from the app: back to the app once, right after this approval.
  // The page stays, with its button as the way back.
  const returned = useRef(false)
  useEffect(() => {
    if (view.kind !== 'done' || !returnUrl || returned.current) return
    returned.current = true
    loadPage(returnUrl)
  }, [view.kind, returnUrl])

  // A new state moves focus to its heading, so screen readers announce it.
  // The code field takes focus itself.
  useEffect(() => {
    if (firstView.current) {
      firstView.current = false
      return
    }
    if (view.kind !== 'enter') headingRef.current?.focus()
  }, [view])

  // Another code, from an empty field and an address without a code
  const startOver = () => {
    clearAddressCode(['device'])
    setPreferredDevice(undefined)
    setSource(null)
    enter()
  }

  // The login library would build the address from its own site setting,
  // which can be another site; this page builds it from its own origin
  const switchAccount = () => {
    // The address as it is now: a refused code is no longer in it
    const { pathname, search, hash, origin } = window.location
    // The link page cannot loop, so it loads again even after a failure
    return signOutTo(linkPageReturnPath(`${pathname}${search}${hash}`, origin), {
      loadOnFailure: true,
    })
  }

  // The card of the login page, with the account on top and the page title
  const shell = (children: ReactNode, line?: string, withTitle = true) => (
    <Card className='w-full max-w-[560px] rounded-2xl shadow-[0_16px_40px_-20px_rgb(28_27_26/0.18)]'>
      <CardContent className='flex flex-col gap-5 rounded-xl px-5 py-6 sm:px-7 sm:py-8'>
        <AccountRow
          name={sessionName.trim()}
          email={email}
          onSwitch={() => void switchAccount()}
        />
        {withTitle && (
          <div className='space-y-1.5'>
            <h1 className='text-[26px] font-semibold leading-8 tracking-tight sm:text-2xl'>
              {TEXT.title}
            </h1>
            {line && (
              <p
                ref={headingRef}
                tabIndex={-1}
                className='text-[15px] leading-[22px] text-muted-foreground focus:outline-none sm:text-sm'
              >
                {line}
              </p>
            )}
          </div>
        )}
        {children}
      </CardContent>
    </Card>
  )

  // The title of a state other than the code field; it takes focus when
  // the state appears, so screen readers announce it
  const titleHeading = (text: ReactNode) => (
    <h1
      ref={headingRef}
      tabIndex={-1}
      className='text-[26px] font-semibold leading-8 tracking-tight focus:outline-none sm:text-2xl'
    >
      {text}
    </h1>
  )

  // A state that ends the request: its own title, a short text and the
  // next steps
  const endState = (
    title: string,
    text: string | undefined,
    actions: ReactNode,
    // A quieter next step under the buttons
    textLink?: ReactNode
  ) =>
    shell(
      <>
        <div className='space-y-1.5'>
          {titleHeading(title)}
          {text && (
            <p className='text-[15px] leading-[22px] text-muted-foreground sm:text-sm'>
              {text}
            </p>
          )}
        </div>
        {/* The main button comes first: on top on a phone, on the right on
            a wider screen, as on the approval */}
        <div className='flex flex-col gap-2 sm:flex-row-reverse'>{actions}</div>
        {textLink && <div className='-mt-1 text-center text-sm'>{textLink}</div>}
      </>,
      undefined,
      false
    )

  const backToDashboard = (
    <Button asChild variant='outline' className={cn(authButtonClass, 'sm:flex-1')}>
      <a href={Routes.dashboard}>Back to dashboard</a>
    </Button>
  )

  const anotherCode = (label: string) => (
    <Button type='button' className={cn(authButtonClass, 'sm:flex-1')} onClick={startOver}>
      {label}
    </Button>
  )

  if (framed === true) return <FramedNotice />

  switch (view.kind) {
    case 'starting':
    case 'loading':
      return shell(
        <div className='flex justify-center py-6'>
          <Spinner size='md' color='muted' />
        </div>
      )
    case 'enter':
      return shell(
        <EnterCode
          key={view.entry.id}
          entry={view.entry}
          busy={checking}
          onCode={(code, typed) =>
            void lookup({ code, typed, fromDashboard: false }, true)
          }
        />,
        TEXT.enterLine
      )
    case 'done':
      // Opened from the app: back to the app first; otherwise the dashboard
      return returnUrl
        ? endState(
            TEXT.doneTitle,
            TEXT.done,
            <Button asChild className={cn(authButtonClass, 'sm:flex-1')}>
              <a href={returnUrl}>{TEXT.returnToApp}</a>
            </Button>,
            <a href={Routes.dashboard} className={textLinkClass}>
              {TEXT.goToDashboard}
            </a>
          )
        : endState(
            TEXT.doneTitle,
            TEXT.done,
            <Button asChild className={cn(authButtonClass, 'sm:flex-1')}>
              <a href={Routes.dashboard}>{TEXT.goToDashboard}</a>
            </Button>,
            <button type='button' onClick={startOver} className={textLinkClass}>
              {TEXT.connectAnother}
            </button>
          )
    case 'already':
      return endState(
        TEXT.alreadyTitle,
        TEXT.already,
        <>
          {anotherCode('Enter another code')}
          {backToDashboard}
        </>
      )
    case 'cancelled':
      return endState(
        TEXT.cancelledTitle,
        TEXT.cancelled,
        <>
          {anotherCode('Enter another code')}
          {backToDashboard}
        </>
      )
    case 'expired':
      return endState(
        TEXT.expiredTitle,
        TEXT.expired,
        <>
          {anotherCode('Enter a new code')}
          {backToDashboard}
        </>
      )
    case 'message': {
      const retry = view.retry
      return endState(
        view.title,
        view.text,
        <>
          {retry ? (
            <Button
              type='button'
              className={cn(authButtonClass, 'sm:flex-1')}
              // The loading card replaces this one, so it cannot send twice
              onClick={() => {
                if (retry.kind === 'lookup') {
                  void lookup(retry.next)
                } else {
                  setView({ kind: 'loading' })
                  void settle(retry.code)
                }
              }}
            >
              Try again
            </Button>
          ) : (
            anotherCode('Enter another code')
          )}
          {backToDashboard}
        </>
      )
    }
    case 'ready':
      return (
        <Approval
          data={view.data}
          clock={view.clock}
          source={source as Source}
          preferredDevice={preferredDevice}
          browserDevice={browserDevice}
          headingRef={headingRef}
          account={
            <p className='break-words [overflow-wrap:anywhere]'>
              Signed in as <Ltr>{email}</Ltr>.{' '}
              <SwitchAccount
                who={sessionName.trim() || email}
                label='Not you?'
                className='rounded-sm underline underline-offset-4 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
                onSwitch={() => void switchAccount()}
              />
            </p>
          }
          onDone={() => setView({ kind: 'done' })}
          onCancelled={() => setView({ kind: 'cancelled' })}
          onGone={() => settle((source as Source).code)}
          onExpired={markExpired}
          onStop={(text) => setView({ kind: 'message', title: text })}
        />
      )
  }
}

export function FramedNotice() {
  return (
    <Card className='w-full max-w-[560px] rounded-2xl'>
      <CardContent className='px-5 py-6 sm:px-7 sm:py-8'>
        <p className='text-sm'>{TEXT.framed}</p>
      </CardContent>
    </Card>
  )
}

function EnterCode({
  entry,
  busy,
  onCode,
}: {
  entry: Entry
  busy: boolean
  // typed: false for a code that came from a pasted link
  onCode: (code: string, typed: boolean) => void
}) {
  const [chars, setChars] = useState(entry.chars)
  // A code from a link stays not typed until the field is empty again
  const [fromLink, setFromLink] = useState(false)
  const [error, setError] = useState<string | null>(entry.error)
  const [note, setNote] = useState(entry.note)
  const inputRef = useRef<HTMLInputElement>(null)
  const inputId = useId()
  const errorId = useId()
  const noteId = useId()
  const complete = chars.length === CODE_LENGTH

  // A code that came back with an error is selected, ready to fix or retype
  useEffect(() => {
    const input = inputRef.current
    if (!input) return
    input.focus()
    if (entry.error) input.select()
  }, [entry])

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    if (!complete) {
      setNote(undefined)
      setError(BAD_CODE_TEXT)
      return
    }
    onCode(chars, !fromLink)
  }

  return (
    <form
      onSubmit={submit}
      // Continue is off until the code is complete, so Enter would do
      // nothing; it explains instead
      onKeyDown={(event) => {
        // An Enter that picks a keyboard suggestion is not a submit
        if (event.nativeEvent.isComposing) return
        if (event.key === 'Enter' && !complete && !busy) {
          event.preventDefault()
          setNote(undefined)
          setError(BAD_CODE_TEXT)
        }
      }}
      noValidate
      className='flex flex-col gap-2'
    >
      <Label htmlFor={inputId}>Enter the code shown in the app</Label>
      <CodeInput
        ref={inputRef}
        id={inputId}
        chars={chars}
        onChars={(next, linked) => {
          setChars(next)
          setFromLink((was) => linked || (was && next.length > 0))
          setError(null)
          setNote(undefined)
        }}
        invalid={!!error}
        describedBy={error ? errorId : note ? noteId : undefined}
        readOnly={busy}
        // No example code beside the note, where it would read as the
        // code from the link
        placeholder={note ? '' : undefined}
      />
      {note && !error && (
        <p id={noteId} className='text-xs text-muted-foreground'>
          {note}
        </p>
      )}
      {error && (
        <p id={errorId} role='alert' className='text-sm text-destructive'>
          {error}
        </p>
      )}
      <Button
        type='submit'
        className={cn(authButtonClass, 'mt-2', !complete && incompleteCodeButtonClass)}
        disabled={!complete || busy}
        aria-busy={busy}
      >
        {busy && <Spinner size='sm' color='white' />}
        Continue
      </Button>
    </form>
  )
}
