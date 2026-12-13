'use client'

import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react'
import { AlertTriangle, ArrowLeft, ChevronDown, ChevronRight, Info, Smartphone } from 'lucide-react'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Spinner } from '@/components/ui/spinner'
import CodeInput, { incompleteCodeButtonClass } from '@/components/shared/code-input'
import { HintPopover } from '@/components/shared/hint-popover'
import { ApiEndpoints } from '@/config/api'
import { Routes } from '@/config/routes'
import { toast } from '@/hooks/use-toast'
import httpBrowserClient from '@/lib/httpBrowserClient'
import {
  BAD_CODE_TEXT,
  CODE_LENGTH,
  displayCode,
  isFramed,
  normalizeCode,
} from '@/lib/device-link'
import type {
  DeviceLinkActiveDevice,
  DeviceLinkDeviceOption,
  DeviceLinkLookup,
} from '@/lib/api/types'
import { cn } from '@/lib/utils'
import {
  Ltr,
  PRESS_GAP_MS,
  REQUEST_TIMEOUT,
  TEXT,
  clearAddressCode,
  deviceLine,
  deviceTitle,
  disconnectedText,
  errorText,
  inTime,
  modelName,
  monotonicNow,
  remainingLabel,
  responseOf,
  sessionEnded,
  textLinkClass,
  turnOnBoxOf,
  turnOnFor,
  upgradeOffer,
  useCountdown,
  type AnswerClock,
  type BrowserDevice,
  type Source,
} from './shared'
import {
  devicesOf,
  firstScreen,
  firstToTurnOff,
  keptPicks,
  likelyDevices,
  needsRoom,
  newOptionOf,
  roomList,
  roomNeeded,
  sameModelDevices,
  screenStillFits,
  type Screen,
} from './screens'

// Coming back to the page reads the choices again at most this often
const RECHECK_GAP_MS = 3000

// The countdown shows only when the time gets short
const COUNTDOWN_FROM_MS = 60_000

// Devices to turn off shown before "Show all"
const ROOM_SHOWN = 3

const UNKNOWN_PLACE = 'Unknown place'

type ApproveBody = Record<string, string | boolean | string[]>

// What a button of the page asks the server to do
type Target =
  | { action: 'new'; turnOff?: string[] }
  | { action: 'reconnect'; deviceId: string; turnOn?: boolean; turnOff?: string[] }

const mainButtonClass =
  'h-auto min-h-12 w-full whitespace-normal text-balance py-2.5 text-center text-base [overflow-wrap:anywhere] sm:min-h-11 sm:text-sm'
const quietButtonClass =
  'rounded-sm text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50'
const listClass = 'w-full divide-y overflow-hidden rounded-xl border bg-card text-left'

// W1 is a reminder, not a risk, so it shows as plain grey text
function Warning({ id, text, code }: { id: string; text: string; code?: string }) {
  if (code === 'W1') {
    return (
      <p id={id} className='mt-1 text-xs leading-5 text-muted-foreground'>
        {text}
      </p>
    )
  }
  return (
    <p id={id} className='mt-1 flex items-start gap-1.5 text-xs leading-5 text-warning'>
      <AlertTriangle aria-hidden className='mt-[3px] h-3 w-3 shrink-0' />
      <span>{text}</span>
    </p>
  )
}

export default function Approval({
  data: firstData,
  clock,
  source,
  headingRef,
  account,
  onDone,
  onCancelled,
  onGone,
  onExpired,
  onStop,
  preferredDevice,
  browserDevice,
}: {
  data: DeviceLinkLookup
  clock: AnswerClock
  source: Source
  headingRef: RefObject<HTMLHeadingElement | null>
  // Who is signed in, with the way to another account
  account: ReactNode
  onDone: () => void
  onCancelled: () => void
  // The request ended on the server (approve or cancel answered 404); the
  // buttons stay off until the check of how it ended answers
  onGone: () => Promise<void>
  // The countdown reached zero
  onExpired: () => void
  onStop: (text: string) => void
  preferredDevice?: string
  browserDevice: BrowserDevice
}) {
  // The choices of the lookup, read again when a device may have been turned
  // off in another tab. The user's own choices stay.
  const [data, setData] = useState(firstData)
  const devices = devicesOf(data)
  const newOption = newOptionOf(data)
  const blocked = data.mode === 'blocked'
  const strong = data.strongSameNetwork === true

  // The screens the user went through; Back removes the last one
  const [steps, setSteps] = useState<Screen[]>(() => [
    firstScreen(firstData, preferredDevice),
  ])
  const screen = steps[steps.length - 1]
  const screenDevice =
    screen.kind === 'device' || screen.kind === 'named'
      ? devices.find((option) => option.deviceId === screen.deviceId)
      : undefined

  // The answer on the question screen: a device, 'new', or nothing yet
  const [answer, setAnswer] = useState<string | null>(() =>
    likelyDevices(firstData).some((option) => option.deviceId === firstData.suggested)
      ? firstData.suggested
      : null
  )
  // The device picked on each list opened from the options
  const [listPick, setListPick] = useState<Partial<Record<Screen['kind'], string>>>({})
  const [name, setName] = useState(data.defaultName ?? '')
  const [optionsOpen, setOptionsOpen] = useState(false)
  // The box in the options, and the one beside a default device that leaves.
  // Apart, so a tick never counts for a question the user does not see.
  const [makeDefault, setMakeDefault] = useState(false)
  const [takeOver, setTakeOver] = useState(true)
  // The user's ticks of the turn-on box, per device; the server's default until then
  const [turnOnPicks, setTurnOnPicks] = useState<Record<string, boolean>>({})
  // The devices to turn off; null until the user picks
  const [roomPicks, setRoomPicks] = useState<string[] | null>(null)
  const [showAllRoom, setShowAllRoom] = useState(false)

  const [typed, setTyped] = useState('')
  const [typedBad, setTypedBad] = useState(false)
  // The server asked for the typed code after the lookup, for example because
  // the browser changed networks; its text shows under the field
  const [forceAsk, setForceAsk] = useState(false)
  const [typedError, setTypedError] = useState<string | null>(null)
  const [busy, setBusy] = useState<'approve' | 'deny' | null>(null)
  // The approving button that was pressed last, for its spinner
  const [pressed, setPressed] = useState<'main' | 'keep-off'>('main')
  const [actionError, setActionError] = useState<string | null>(null)
  // A failure the same action may get past, such as a lost connection
  const [failedAction, setFailedAction] = useState<'approve' | 'deny' | null>(null)
  const { remaining, expired } = useCountdown(clock)

  useEffect(() => {
    // An approve, cancel or check that runs decides first
    if (expired && busy === null) onExpired()
  }, [expired, busy, onExpired])

  const idBase = useId()
  const typedId = `${idBase}-typed`
  const typedErrorId = `${idBase}-typed-error`
  const typedServerErrorId = `${idBase}-typed-server-error`
  const typedHelpId = `${idBase}-typed-help`
  const nameId = `${idBase}-name`
  const optionsId = `${idBase}-options`
  const effectId = `${idBase}-effect`

  const askCode = (data.mustTypeCode === true && !source.typed) || forceAsk
  // Buttons that approve stay off until the typed code is complete
  const codeMissing = askCode && typed.length < CODE_LENGTH

  // Brand and model, not the name the phone sent. On a network that may be
  // another one the page does not put words of the phone in its own title.
  const phoneModel = modelName(data.phone ?? {})
  const phoneName = data.phone?.name?.trim() ?? ''
  const showSentName =
    !!phoneName && (!strong || askCode || phoneName.toLowerCase() !== phoneModel.toLowerCase())

  // ---- Room on the plan

  const limit = data.deviceLimit?.limit
  const room = roomList(data)
  const need = roomNeeded(data)
  const canPickRoom = room.length >= need
  const firstPick = need === 1 ? firstToTurnOff(room) : null
  const turnOff = (roomPicks ?? (firstPick ? [firstPick] : [])).filter((id) =>
    room.some((device) => device.deviceId === id)
  )
  const leaving = room.filter((device) => turnOff.includes(device.deviceId))
  const roomReady = turnOff.length === need
  const offer = upgradeOffer(data.deviceLimit)
  const upgradeFirst = !!offer && limit === 1

  // ---- The default device

  // Offered only when the server sends it; an older server sends nothing
  const defaultChoice =
    data.defaultChoice && typeof data.defaultChoice === 'object' ? data.defaultChoice : null
  const currentDefaultName =
    typeof defaultChoice?.currentDefaultName === 'string' &&
    defaultChoice.currentDefaultName.trim()
      ? defaultChoice.currentDefaultName
      : null
  // Without a default, sends that name no device would change phones
  const losesDefault = leaving.find((device) => device.isDefault)
  // With no other device left on, every send goes to this phone anyway
  const onlyDevice = leaving.length === room.length
  const takesDefault = onlyDevice || takeOver

  // ---- Messages of the last action

  // The approval that was sent last; "Try again" sends it unchanged
  const [sent, setSent] = useState<ApproveBody | null>(null)
  // The error on screen is the device limit's: 'new' until one read after it
  // 'keep': another refusal, which stays until the user changes something.
  const limitError = useRef<'new' | 'read' | 'keep' | null>(null)

  // A change on the page ends the last error, so "Try again" never sends
  // something other than what is on screen
  const changed = () => {
    setSent(null)
    limitError.current = null
    setActionError(null)
    setFailedAction(null)
  }

  // When the buttons last changed by something else than a choice on the screen
  const movedAt = useRef(-PRESS_GAP_MS)
  // An approve or cancel waits for its answer
  const acting = useRef(false)

  const goTo = (next: Screen) => {
    changed()
    movedAt.current = monotonicNow()
    setOptionsOpen(false)
    setSteps((all) => [...all, next])
  }
  const goBack = () => {
    changed()
    movedAt.current = monotonicNow()
    setSteps((all) => (all.length > 1 ? all.slice(0, -1) : all))
  }

  // Errors an action may get past by trying again; the rest stop the page
  const failed = async (error: unknown, action: 'approve' | 'deny') => {
    const status = responseOf(error)?.status
    if (status === 404) {
      await onGone()
    } else if (status === 403) {
      onStop(errorText(error))
    } else {
      setActionError(errorText(error))
      setFailedAction(action)
    }
  }

  // ---- Reading the choices again

  // Quietly: no spinner over the form, and an answer that is not a pending
  // request changes nothing (approve tells how it ended)
  const [rechecking, setRechecking] = useState(false)
  // What "Check again" found, when the screen does not show it
  const [checkNote, setCheckNote] = useState<string | null>(null)
  const lastRecheck = useRef(0)
  // One check at a time, and only the answer of the latest one is used
  const recheckRunning = useRef(false)
  const recheckCount = useRef(0)
  const autoRecheck = useRef(true)
  // Null once this form is gone, so a late answer changes no newer view
  const gone = useRef<(() => Promise<void>) | null>(null)
  useEffect(() => {
    gone.current = onGone
    return () => {
      gone.current = null
    }
  }, [onGone])

  // What "Try again" would mean, for comparing with a fresh answer
  const meaning = (from: DeviceLinkLookup) =>
    JSON.stringify([
      from.deviceLimit?.reached,
      roomNeeded(from),
      devicesOf(from).map((option) => [
        option.deviceId,
        option.match,
        turnOnFor(from.options, option.deviceId, turnOnPicks),
      ]),
      roomList(from).map((device) => [
        device.deviceId,
        device.isDefault === true,
        device.hasOwnWebhook === true,
      ]),
    ])
  // Answers whether the choices changed
  const apply = useRef<(fresh: DeviceLinkLookup) => boolean>(() => true)
  useEffect(() => {
    apply.current = (fresh) => {
      // The answer of a running approval decides first
      if (acting.current) return true
      const same = meaning(fresh) === meaning(data)
      if (!same) movedAt.current = monotonicNow()
      setData(fresh)
      // The limit's error goes once the page shows the limit itself, or a
      // later read finds room
      const keep = limitError.current === 'keep'
      if (keep) {
        // Stays until the user changes something
      } else if (limitError.current) {
        if (fresh.deviceLimit?.reached === true || limitError.current === 'read') {
          changed()
        } else {
          limitError.current = 'read'
        }
      } else if (!same) {
        changed()
      }
      if (room.length > 0) setRoomPicks(keptPicks(turnOff, fresh))
      const fitting = steps.filter((step) => screenStillFits(step, fresh, data))
      if (fitting.length < steps.length) {
        if (!keep) changed()
        setSteps(fitting.length > 0 ? fitting : [firstScreen(fresh, preferredDevice)])
      }
      if (
        answer !== null &&
        !(answer === 'new'
          ? newOptionOf(fresh)
          : likelyDevices(fresh).some((option) => option.deviceId === answer))
      ) {
        setAnswer(null)
      }
      return !same
    }
  })

  // atOnce: also when another read runs or just ended
  const recheck = useCallback(async (atOnce = false, asked = false) => {
    if (atOnce) {
      recheckRunning.current = false
      lastRecheck.current = 0
    }
    if (recheckRunning.current) return
    if (Date.now() - lastRecheck.current < RECHECK_GAP_MS) return
    lastRecheck.current = Date.now()
    recheckRunning.current = true
    const mine = ++recheckCount.current
    setRechecking(true)
    setCheckNote(null)
    try {
      const response = await inTime(
        httpBrowserClient.get(ApiEndpoints.auth.deviceLink(source.code, preferredDevice), {
          ...REQUEST_TIMEOUT,
          params: browserDevice,
        })
      )
      const fresh = response.data?.data as DeviceLinkLookup | undefined
      if (
        mine === recheckCount.current &&
        fresh &&
        typeof fresh === 'object' &&
        fresh.status === 'pending'
      ) {
        if (!apply.current(fresh) && asked) setCheckNote(TEXT.noChange)
      } else if (
        mine === recheckCount.current &&
        asked &&
        !acting.current &&
        (fresh?.status === 'approved' || fresh?.status === 'denied')
      ) {
        // It ended in another tab
        void gone.current?.()
      }
    } catch (error) {
      const status = responseOf(error)?.status
      // The code ended, for example because the phone has a new one
      if (status === 404) void gone.current?.()
      // Too many checks: only "Check again" asks after this
      if (status === 429 && mine === recheckCount.current) autoRecheck.current = false
      // Otherwise the choices on screen stay
      if (mine === recheckCount.current) setCheckNote(errorText(error))
    } finally {
      if (mine === recheckCount.current) {
        recheckRunning.current = false
        setRechecking(false)
      }
    }
  }, [source.code, preferredDevice, browserDevice])

  // Only while the device limit closes a choice: coming back from the
  // checkout or Devices in another tab reads the choices again
  const limitLocked = newOption?.allowed === false || devices.some(needsRoom)
  useEffect(() => {
    if (!limitLocked) return
    const onReturn = () => {
      if (autoRecheck.current && document.visibilityState === 'visible' && busy === null) {
        void recheck()
      }
    }
    window.addEventListener('focus', onReturn)
    document.addEventListener('visibilitychange', onReturn)
    return () => {
      window.removeEventListener('focus', onReturn)
      document.removeEventListener('visibilitychange', onReturn)
    }
  }, [limitLocked, busy, recheck])

  // ---- Approve and cancel

  const askForCode = () => {
    setTypedBad(true)
    document.getElementById(typedId)?.focus()
  }

  const approve = async (target: Target) => {
    if (busy || expired || isFramed()) return
    if (monotonicNow() - movedAt.current < PRESS_GAP_MS) return
    let typedCode: string | undefined = source.typed ? source.code : undefined
    if (askCode) {
      const code = normalizeCode(typed)
      if (!code) return askForCode()
      typedCode = code
    }
    const { action } = target
    const trimmed = name.trim()
    const body: ApproveBody =
      action === 'new'
        ? { action, ...(trimmed && { name: trimmed }) }
        : {
            action,
            deviceId: target.deviceId,
            ...(target.turnOn !== undefined && { turnOn: target.turnOn }),
          }
    if (target.turnOff?.length) body.turnOff = target.turnOff
    if (typedCode) body.typedCode = typedCode
    if (target.turnOff?.length && losesDefault ? takesDefault : action === 'new' && defaultChoice && makeDefault) {
      body.makeDefault = true
    }
    // The server compares the choice with the suggestion it made for this device
    if (preferredDevice) body.device = preferredDevice
    Object.assign(body, browserDevice)
    await send(body)
  }

  const send = async (body: ApproveBody) => {
    if (busy || expired || isFramed()) return
    setSent(body)
    limitError.current = null
    acting.current = true
    setBusy('approve')
    setActionError(null)
    setFailedAction(null)
    setTypedError(null)
    try {
      await inTime(
        httpBrowserClient.post(
          ApiEndpoints.auth.approveDeviceLink(source.code),
          body,
          REQUEST_TIMEOUT
        )
      )
      onDone()
    } catch (error) {
      if (sessionEnded(error)) return
      const status = responseOf(error)?.status
      const reason = (responseOf(error)?.data as { code?: unknown } | undefined)?.code
      if (status === 400 && reason === 'TYPED_CODE') {
        // The code must be typed, or the typed one does not match, so a
        // code from the address leaves it
        clearAddressCode()
        setForceAsk(true)
        // Nothing typed yet: the field and its help line explain, no error
        if (body.typedCode !== undefined) setTypedError(errorText(error))
        setTimeout(() => document.getElementById(typedId)?.focus(), 0)
      } else if (status === 400 || status === 409) {
        // A choice that is no longer there, or the plan limit: the fresh
        // choices show what is possible now
        const full = reason === 'DEVICE_LIMIT'
        setActionError(body.turnOff && !full ? TEXT.listChanged : errorText(error))
        limitError.current = full ? 'new' : 'keep'
        acting.current = false
        void recheck(true)
      } else {
        await failed(error, 'approve')
      }
    } finally {
      acting.current = false
      setBusy(null)
    }
  }

  const cancel = async () => {
    if (busy || isFramed()) return
    limitError.current = null
    acting.current = true
    setBusy('deny')
    setActionError(null)
    setFailedAction(null)
    try {
      await inTime(
        httpBrowserClient.post(
          ApiEndpoints.auth.denyDeviceLink(source.code),
          undefined,
          REQUEST_TIMEOUT
        )
      )
      onCancelled()
    } catch (error) {
      if (sessionEnded(error)) return
      await failed(error, 'deny')
    } finally {
      acting.current = false
      setBusy(null)
    }
  }

  const resend = async () => {
    try {
      await httpBrowserClient.post(ApiEndpoints.auth.sendEmailVerificationEmail())
      toast({ title: 'Verification email sent', description: data.accountEmail })
    } catch (error) {
      if (sessionEnded(error)) return
      toast({
        variant: 'destructive',
        title: 'Could not send the email',
        description: 'Please try again in a moment.',
      })
    }
  }

  // ---- Parts of a screen

  // The rule follows the button handlers to the refs they use; none of them
  // runs while the page renders
  /* eslint-disable react-hooks/refs */

  // A device goes on at once when it is on, or off with room on the plan.
  // Without room the next screen asks what to turn off.
  const connectDevice = (option: DeviceLinkDeviceOption, replacing = false) =>
    needsRoom(option)
      ? goTo({ kind: 'device', deviceId: option.deviceId, replacing })
      : void approve({
          action: 'reconnect',
          deviceId: option.deviceId,
          turnOn: turnOnFor(data.options, option.deviceId, turnOnPicks),
        })

  const approveButton = (
    label: ReactNode,
    onClick: () => void,
    { off = false, variant, describedBy, id = 'main' }: {
      off?: boolean
      id?: 'main' | 'keep-off'
      variant?: 'outline'
      describedBy?: string
    } = {}
  ) => (
    <Button
      type='button'
      variant={variant}
      className={cn(mainButtonClass, codeMissing && !variant && incompleteCodeButtonClass)}
      disabled={off || expired || busy !== null || codeMissing}
      aria-describedby={describedBy}
      onClick={() => {
        setPressed(id)
        onClick()
      }}
    >
      {busy === 'approve' && pressed === id && <Spinner size='sm' color={variant ? 'muted' : 'white'} />}
      <span>{label}</span>
    </Button>
  )

  // A button that only opens the next screen works without the typed code
  const nextButton = (label: ReactNode, onClick: () => void, off = false) => (
    <Button
      type='button'
      className={mainButtonClass}
      disabled={off || busy !== null}
      onClick={onClick}
    >
      {label}
    </Button>
  )

  const quietButton = (label: ReactNode, onClick: () => void) => (
    <button type='button' className={quietButtonClass} disabled={busy !== null} onClick={onClick}>
      {label}
    </button>
  )

  const addNewLink = newOption && quietButton(TEXT.addNew, () => goTo({ kind: 'add' }))

  const turnOnBox = (option: DeviceLinkDeviceOption) => {
    const box = turnOnBoxOf(option)
    // Without room the next screen asks
    if (!box || !box.allowed) return null
    const boxId = `${idBase}-on-${option.deviceId}`
    return (
      <div className='flex w-full flex-col gap-1.5 text-left'>
        <div className='flex items-start gap-2.5'>
          <Checkbox
            id={boxId}
            checked={turnOnFor(data.options, option.deviceId, turnOnPicks) === true}
            onCheckedChange={(next) => {
              changed()
              setTurnOnPicks((picks) => ({ ...picks, [option.deviceId]: next === true }))
            }}
            disabled={busy !== null}
            aria-describedby={`${boxId}-help`}
            className='mt-0.5'
          />
          <Label htmlFor={boxId} className='font-normal leading-5'>
            {TEXT.turnOn}
          </Label>
        </div>
        <p id={`${boxId}-help`} className='pl-[26px] text-xs leading-5 text-muted-foreground'>
          {box.disconnectedAt !== null
            ? disconnectedText(box.disconnectedAt)
            : box.default
              ? TEXT.turnedOffBySelfTicked
              : TEXT.turnedOffBySelf}
        </p>
      </div>
    )
  }

  const radio = (props: {
    group: string
    value: string
    label: ReactNode
    line?: ReactNode
    off?: boolean
    checked: boolean
    onPick: () => void
    many?: boolean
    below?: ReactNode
    describedBy?: string
  }) => (
    <div key={props.value} className='px-3.5 py-3'>
      <label className='flex cursor-pointer items-start gap-3'>
        <input
          type={props.many ? 'checkbox' : 'radio'}
          name={`${idBase}-${props.group}`}
          value={props.value}
          checked={props.checked}
          // Off while a request runs, so the choice stays the one sent
          disabled={busy !== null}
          onChange={props.onPick}
          aria-describedby={props.describedBy}
          className='mt-0.5 h-4 w-4 shrink-0 accent-primary'
        />
        <span className='min-w-0 flex-1'>
          <span className='block break-words text-sm font-medium [overflow-wrap:anywhere]'>
            {props.label}
            {props.off && (
              <span className='ml-1.5 inline-block rounded-full bg-muted px-[7px] py-px align-[1px] text-[11px] font-medium text-muted-foreground'>
                {TEXT.offTag}
              </span>
            )}
          </span>
          {props.line && (
            <span className='mt-0.5 block text-xs text-muted-foreground'>{props.line}</span>
          )}
        </span>
      </label>
      {props.below && <div className='pl-7'>{props.below}</div>}
    </div>
  )

  // On a replace the server's reminder that it must be the same phone is wrong
  const warningOf = (option: DeviceLinkDeviceOption, replacing: boolean) => {
    const warning =
      replacing && option.warning?.code !== 'W2'
        ? { code: 'W2', text: TEXT.replaceWarning }
        : option.warning
    return warning?.text ? warning : null
  }

  const warningPart = (option: DeviceLinkDeviceOption, replacing = false) => {
    const warning = warningOf(option, replacing)
    return (
      warning && (
        <Warning
          id={`${idBase}-w-${option.deviceId}`}
          text={warning.text}
          code={warning.code}
        />
      )
    )
  }

  const deviceRadio = (
    group: string,
    option: DeviceLinkDeviceOption,
    checked: boolean,
    onPick: () => void,
    label: ReactNode,
    replacing = false
  ) => {
    const warningId = `${idBase}-w-${option.deviceId}`
    const shown = checked ? warningOf(option, replacing) : null
    const box = checked ? turnOnBox(option) : null
    return radio({
      group,
      value: option.deviceId,
      label,
      line: deviceLine(option),
      off: option.enabled === false,
      checked,
      onPick,
      describedBy: shown ? warningId : undefined,
      below: (shown || box) && (
        <>
          {shown && <Warning id={warningId} text={shown.text} code={shown.code} />}
          {box && <div className='mt-3'>{box}</div>}
        </>
      ),
    })
  }

  const defaultBox = (
    checked: boolean,
    onTick: (next: boolean) => void,
    note: ReactNode
  ) => (
    <div className='flex items-start gap-2.5 text-left'>
      <Checkbox
        id={`${idBase}-default`}
        checked={checked}
        onCheckedChange={(next) => {
          changed()
          onTick(next === true)
        }}
        disabled={busy !== null}
        aria-describedby={`${idBase}-default-help`}
        className='mt-0.5'
      />
      <div className='min-w-0'>
        <Label htmlFor={`${idBase}-default`} className='font-normal leading-5'>
          {TEXT.makeDefault}
        </Label>
        <p
          id={`${idBase}-default-help`}
          className='mt-0.5 break-words text-xs leading-5 text-muted-foreground [overflow-wrap:anywhere]'
        >
          {note}
        </p>
      </div>
    </div>
  )

  const optionLink = (label: string, hint: string, next: Screen) => (
    <button
      type='button'
      disabled={busy !== null}
      onClick={() => goTo(next)}
      className='flex w-full items-center gap-3 px-3.5 py-3 text-left hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring'
    >
      <span className='min-w-0 flex-1'>
        <span className='block text-sm font-medium'>{label}</span>
        <span className='mt-0.5 block text-xs leading-5 text-muted-foreground'>{hint}</span>
      </span>
      <ChevronRight aria-hidden className='h-4 w-4 shrink-0 text-muted-foreground' />
    </button>
  )

  // What few users need: closed, one press away
  const optionsPart = (
    <div className='w-full'>
      <div className='flex justify-center'>
        <button
          type='button'
          aria-expanded={optionsOpen}
          aria-controls={optionsId}
          onClick={() => setOptionsOpen((open) => !open)}
          className='inline-flex items-center gap-1 rounded-sm px-1 py-1 text-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
        >
          {TEXT.options}
          <ChevronDown
            aria-hidden
            className={cn('h-4 w-4 transition-transform', optionsOpen && 'rotate-180')}
          />
        </button>
      </div>
      <div id={optionsId} hidden={!optionsOpen}>
        <div className={cn(listClass, 'mt-2')}>
          <div className='flex flex-col gap-3 px-3.5 py-3'>
            <div className='flex flex-col gap-1.5'>
              <Label htmlFor={nameId} className='font-normal text-muted-foreground'>
                Name
              </Label>
              <Input
                id={nameId}
                value={name}
                onChange={(event) => {
                  changed()
                  setName(event.target.value)
                }}
                maxLength={60}
                autoComplete='off'
                disabled={busy !== null}
                className='h-11 text-base sm:h-9 sm:text-sm'
              />
            </div>
            {/* With the default device leaving, the box shows beside that choice */}
            {defaultChoice && !(newOption?.allowed === false && losesDefault) &&
              defaultBox(
                makeDefault,
                setMakeDefault,
                currentDefaultName !== null ? (
                  <>
                    Sends without a device ID go to the default device. Now:{' '}
                    <bdi>{currentDefaultName}</bdi>.
                  </>
                ) : (
                  'Sends without a device ID go to the device that was active last. Tick this to always use this device.'
                )
              )}
          </div>
          {sameModelDevices(data).length > 0 &&
            optionLink(TEXT.usedBefore, TEXT.usedBeforeHint, { kind: 'used-before' })}
          {devices.length > 0 &&
            optionLink(TEXT.replace, TEXT.replaceHint, { kind: 'replace' })}
        </div>
      </div>
    </div>
  )

  // The links open in a new tab, so the code on this page stays
  const upgradeLink = (asButton: boolean) =>
    offer &&
    (asButton ? (
      <Button asChild className={mainButtonClass}>
        <a href={offer.href} target='_blank' rel='noopener noreferrer'>
          {offer.label}
        </a>
      </Button>
    ) : (
      <a
        href={offer.href}
        target='_blank'
        rel='noopener noreferrer'
        className={cn(textLinkClass, 'text-sm')}
      >
        {offer.label}
      </a>
    ))

  const checkAgain = (
    <div className='flex flex-col items-center gap-1'>
      <button
        type='button'
        onClick={() => {
          if (!rechecking) void recheck(true, true)
        }}
        // Stays in place while it runs, so the focus is kept
        aria-disabled={rechecking || undefined}
        disabled={busy !== null}
        className={quietButtonClass}
      >
        {rechecking ? TEXT.checking : TEXT.checkAgain}
      </button>
      <p role='status' className='text-center text-xs text-muted-foreground empty:hidden'>
        {checkNote}
      </p>
    </div>
  )

  const pickRoom = (device: DeviceLinkActiveDevice) => {
    changed()
    setRoomPicks(
      need === 1
        ? [device.deviceId]
        : turnOff.includes(device.deviceId)
          ? turnOff.filter((id) => id !== device.deviceId)
          : [...turnOff, device.deviceId]
    )
  }

  const shownRoom =
    need > 1 || showAllRoom || room.length <= ROOM_SHOWN
      ? room
      : room.filter(
          (device, index) => index < ROOM_SHOWN || turnOff.includes(device.deviceId)
        )

  const roomPart = room.length > 1 && (
    <div className='w-full'>
      <fieldset>
        <legend className='sr-only'>{TEXT.activeList}</legend>
        <div className={listClass}>
          {shownRoom.map((device) =>
            radio({
              group: 'room',
              value: device.deviceId,
              label: <bdi>{deviceTitle(device)}</bdi>,
              line: deviceLine(device),
              many: need > 1,
              checked: turnOff.includes(device.deviceId),
              onPick: () => pickRoom(device),
            })
          )}
        </div>
      </fieldset>
      {shownRoom.length < room.length && (
        <div className='mt-2 text-center'>
          {quietButton(`Show all ${room.length} devices`, () => setShowAllRoom(true))}
        </div>
      )}
    </div>
  )

  // What pressing the button costs, before it is pressed
  const effectPart = (newDevice: boolean) => {
    if (leaving.length === 0) return null
    const one = leaving.length === 1
    const hooks = leaving.filter((device) => device.hasOwnWebhook)
    return (
      <div className='flex w-full flex-col gap-3'>
        <p
          id={effectId}
          className='break-words text-left text-xs leading-5 text-muted-foreground [overflow-wrap:anywhere]'
        >
          {one ? <bdi>{deviceTitle(leaving[0])}</bdi> : 'These devices'}{' '}
          {one ? 'stops' : 'stop'} sending and receiving SMS.{' '}
          {one ? 'Its' : 'Their'} waiting and scheduled messages fail. If your code uses{' '}
          {one ? 'its device ID' : 'their device IDs'}, change it
          {newDevice ? ' to the new one' : ''}.
          {hooks.length > 0 && (
            <>
              {' '}
              A webhook uses <bdi>{hooks.map(deviceTitle).join(', ')}</bdi>. Change it
              in your webhook settings.
            </>
          )}
        </p>
        {losesDefault &&
          !onlyDevice &&
          defaultBox(
            takesDefault,
            setTakeOver,
            <>
              <bdi>{deviceTitle(losesDefault)}</bdi> is your default device now.
            </>
          )}
      </div>
    )
  }

  // ---- The screens

  type Shown = {
    key: string
    title: ReactNode
    text?: ReactNode
    body?: ReactNode
    // Above the buttons
    above?: ReactNode
    buttons: ReactNode
    icon?: boolean
    // Enter in a field does this; missing means it does nothing
    onEnter?: () => void
  }

  const fullScreen = (
    key: string,
    title: ReactNode,
    text: ReactNode,
    verb: ReactNode,
    target: (turnOff: string[]) => Target,
    { newDevice = false, above, extra }: { newDevice?: boolean; above?: ReactNode; extra?: ReactNode } = {}
  ): Shown => {
    const label =
      need > 1 ? (
        <>
          Turn off {need} devices and {verb}
        </>
      ) : leaving.length === 1 ? (
        <>
          Turn off <bdi>{deviceTitle(leaving[0])}</bdi> and {verb}
        </>
      ) : (
        <>Turn off a device and {verb}</>
      )
    return {
      // Another number is another question: the title is read again
      key: `${key}-${need}`,
      title,
      text,
      icon: room.length <= 1,
      body: (
        <>
          {above}
          {roomPart}
          {canPickRoom && effectPart(newDevice)}
        </>
      ),
      above: newDevice ? optionsPart : undefined,
      buttons: (
        <>
          {upgradeFirst && upgradeLink(true)}
          {canPickRoom ? (
            approveButton(label, () => void approve(target(turnOff)), {
              off: !roomReady,
              variant: upgradeFirst ? 'outline' : undefined,
              describedBy: leaving.length > 0 ? effectId : undefined,
            })
          ) : (
            // An older server sends no list
            <Button asChild variant='outline' className={mainButtonClass}>
              <a href={Routes.dashboard} target='_blank' rel='noopener noreferrer'>
                {TEXT.openDevices}
              </a>
            </Button>
          )}
          {extra}
          {!upgradeFirst && upgradeLink(false)}
          {checkAgain}
        </>
      ),
    }
  }

  const overLimit = need > 1
  const roomText = overLimit
    ? `Choose ${need} to turn off${offer ? ', or upgrade' : ''}.`
    : `Choose one to turn off${offer ? ', or upgrade' : ''}.`

  const addScreen = (): Shown => {
    if (newOption?.allowed !== false) {
      const connect = () => void approve({ action: 'new' })
      return {
        key: 'add',
        title: strong && phoneModel ? (
          <>
            Connect <bdi>{phoneModel}</bdi>?
          </>
        ) : (
          TEXT.unknownPhoneTitle
        ),
        icon: true,
        above: optionsPart,
        buttons: approveButton(TEXT.connect, connect),
        onEnter: connect,
      }
    }
    const only = room.length === 1 ? room[0] : null
    const count = `${limit} active ${limit === 1 ? 'device' : 'devices'}`
    return fullScreen(
      'add-full',
      overLimit
        ? `Your plan covers ${count}. ${data.deviceLimit?.active} are on.`
        : limit === 1 || typeof limit !== 'number'
          ? 'Your plan covers 1 active device'
          : `All ${limit} active devices are in use`,
      !canPickRoom ? (
        newOption?.warning?.text
      ) : only ? (
        <>
          <bdi>{deviceTitle(only)}</bdi> is your active device.{' '}
          {offer ? 'Upgrade to keep both, or turn it off.' : 'Turn it off to connect this phone.'}
        </>
      ) : (
        roomText
      ),
      'connect',
      (ids) => ({ action: 'new', turnOff: ids }),
      { newDevice: true }
    )
  }

  const deviceScreen = (option: DeviceLinkDeviceOption, replacing: boolean): Shown => {
    const title = <bdi>{deviceTitle(option)}</bdi>
    const { deviceId } = option
    if (needsRoom(option)) {
      return fullScreen(
        `device-full-${deviceId}`,
        <>{title} is off, and your plan is full</>,
        !canPickRoom ? (
          TEXT.turnOffInDevices
        ) : room.length === 1 ? (
          <>
            <bdi>{deviceTitle(room[0])}</bdi> is your active device.
          </>
        ) : (
          roomText
        ),
        replacing ? <>replace {title}</> : 'reconnect',
        (ids) => ({ action: 'reconnect', deviceId, turnOn: true, turnOff: ids }),
        {
          above: warningPart(option, replacing),
          extra: (
            <>
              {approveButton(
                replacing ? TEXT.replaceKeepOff : TEXT.keepOff,
                () => void approve({ action: 'reconnect', deviceId, turnOn: false }),
                { variant: 'outline', id: 'keep-off' }
              )}
              {addNewLink}
            </>
          ),
        }
      )
    }
    // Room came while the user was replacing
    if (replacing) {
      return {
        key: `replace-${deviceId}`,
        title: <>Replace {title}?</>,
        text: TEXT.replaceEffect,
        body: (
          <>
            {warningPart(option, true)}
            {turnOnBox(option)}
          </>
        ),
        buttons: approveButton(<>Replace {title}</>, () => connectDevice(option, true)),
      }
    }
    return {
      key: `device-${deviceId}`,
      title: <>Welcome back, {title}</>,
      text: TEXT.sameDevice,
      icon: true,
      body: (
        <>
          {warningPart(option)}
          {turnOnBox(option)}
        </>
      ),
      buttons: (
        <>
          {approveButton(TEXT.reconnect, () => connectDevice(option))}
          {addNewLink}
        </>
      ),
      onEnter: () => connectDevice(option),
    }
  }

  const questionScreen = (): Shown => {
    const list = likelyDevices(data)
    const picked = list.find((option) => option.deviceId === answer)
    const pick = (value: string) => {
      changed()
      setAnswer(value)
    }
    const addNow = answer === 'new' && newOption?.allowed === true
    const go = () => {
      if (picked) connectDevice(picked)
      else if (addNow) void approve({ action: 'new' })
      else if (answer === 'new') goTo({ kind: 'add' })
    }
    const moves = picked ? needsRoom(picked) : answer === 'new' && !addNow
    return {
      key: 'question',
      title: TEXT.question,
      text: !blocked && data.message && (
        <HintPopover
          hint={data.message}
          contentLabel='About this request'
          triggerLabel='About this request'
          className='text-muted-foreground hover:text-foreground'
        >
          <Info aria-hidden className='h-4 w-4' />
        </HintPopover>
      ),
      body: (
        <fieldset className='w-full'>
          <legend className='sr-only'>{TEXT.question}</legend>
          <div className={listClass}>
            {list.map((option) =>
              deviceRadio(
                'question',
                option,
                answer === option.deviceId,
                () => pick(option.deviceId),
                <>
                  Yes, it is <bdi>{deviceTitle(option)}</bdi>
                </>
              )
            )}
            {newOption &&
              radio({
                group: 'question',
                value: 'new',
                label: TEXT.addNew,
                checked: answer === 'new',
                onPick: () => pick('new'),
              })}
          </div>
        </fieldset>
      ),
      above: addNow ? optionsPart : undefined,
      buttons: moves
        ? nextButton(TEXT.carryOn, go)
        : approveButton(picked || !newOption ? TEXT.reconnect : TEXT.connect, go, { off: answer === null }),
      onEnter: answer === null ? undefined : go,
    }
  }

  const namedScreen = (option: DeviceLinkDeviceOption): Shown => ({
    key: `named-${option.deviceId}`,
    title: (
      <>
        Reconnect <bdi>{deviceTitle(option)}</bdi>?
      </>
    ),
    text: TEXT.differentPhone,
    icon: true,
    body: (
      <>
        {warningPart(option)}
        {turnOnBox(option)}
      </>
    ),
    buttons: (
      <>
        {needsRoom(option)
          ? nextButton(TEXT.yesSame, () => connectDevice(option))
          : approveButton(TEXT.yesSame, () => connectDevice(option))}
        {newOption && (
          <Button
            type='button'
            variant='outline'
            className={mainButtonClass}
            disabled={busy !== null}
            onClick={() => goTo({ kind: 'add' })}
          >
            {TEXT.addNew}
          </Button>
        )}
      </>
    ),
  })

  const listScreen = (kind: 'used-before' | 'replace'): Shown => {
    const replacing = kind === 'replace'
    const list = replacing ? devices.filter((option) => option.allowed) : sameModelDevices(data)
    const picked = list.find((option) => option.deviceId === listPick[kind])
    const verb = replacing ? 'Replace' : TEXT.reconnect
    const label = picked ? (
      <>
        {verb} <bdi>{deviceTitle(picked)}</bdi>
      </>
    ) : (
      verb
    )
    return {
      key: kind,
      title: replacing ? TEXT.replaceTitle : TEXT.usedBeforeTitle,
      text: replacing ? TEXT.replaceEffect : TEXT.sameDevice,
      body: (
        <fieldset className='w-full'>
          <legend className='sr-only'>
            {replacing ? TEXT.replaceTitle : TEXT.usedBeforeTitle}
          </legend>
          <div className={listClass}>
            {list.map((option) =>
              deviceRadio(
                kind,
                option,
                picked === option,
                () => {
                  changed()
                  setListPick((picks) => ({ ...picks, [kind]: option.deviceId }))
                },
                <bdi>{deviceTitle(option)}</bdi>,
                replacing
              )
            )}
          </div>
        </fieldset>
      ),
      buttons:
        picked && needsRoom(picked)
          ? nextButton(TEXT.carryOn, () => connectDevice(picked, replacing))
          : approveButton(label, () => picked && connectDevice(picked), { off: !picked }),
    }
  }

  const shown: Shown = (() => {
    switch (screen.kind) {
      case 'blocked':
        return { key: 'blocked', title: TEXT.unknownPhoneTitle, buttons: null }
      case 'question':
        return questionScreen()
      case 'used-before':
      case 'replace':
        return listScreen(screen.kind)
      case 'named':
        return screenDevice ? namedScreen(screenDevice) : addScreen()
      case 'device':
        return screenDevice
          ? deviceScreen(screenDevice, screen.replacing === true)
          : addScreen()
      default:
        return addScreen()
    }
  })()
  /* eslint-enable react-hooks/refs */

  // A new question moves the focus to its title, so a screen reader reads it.
  // The page does this for the first one.
  const lastKey = useRef(shown.key)
  useEffect(() => {
    if (lastKey.current === shown.key) return
    lastKey.current = shown.key
    headingRef.current?.focus()
  }, [shown.key, headingRef])

  const places = [data.requestedFrom, data.browserFrom]
  const countries =
    places.every((place) => place && place !== UNKNOWN_PLACE) && places[0] !== places[1]
  const short = remaining !== null && !expired && remaining <= COUNTDOWN_FROM_MS

  return (
    <Card className='w-full max-w-[440px] rounded-2xl shadow-[0_16px_40px_-20px_rgb(28_27_26/0.18)]'>
      <CardContent className='rounded-xl px-5 pb-6 pt-4 sm:px-7 sm:pb-7'>
        <form
          onSubmit={(event) => event.preventDefault()}
          // Enter in a field approves only where nothing is turned off; with
          // the code not complete it explains and goes to the code instead
          onKeyDown={(event) => {
            const field = event.target as HTMLElement
            if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
            if (field.tagName !== 'INPUT' || busy !== null) return
            event.preventDefault()
            if (codeMissing) askForCode()
            else {
              setPressed('main')
              shown.onEnter?.()
            }
          }}
          noValidate
          className='flex flex-col gap-5'
        >
          <div className='-mx-1 flex min-h-8 items-center justify-between text-sm'>
            {steps.length > 1 ? (
              <button
                type='button'
                className={cn(quietButtonClass, 'inline-flex items-center gap-1 px-1')}
                disabled={busy !== null}
                onClick={goBack}
              >
                <ArrowLeft aria-hidden className='h-4 w-4' />
                {TEXT.back}
              </button>
            ) : (
              <span />
            )}
            <button
              type='button'
              className={cn(quietButtonClass, 'px-1')}
              disabled={busy !== null}
              onClick={() => void cancel()}
            >
              Cancel
            </button>
          </div>

          <div className='flex flex-col items-center gap-2 text-center'>
            {(shown.icon || blocked) && (
              <span
                aria-hidden
                className='mb-2 grid h-14 w-14 place-items-center rounded-2xl border bg-background'
              >
                <Smartphone className='h-6 w-6' strokeWidth={1.5} />
              </span>
            )}
            <h1
              ref={headingRef}
              tabIndex={-1}
              className='max-w-full break-words text-balance text-[24px] font-semibold leading-8 tracking-tight [overflow-wrap:anywhere] focus:outline-none sm:text-2xl'
            >
              {shown.title}
            </h1>
            {shown.text && (
              <div className='max-w-full break-words text-pretty text-[15px] leading-[22px] text-muted-foreground [overflow-wrap:anywhere] sm:text-sm'>
                {shown.text}
              </div>
            )}
            {showSentName && (
              <p className='max-w-full break-words text-sm [overflow-wrap:anywhere]'>
                <bdi>{phoneName}</bdi>{' '}
                <span className='text-muted-foreground'>{TEXT.sentName}</span>
              </p>
            )}
            {!askCode && !blocked && (
              <p className='text-[15px] leading-[22px] text-muted-foreground sm:text-sm'>
                {strong && phoneModel && shown.key !== 'add' ? (
                  <>
                    Your <bdi>{phoneModel}</bdi>
                  </>
                ) : (
                  'Your phone'
                )}{' '}
                should show{' '}
                <span className='whitespace-nowrap font-mono font-medium text-foreground'>
                  <Ltr>{displayCode(source.code)}</Ltr>
                </span>
              </p>
            )}
            {countries && (
              <p className='text-sm text-muted-foreground'>
                The phone: {data.requestedFrom}. This browser: {data.browserFrom}.
              </p>
            )}
            {short && (
              <p className='text-sm text-muted-foreground'>
                <span role='timer'>{remainingLabel(remaining)}</span> left
              </p>
            )}
            <span role='status' className='sr-only'>
              {short ? TEXT.oneMinute : ''}
            </span>
          </div>

          {data.emailVerified === false && (
            <p className='text-center text-sm text-muted-foreground'>
              {TEXT.unverified}{' '}
              <button type='button' onClick={() => void resend()} className={textLinkClass}>
                Resend verification email
              </button>
            </p>
          )}

          {blocked && data.message && (
            <Alert variant='warning'>
              <AlertTriangle className='h-4 w-4 text-warning' />
              <AlertDescription>{data.message}</AlertDescription>
            </Alert>
          )}

          {askCode && !blocked && (
            <div className='flex flex-col gap-1.5'>
              <div className='flex items-center gap-1.5'>
                <Label htmlFor={typedId}>{TEXT.codeLabel}</Label>
                <HintPopover
                  hint={TEXT.typeCode}
                  contentLabel='Why type the code'
                  triggerLabel='Why type the code'
                  className='text-muted-foreground hover:text-foreground'
                >
                  <Info aria-hidden className='h-3.5 w-3.5' />
                </HintPopover>
              </div>
              <CodeInput
                id={typedId}
                chars={typed}
                // Only a code typed from the app counts here, never a link
                acceptLinks={false}
                onChars={(next) => {
                  changed()
                  setTyped(next)
                  setTypedBad(false)
                  setTypedError(null)
                }}
                readOnly={busy !== null}
                invalid={typedBad || !!typedError}
                describedBy={[
                  typedHelpId,
                  typedBad ? typedErrorId : typedError ? typedServerErrorId : null,
                ]
                  .filter(Boolean)
                  .join(' ')}
              />
              <p id={typedHelpId} className='text-xs text-muted-foreground'>
                {TEXT.codeWhere}
              </p>
              {typedBad && (
                <p id={typedErrorId} role='alert' className='text-sm text-destructive'>
                  {BAD_CODE_TEXT}
                </p>
              )}
              {typedError && !typedBad && (
                <p id={typedServerErrorId} role='alert' className='text-sm text-destructive'>
                  {typedError}
                </p>
              )}
            </div>
          )}

          {shown.body && (
            <div className='flex flex-col items-center gap-4 empty:hidden'>{shown.body}</div>
          )}

          {actionError && (
            <Alert variant='destructive'>
              <AlertDescription className='flex flex-wrap items-center justify-between gap-x-3 gap-y-2'>
                <span>{actionError}</span>
                {failedAction && (
                  <Button
                    type='button'
                    variant='outline'
                    size='sm'
                    className='shrink-0'
                    disabled={busy !== null}
                    onClick={() => {
                      if (failedAction === 'deny') void cancel()
                      else if (sent) void send(sent)
                    }}
                  >
                    Try again
                  </Button>
                )}
              </AlertDescription>
            </Alert>
          )}

          {!blocked && (
            <div key={shown.key} className='flex flex-col items-center gap-3'>
              {shown.above}
              {shown.buttons}
            </div>
          )}

          <div className='space-y-1 text-center text-xs leading-5 text-muted-foreground'>
            {!blocked &&
              (strong && !source.typed && !askCode ? (
                <p>{TEXT.shortSafety}</p>
              ) : (
                // The network or the way the code came here leaves a doubt
                <p className='text-sm text-foreground'>{TEXT.safety}</p>
              ))}
            {account}
          </div>
        </form>
      </CardContent>
    </Card>
  )
}
