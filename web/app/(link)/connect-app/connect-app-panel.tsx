'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import axios from 'axios'
import {
  AlertTriangle,
  BadgeCheck,
  Check,
  Clock,
  Info,
  Plug,
  X,
  type LucideIcon,
} from 'lucide-react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Spinner } from '@/components/ui/spinner'
import { ApiEndpoints } from '@/config/api'
import { Routes } from '@/config/routes'
import { toast } from '@/hooks/use-toast'
import httpBrowserClient from '@/lib/httpBrowserClient'
import { signOutTo } from '@/lib/sign-out'
import { isFramed, linkPageReturnPath, loadPage, useIsFramed } from '@/lib/device-link'
import {
  connectionErrorOf,
  isZapierConnection,
  nameLine,
  needsWarning,
  readView,
  returnLine,
  safeReturnUrl,
  type AppConnectionError,
  type AppConnectionView,
} from '@/lib/app-connection'
import { cn } from '@/lib/utils'
import { apiErrorText } from '@/lib/utils/errorHandler'
import { waitingButtonClass } from '@/components/shared/code-input'
import {
  LinkCard,
  LinkFoot,
  LinkHead,
  LinkIcon,
  LinkOther,
  mainButtonClass,
} from '../(components)/link-card'
import { TEXT } from './text'

// How long the page waits before it says what to do when the app does not open
export const NOTHING_HAPPENS_MS = 3_000
const REQUEST_TIMEOUT = { timeout: 15_000 }

type View =
  | { kind: 'loading' }
  | { kind: 'failed' }
  | { kind: 'ready'; data: AppConnectionView }
  | { kind: 'decided'; decision: 'approved' | 'denied'; data: AppConnectionView }
  | { kind: 'ended'; reason: AppConnectionError; data: AppConnectionView | null }

const textLinkClass =
  'rounded-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

function responseOf(error: unknown) {
  return axios.isAxiosError(error) ? error.response : undefined
}

// The API client already sends the user to log in again
function sessionEnded(error: unknown): boolean {
  const response = responseOf(error)
  return (
    response?.status === 401 &&
    (response.data as { code?: unknown } | undefined)?.code === 'AUTH_INVALID'
  )
}

export default function ConnectAppPanel({
  id,
  sessionEmail,
  selfHostedUrl,
}: {
  // Null when the address holds no valid request id
  id: string | null
  sessionEmail: string
  // Where to connect a self-hosted server instead, while that is on
  selfHostedUrl?: string
}) {
  const [view, setView] = useState<View>(
    id ? { kind: 'loading' } : { kind: 'ended', reason: 'not_found', data: null }
  )
  const [busy, setBusy] = useState<'approve' | 'deny' | null>(null)
  // Blocks a second decision before the first one renders as busy
  const deciding = useRef(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [switching, setSwitching] = useState(false)
  const [late, setLate] = useState(false)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const firstView = useRef(true)
  const started = useRef(false)
  const framed = useIsFramed()

  // The page starts in the loading state, so only a retry sets it again
  const load = useCallback(async (retry = false) => {
    if (!id) return
    if (retry) setView({ kind: 'loading' })
    try {
      const response = await httpBrowserClient.get(
        ApiEndpoints.auth.appConnection(id),
        REQUEST_TIMEOUT
      )
      const data = readView(response.data)
      setView(data ? { kind: 'ready', data } : { kind: 'failed' })
    } catch (error) {
      // The API client sends the user to log in and back here
      if (sessionEnded(error)) return
      const response = responseOf(error)
      const reason = connectionErrorOf(response?.status, response?.data)
      setView(reason ? { kind: 'ended', reason, data: null } : { kind: 'failed' })
    }
  }, [id])

  useEffect(() => {
    if (started.current) return
    started.current = true
    // Inside another site's frame the page offers nothing to allow. Read
    // directly: the hook still says null while the page hydrates
    if (isFramed()) return
    void load()
  }, [load])

  // A new state moves focus to its heading, so screen readers announce it
  useEffect(() => {
    if (firstView.current) {
      firstView.current = false
      return
    }
    headingRef.current?.focus()
  }, [view.kind])

  // After a decision the page says what to do if the app does not open
  useEffect(() => {
    if (view.kind !== 'decided') return
    const timer = setTimeout(() => setLate(true), NOTHING_HAPPENS_MS)
    return () => clearTimeout(timer)
  }, [view.kind])

  // Only a click sends a decision. A repeat click gives a fresh returnUrl.
  const decide = async (decision: 'approve' | 'deny', data: AppConnectionView) => {
    if (!id || deciding.current) return
    deciding.current = true
    setBusy(decision)
    setActionError(null)
    try {
      const response = await httpBrowserClient.post(
        decision === 'approve'
          ? ApiEndpoints.auth.approveAppConnection(id)
          : ApiEndpoints.auth.denyAppConnection(id),
        {},
        REQUEST_TIMEOUT
      )
      const returnUrl = safeReturnUrl(response.data?.returnUrl)
      if (!returnUrl) {
        setActionError(TEXT.badAnswer)
        return
      }
      setLate(false)
      setView({
        kind: 'decided',
        decision: decision === 'approve' ? 'approved' : 'denied',
        data,
      })
      // The hosted MCP server finishes the connection and sends the user on
      loadPage(returnUrl)
    } catch (error) {
      if (sessionEnded(error)) return
      const response = responseOf(error)
      const reason = connectionErrorOf(response?.status, response?.data)
      if (reason) setView({ kind: 'ended', reason, data })
      else setActionError(TEXT.actionFailed)
    } finally {
      deciding.current = false
      setBusy(null)
    }
  }

  // Signs out and comes back to this page, built from its own origin
  const switchAccount = async () => {
    if (switching) return
    setSwitching(true)
    const { pathname, search, origin } = window.location
    // This page cannot loop, so it loads again even after a failure
    await signOutTo(linkPageReturnPath(`${pathname}${search}`, origin), {
      loadOnFailure: true,
    })
    setSwitching(false)
  }

  const resend = async () => {
    try {
      await httpBrowserClient.post(ApiEndpoints.auth.sendEmailVerificationEmail())
      toast({ title: 'Verification email sent', description: sessionEmail || undefined })
    } catch (error) {
      if (sessionEnded(error)) return
      toast({
        variant: 'destructive',
        title: 'Could not send the email',
        description: apiErrorText(error, 'Please try again in a moment.'),
      })
    }
  }

  const shell = (children: ReactNode) => (
    <LinkCard>
      <div className='flex flex-col gap-5 pt-4'>{children}</div>
    </LinkCard>
  )

  const head = (Icon: LucideIcon, title: ReactNode, text?: ReactNode, more?: ReactNode) => (
    <LinkHead
      icon={<Icon strokeWidth={1.5} />}
      title={title}
      text={text}
      headingRef={headingRef}
    >
      {more}
    </LinkHead>
  )

  const dashboardLink = (
    <Button asChild variant='outline' className={mainButtonClass}>
      <a href={Routes.dashboard}>{TEXT.goToDashboard}</a>
    </Button>
  )

  const switchButton = (
    <Button
      type='button'
      className={mainButtonClass}
      disabled={switching}
      onClick={() => void switchAccount()}
    >
      {switching && <Spinner size='sm' color='white' />}
      {TEXT.useAnotherAccount}
    </Button>
  )

  // A state that ends the request on this page: a title, a short text, and
  // a button
  const endState = (Icon: LucideIcon, title: string, text: string, action: ReactNode) =>
    shell(
      <>
        {head(Icon, title, text)}
        {action}
      </>
    )

  if (framed === true) {
    return shell(<p className='text-center text-sm'>{TEXT.framed}</p>)
  }

  switch (view.kind) {
    case 'loading':
      // The outline of the question, so the card keeps its width and place
      return shell(
        <div role='status' className='flex flex-col items-center gap-5'>
          <span className='sr-only'>Loading</span>
          <div className='flex w-full flex-col items-center gap-2'>
            <LinkIcon>
              <Plug strokeWidth={1.5} />
            </LinkIcon>
            <Skeleton className='h-8 w-3/4' />
            <Skeleton className='h-5 w-1/2' />
          </div>
          <Skeleton className='h-56 w-full rounded-xl' />
          <Skeleton className='h-5 w-3/4' />
          <Skeleton className='h-5 w-4/5' />
          <div className='flex w-full flex-col gap-3'>
            <Skeleton className='h-12 w-full sm:h-11' />
            <Skeleton className='h-12 w-full sm:h-11' />
          </div>
          <div className='flex w-full flex-col items-center'>
            <Skeleton className='my-1 h-3 w-11/12' />
            <Skeleton className='my-1 h-3 w-4/5' />
          </div>
        </div>
      )
    case 'failed':
      return shell(
        <>
          {head(AlertTriangle, TEXT.loadFailed)}
          <Button type='button' className={mainButtonClass} onClick={() => void load(true)}>
            {TEXT.tryAgain}
          </Button>
        </>
      )
    case 'ended': {
      const data = view.data
      switch (view.reason) {
        case 'expired':
          return endState(Clock, TEXT.expiredTitle, TEXT.expiredText(data), dashboardLink)
        case 'used':
          return endState(AlertTriangle, TEXT.usedTitle, TEXT.usedText(data), dashboardLink)
        case 'other_account':
          return endState(AlertTriangle, TEXT.otherAccountTitle, TEXT.otherAccountText(data), switchButton)
        case 'account_blocked':
          return endState(AlertTriangle, TEXT.blockedTitle, TEXT.blockedText, switchButton)
        case 'not_found':
          return endState(AlertTriangle, TEXT.notFoundTitle, TEXT.notFoundText, dashboardLink)
      }
      return null
    }
    case 'decided': {
      const data = view.data
      const approved = view.decision === 'approved'
      return shell(
        head(
          approved ? Check : X,
          approved ? TEXT.approvedTitle(data) : TEXT.deniedTitle,
          !approved && TEXT.deniedText(data),
          <>
            <p
              role='status'
              className='flex max-w-full items-center justify-center gap-2 text-[15px] leading-[22px] text-muted-foreground sm:text-sm'
            >
              <Spinner size='sm' color='muted' aria-hidden className='shrink-0' />
              <span className='min-w-0 break-words [overflow-wrap:anywhere]'>
                {TEXT.returning(data)}
              </span>
            </p>
            {late && (
              <p className='max-w-full break-words text-pretty text-[15px] leading-[22px] text-muted-foreground [overflow-wrap:anywhere] sm:text-sm'>
                {TEXT.nothingHappens(data)}
              </p>
            )}
          </>
        )
      )
    }
    case 'ready':
      return shell(
        <Pending
          data={view.data}
          busy={busy}
          switching={switching}
          actionError={actionError}
          selfHostedUrl={
            isZapierConnection(view.data) || view.data.appScope === 'sheets'
              ? undefined
              : selfHostedUrl
          }
          head={head}
          onDecide={(decision) => void decide(decision, view.data)}
          onSwitch={() => void switchAccount()}
          onResend={() => void resend()}
        />
      )
  }
}

function Pending({
  data,
  busy,
  switching,
  actionError,
  selfHostedUrl,
  head,
  onDecide,
  onSwitch,
  onResend,
}: {
  data: AppConnectionView
  busy: 'approve' | 'deny' | null
  switching: boolean
  actionError: string | null
  selfHostedUrl?: string
  head: (Icon: LucideIcon, title: ReactNode, text?: ReactNode) => ReactNode
  onDecide: (decision: 'approve' | 'deny') => void
  onSwitch: () => void
  onResend: () => void
}) {
  const line = nameLine(data)
  const { account } = data
  const sheets = data.appScope === 'sheets'
  return (
    <>
      {head(
        Plug,
        <>
          {TEXT.pendingTitle(data)}
          {data.nameConfirmed && (
            <span className='ml-2 inline-flex translate-y-[-3px] items-center gap-1 rounded-full border border-primary/30 px-2 align-middle text-xs font-medium leading-5 tracking-normal text-primary'>
              <BadgeCheck aria-hidden className='h-3.5 w-3.5' />
              {TEXT.verified}
            </span>
          )}
        </>,
        line
      )}

      <div className='space-y-2.5 rounded-xl border px-3.5 py-3'>
        <p className='break-words text-sm font-medium [overflow-wrap:anywhere]'>
          {TEXT.canDo(data)}
        </p>
        <ul className='space-y-1.5'>
          {(sheets ? TEXT.sheetsAbilities : TEXT.abilities).map((ability) => (
            <li key={ability} className='flex items-start gap-2 text-sm'>
              <Check aria-hidden className='mt-0.5 h-4 w-4 shrink-0 text-muted-foreground' />
              {ability}
            </li>
          ))}
        </ul>
        <p className='text-sm text-muted-foreground'>{sheets ? TEXT.sheetsCannotDo : TEXT.cannotDo}</p>
      </div>

      <p className='break-words text-center text-sm text-muted-foreground [overflow-wrap:anywhere]'>
        {returnLine(data)}
      </p>

      {needsWarning(data) && (
        <Alert variant='warning'>
          <AlertTriangle className='h-4 w-4 text-warning' />
          <AlertDescription className='break-words [overflow-wrap:anywhere]'>
            {TEXT.warning(data.returnHost)}
          </AlertDescription>
        </Alert>
      )}

      {(account.deviceCount === 0 || !account.emailVerified) && (
        <div className='space-y-2'>
          {account.deviceCount === 0 && (
            <p className='flex items-start gap-2 text-sm'>
              <Info aria-hidden className='mt-0.5 h-4 w-4 shrink-0 text-muted-foreground' />
              <span className='break-words [overflow-wrap:anywhere]'>
                {TEXT.noDevice(data)}{' '}
                <a
                  href={Routes.dashboard}
                  target='_blank'
                  rel='noopener noreferrer'
                  className={textLinkClass}
                >
                  {TEXT.addDevice}
                </a>
              </span>
            </p>
          )}
          {!account.emailVerified && (
            <p className='flex items-start gap-2 text-sm'>
              <Info aria-hidden className='mt-0.5 h-4 w-4 shrink-0 text-muted-foreground' />
              <span className='break-words [overflow-wrap:anywhere]'>
                {TEXT.unverified(data)}{' '}
                <button type='button' onClick={onResend} className={textLinkClass}>
                  {TEXT.resend}
                </button>
              </span>
            </p>
          )}
        </div>
      )}

      {/* Above the buttons, so nobody allows an app on the wrong account */}
      <p className='break-words text-center text-sm text-muted-foreground [overflow-wrap:anywhere]'>
        {TEXT.signedInAs}{' '}
        <bdi dir='ltr'>{account.email}</bdi>.{' '}
        <button
          type='button'
          onClick={onSwitch}
          disabled={switching || busy !== null}
          className={cn(textLinkClass, 'disabled:opacity-60')}
        >
          {TEXT.useAnotherAccount}
        </button>
      </p>

      {actionError && (
        <Alert variant='destructive'>
          <AlertDescription>{actionError}</AlertDescription>
        </Alert>
      )}

      {/* The main button comes first, as on the device page */}
      <div className='flex flex-col gap-3'>
        <Button
          type='button'
          // Only the button that runs keeps its colour
          className={cn(mainButtonClass, busy !== 'approve' && waitingButtonClass)}
          disabled={busy !== null || switching}
          onClick={() => onDecide('approve')}
        >
          {busy === 'approve' && <Spinner size='sm' color='white' />}
          {TEXT.allow}
        </Button>
        <Button
          type='button'
          variant='outline'
          className={mainButtonClass}
          disabled={busy !== null || switching}
          onClick={() => onDecide('deny')}
        >
          {busy === 'deny' && <Spinner size='sm' color='muted' />}
          {TEXT.cancel}
        </Button>
      </div>

      {selfHostedUrl && <LinkOther href={selfHostedUrl}>{TEXT.selfHosted}</LinkOther>}

      <LinkFoot>
        <p className='break-words [overflow-wrap:anywhere]'>{TEXT.finePrint(data)}</p>
      </LinkFoot>
    </>
  )
}
