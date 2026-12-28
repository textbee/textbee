'use client'

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import {
  Smartphone,
  Copy,
  Plus,
  ExternalLink,
  Loader2,
  MoreVertical,
  TriangleAlert,
  ArrowUpCircle,
  KeyRound,
  Link2Off,
  RefreshCw,
} from 'lucide-react'
import Link from 'next/link'
import { useToast } from '@/hooks/use-toast'
import { Routes } from '@/config/routes'
import { deriveBillingState } from '@/lib/billing'
import {
  useDeleteDevice,
  useDeviceLinkSettings,
  useDevices,
  useSetDefaultDevice,
  useSetOfflineAlerts,
  useSubscription,
  type Device,
} from '@/lib/api'
import EmptyState from '@/components/shared/empty-state'
import ErrorState from '@/components/shared/error-state'
import RelativeTime from '@/components/shared/relative-time'
import { useRef, useState, type ReactNode } from 'react'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Skeleton } from '@/components/ui/skeleton'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn, formatDeviceName } from '@/lib/utils'
import { SIGN_IN_KEY_SOURCE } from '@/lib/api/types'
import AddDeviceDialog, { type AddDeviceHandle } from './add-device-dialog'
import GenerateApiKey, {
  type GenerateApiKeyHandle,
} from '../api-keys/generate-api-key'
import { NoPushTag, showsNoPush } from './no-push'
import { SimNumbersDialog } from './sim-numbers-dialog'
import { MoveDeviceDialog } from './move-device-dialog'
import { canMove, moveOffered } from './move-app-helpers'
import { savedSimNumbers } from '@/lib/sim-slots'
import {
  devicePresence,
  needsNewerAppForPresence,
  PRESENCE,
  PRESENCE_CHIP,
  presenceHint,
  STATUS_UPDATE_MIN_VERSION_LABEL,
  type DevicePresence,
} from './device-presence'
import { HintPopover, SmartphoneCheck } from '@/components/shared/hint-popover'
import { shortDate, signInOffered } from '@/lib/device-link'
import {
  DeviceVersionCandidate,
  formatDeviceVersion,
  formatDeviceVersionShort,
  isDeviceOutdated,
  latestAppVersionLabel,
} from './update-app-helpers'

type DeviceRow = DeviceVersionCandidate & {
  createdAt: string
  enabled?: boolean
}

// Mutation errors arrive as unknown, so both handlers narrow them the same way.
const REPORT_WINDOW_MS = 7 * 24 * 60 * 60 * 1000

// Same test as the dashboard alert: enabled, and a report from the last 7 days.
const reportsSmsPermissionOff = (device: Device) =>
  device.enabled !== false &&
  device.appStateInfo?.hasSendSmsPermission === false &&
  !!device.appStateInfo.lastUpdated &&
  Date.now() - new Date(device.appStateInfo.lastUpdated).getTime() <
    REPORT_WINDOW_MS

// A disabled phone keeps "Disabled" as its status; the help line shows either way.
const showsApiKeyRevoked = (device: Device) =>
  device.apiKeyRevoked === true && device.enabled !== false

// Off since the dashboard's Disconnect device; only the app can reconnect it
const disconnectedInDashboard = (device: Device) =>
  typeof device.disconnectedAt === 'string' && device.disconnectedAt !== ''

// The phone connected by phone sign-in, so its key belongs to the phone only
const connectedBySignIn = (device: Device) =>
  device.apiKeySource === SIGN_IN_KEY_SOURCE

// Phones show the status as a tinted chip on the tags row
const STATUS_CHIP =
  'max-md:rounded-full max-md:px-2 max-md:text-xs max-md:leading-5 max-md:no-underline'

// Opens on hover with a mouse and on tap or Enter otherwise; a tooltip never opens on touch.
function PresenceStatus({ device, signInOn }: { device: Device; signInOn: boolean }) {
  const presence = devicePresence(device)
  return (
    <>
      {/* Colour and text come from the same field. */}
      <HintPopover
        hint={presenceHint(device, Date.now(), signInOn)}
        contentLabel='Status details'
        underline
        className={cn(
          PRESENCE[presence].className,
          STATUS_CHIP,
          PRESENCE_CHIP[presence]
        )}
      >
        {/* Phones show the status as a chip and as a dot on the device icon, so the chip has no dot. */}
        <span
          aria-hidden
          className='h-1.5 w-1.5 rounded-full bg-current max-md:hidden'
        />
        {PRESENCE[presence].label}
      </HintPopover>
      {/* Desktop shows "Last seen" separately; phones get the short form here. */}
      {presence === 'offline' && device.lastHeartbeat && (
        <span className='shrink-0 md:hidden'>
          <RelativeTime value={device.lastHeartbeat} compact />
        </span>
      )}
    </>
  )
}

// The account turned it off outside the app: the status says so, and
// its explanation says how to get it back
// signInOn: the row has a Reconnect button; without it the text says where to reconnect
function DisconnectedStatus({ device, signInOn }: { device: Device; signInOn: boolean }) {
  const date = shortDate(device.disconnectedAt)
  return (
    <HintPopover
      hint={`Turned off${date ? ` on ${date}` : ''}. This device cannot send or receive messages until you reconnect it.${signInOn ? '' : ' Reconnect it from the textbee app.'}`}
      contentLabel='Status details'
      className={cn('text-warning', STATUS_CHIP, 'max-md:bg-warning/10')}
    >
      <Link2Off aria-hidden className='h-3.5 w-3.5' />
      Disconnected
    </HintPopover>
  )
}

const PRESENCE_DOT: Record<DevicePresence, string> = {
  online: 'bg-success',
  offline: 'bg-warning',
  // A ring, so disabled reads differently from a coloured state.
  disabled: 'bg-card ring-2 ring-inset ring-muted-foreground',
  unknown: 'bg-success',
}

// Tags sit on their own line under the name, so a long name is never cut.
function DeviceTags({ device, signInOn }: { device: Device; signInOn: boolean }) {
  const smsOff = reportsSmsPermissionOff(device)
  const outdated = isDeviceOutdated(device as DeviceVersionCandidate)
  const noPush = showsNoPush(device)
  const app = moveOffered(signInOn) ? device.appKind : undefined
  if (!device.isDefault && !smsOff && !outdated && !noPush && !app) return null

  return (
    <div
      className={cn(
        'mt-1 flex flex-wrap items-center gap-1 max-md:mt-0',
        // The Update chip is phone only, so without other tags the line is empty on desktop.
        !device.isDefault && !smsOff && !noPush && !app && 'md:hidden'
      )}
    >
      {app && (
        <Badge
          variant='outline'
          className='shrink-0 px-2 py-0 text-[11px] text-muted-foreground'
        >
          {app === 'new' ? 'New app' : 'Old app'}
        </Badge>
      )}
      {device.isDefault && (
        <TooltipProvider delayDuration={200}>
          <Tooltip>
            <TooltipTrigger asChild>
              <Badge
                tabIndex={0}
                variant='outline'
                className='shrink-0 cursor-default border-primary/30 bg-primary/10 px-2 py-0 text-[11px] text-primary'
              >
                Default
              </Badge>
            </TooltipTrigger>
            <TooltipContent>
              <p className='max-w-[220px]'>
                Sends that do not specify a deviceId go out from this device.
              </p>
            </TooltipContent>
          </Tooltip>
        </TooltipProvider>
      )}
      {smsOff && (
        <Badge
          variant='outline'
          className='shrink-0 border-destructive/30 bg-destructive/10 px-2 py-0 text-[11px] text-destructive'
        >
          SMS permission off
        </Badge>
      )}
      <NoPushTag device={device} signInOn={signInOn} />
      {outdated && (
        <a
          href={Routes.downloadAndroidApp}
          target='_blank'
          rel='noreferrer'
          aria-label={`Update app (${latestAppVersionLabel} available)`}
          className="relative shrink-0 rounded-full border border-warning/30 bg-warning/10 px-2 py-0 text-[11px] font-semibold leading-[18px] text-warning after:absolute after:-inset-x-2 after:-inset-y-1 after:content-[''] md:hidden"
        >
          Update
        </a>
      )}
    </div>
  )
}

// Saved number labels, e.g. "SIM 1 +15555550123  SIM 2 +15555550177".
function SimNumbersLine({ device }: { device: Device }) {
  const numbers = savedSimNumbers(device.simNumbers)
  if (numbers.length === 0) return null
  return (
    <p className='mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground'>
      {numbers.map((n) => (
        <span key={n.slotIndex}>
          SIM {n.slotIndex + 1}{' '}
          <span className='font-mono text-foreground/80'>{n.phoneNumber}</span>
        </span>
      ))}
    </p>
  )
}

// What to do about a revoked key. Desktop shows it in the text column;
// phones show it across the card, just above Reconnect.
function RevokedKeyNotice({
  device,
  onCreateKey,
  className,
}: {
  device: Device
  onCreateKey: () => void
  className?: string
}) {
  if (disconnectedInDashboard(device) || device.apiKeyRevoked !== true) return null
  if (connectedBySignIn(device)) {
    return (
      <div
        className={cn(
          'mt-2 rounded-md border border-destructive/30 bg-destructive/[0.07] px-2.5 py-1.5',
          className
        )}
      >
        <p className='flex min-w-0 items-start gap-1.5 text-xs text-destructive'>
          <KeyRound aria-hidden className='mt-px h-3.5 w-3.5 shrink-0' />
          <span>Disconnected. Open the app on the phone and tap Reconnect.</span>
        </p>
      </div>
    )
  }
  return (
    <div
      className={cn(
        'mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 rounded-md border border-destructive/30 bg-destructive/[0.07] px-2.5 py-1.5',
        className
      )}
    >
      <p className='flex min-w-0 items-start gap-1.5 text-xs text-destructive'>
        <KeyRound aria-hidden className='mt-px h-3.5 w-3.5 shrink-0' />
        <span>
          Create a new API key. Then open the textbee app on this phone, enter or
          scan the new key and save it. If you no longer use this phone, delete
          it.
        </span>
      </p>
      <button
        type='button'
        onClick={onCreateKey}
        className="relative shrink-0 rounded-sm text-xs font-medium text-primary underline-offset-2 after:absolute after:-inset-x-2 after:-inset-y-1.5 after:content-[''] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        Create API key
      </button>
    </div>
  )
}

// The move to the new app: what still needs doing on the phone
function MoveNotices({
  device,
  devices,
  signInOn,
  onMove,
}: {
  device: Device
  devices: Device[]
  signInOn: boolean
  onMove: () => void
}) {
  if (!moveOffered(signInOn)) return null
  const twins = (device.samePhoneAs ?? [])
    .map((id) => devices.find((other) => other._id === id))
    .filter((other): other is Device => !!other)
  const lines: { key: string; tone: 'info' | 'warning'; text: string; action?: ReactNode }[] = []
  if (device.newAppNotRunning) {
    lines.push({
      key: 'new-app-quiet',
      tone: 'warning',
      text: 'The new textbee app is not running on this phone. Open it, or install it again and sign in.',
    })
  } else if (device.oldAppRunning) {
    lines.push({
      key: 'old-app-running',
      tone: 'info',
      text: 'The old app is still running. It no longer sends SMS. If you receive SMS, turn on Receive SMS in the new app and send yourself a test message first. Then go to Settings > Apps on the phone and remove textbee.dev.',
    })
  }
  // The new app was connected as a new device; the old device ID can still be kept
  if (twins.length > 0) {
    const names = twins.map((other) => formatDeviceName(other)).join(', ')
    lines.push({
      key: 'same-phone',
      tone: 'warning',
      text:
        device.appKind === 'old'
          ? `This looks like the same phone as ${names}, which runs the new app. To keep this device ID, open the new textbee app, go to Settings and tap Disconnect Device. Then sign in again and choose ${formatDeviceName(device)}, not a new device.`
          : `This looks like the same phone as ${names}, which runs the old app. To keep the device ID of ${names}, follow the steps on that device.`,
    })
  }
  // A device that is off or has a revoked key shows how to fix that first
  if (
    canMove(device, signInOn) &&
    twins.length === 0 &&
    device.enabled !== false &&
    device.apiKeyRevoked !== true
  ) {
    lines.push({
      key: 'move',
      tone: 'info',
      text: 'This device runs the old app.',
      action: (
        <button
          type='button'
          onClick={onMove}
          className="relative shrink-0 rounded-sm text-xs font-medium text-primary underline-offset-2 after:absolute after:-inset-x-2 after:-inset-y-1.5 after:content-[''] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          Move to the new app
        </button>
      ),
    })
  }
  if (lines.length === 0) return null
  return (
    <>
      {lines.map((line) => (
        <div
          key={line.key}
          className={cn(
            'mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 rounded-md border px-2.5 py-1.5',
            line.tone === 'warning'
              ? 'border-warning/30 bg-warning/[0.08]'
              : 'border-border bg-muted/40'
          )}
        >
          <p
            className={cn(
              'flex min-w-0 items-start gap-1.5 text-xs',
              line.tone === 'warning' ? 'text-warning' : 'text-muted-foreground'
            )}
          >
            <Smartphone aria-hidden className='mt-px h-3.5 w-3.5 shrink-0' />
            <span>{line.text}</span>
          </p>
          {line.action}
        </div>
      ))}
    </>
  )
}

// formatDeviceName in two parts, so phones can put the model on the next line
function nameParts(device: Device): { name: string; model: string | null } {
  const model = `${device.brand ?? ''} ${device.model ?? ''}`.trim()
  const custom = device.name?.trim()
  return custom && custom !== model
    ? { name: custom, model: model || null }
    : { name: model, model: null }
}

// "6a0811…9046" for phones; the copy button still copies the full ID
const shortId = (id: string) =>
  id.length > 12 ? `${id.slice(0, 6)}…${id.slice(-4)}` : id

const errorMessage = (err: unknown) =>
  err &&
  typeof err === 'object' &&
  'message' in err &&
  typeof (err as { message: unknown }).message === 'string'
    ? (err as { message: string }).message
    : 'Something went wrong'

export default function DeviceList() {
  const addDeviceRef = useRef<AddDeviceHandle>(null)
  const generateApiKeyRef = useRef<GenerateApiKeyHandle>(null)
  const [devicePendingDelete, setDevicePendingDelete] =
    useState<DeviceRow | null>(null)
  const [simNumbersDeviceId, setSimNumbersDeviceId] = useState<string | null>(null)
  const [moveDeviceId, setMoveDeviceId] = useState<string | null>(null)
  const { toast } = useToast()
  // Polled so online status and last seen stay current while the page is open.
  const { isPending, error, data: devices, refetch } = useDevices({
    refetchInterval: 60_000,
  })

  const { data: currentSubscription } = useSubscription()
  const { hasPaymentIssue } = deriveBillingState(currentSubscription)
  // Reconnect uses the code from the app, so it shows while sign-in is on
  const signInOn = signInOffered(useDeviceLinkSettings().data)
  const reconnect = (device: Device) =>
    addDeviceRef.current?.open({ id: device._id, name: formatDeviceName(device) })
  const simNumbersDevice = devices?.find((d) => d._id === simNumbersDeviceId)
  const moveDevice = devices?.find((d) => d._id === moveDeviceId)

  // -1 (or missing) means unlimited; only enabled devices count toward the limit
  const deviceLimit = currentSubscription?.usage?.deviceLimit ?? -1
  const activeDeviceCount =
    devices?.filter((device) => device.enabled).length ?? 0
  const isDeviceLimitReached =
    deviceLimit !== -1 && !isPending && activeDeviceCount >= deviceLimit
  const isApproachingDeviceLimit =
    deviceLimit >= 2 && !isPending && activeDeviceCount === deviceLimit - 1

  const { mutate: deleteDevice, isPending: isDeletingDevice } = useDeleteDevice()
  const { mutate: setDefaultDevice, isPending: isSettingDefaultDevice } =
    useSetDefaultDevice()

  const handleDeleteDevice = (id: string) =>
    deleteDevice(id, {
      onSuccess: () => {
        setDevicePendingDelete(null)
        toast({ title: 'Device removed' })
      },
      onError: (err: unknown) => {
        toast({
          variant: 'destructive',
          title: 'Error removing device',
          description: errorMessage(err),
        })
      },
    })

  const handleSetDefaultDevice = (id: string) =>
    setDefaultDevice(id, {
      onSuccess: () => {
        toast({ title: 'Default device updated' })
      },
      onError: (err: unknown) => {
        toast({
          variant: 'destructive',
          title: 'Error setting default device',
          description: errorMessage(err),
        })
      },
    })

  const { mutate: setOfflineAlerts, isPending: isSettingOfflineAlerts } =
    useSetOfflineAlerts()

  const handleOfflineAlerts = (id: string, enabled: boolean) =>
    setOfflineAlerts(
      { id, enabled },
      {
        onSuccess: () => {
          toast({
            title: enabled ? 'Offline alerts on' : 'Offline alerts off',
            description: enabled
              ? 'We tell you when this device goes offline.'
              : 'We no longer tell you when this device goes offline.',
          })
        },
        onError: (err: unknown) => {
          toast({
            variant: 'destructive',
            title: 'Could not change offline alerts',
            description: errorMessage(err),
          })
        },
      }
    )

  const handleCopyId = (id: string) => {
    navigator.clipboard.writeText(id)
    toast({
      title: 'Device ID copied to clipboard',
    })
  }

  return (
    <>
      <AddDeviceDialog ref={addDeviceRef} />
      <GenerateApiKey ref={generateApiKeyRef} showTrigger={false} purpose='device' />
      {/* Below md the shell is dropped: a compact header row sits above one
          bordered list surface. */}
      <Card className='min-w-0 max-w-full max-md:rounded-none max-md:border-0 max-md:bg-transparent max-md:p-0'>
        <CardHeader className='flex flex-row flex-wrap items-center justify-between gap-2 space-y-0 pb-2 max-md:min-h-11 max-md:flex-nowrap max-md:px-1 max-md:py-0'>
          <CardTitle className='whitespace-nowrap text-lg max-md:label-mono'>
            <span className='md:hidden'>Devices</span>
            <span className='hidden md:inline'>Registered Devices</span>
            {!isPending && !error && (
              <span className='ml-2 text-sm font-normal text-muted-foreground max-md:ml-1.5 max-md:text-xs'>
                {devices?.length ?? 0}
              </span>
            )}
          </CardTitle>
          <Button
            variant='outline'
            size='sm'
            className='max-md:-mr-2 max-md:h-11 max-md:border-0 max-md:bg-transparent max-md:px-2 max-md:text-sm max-md:font-semibold max-md:text-primary'
            onClick={() => addDeviceRef.current?.open()}
          >
            <Plus className='mr-1 h-4 w-4 max-md:mr-0' />
            <span className='md:hidden'>
              Add<span className='sr-only'> device</span>
            </span>
            <span className='hidden md:inline'>Add device</span>
          </Button>
        </CardHeader>
      <CardContent className='max-md:overflow-hidden max-md:rounded-xl max-md:p-0 max-md:shadow-none'>
          {(isDeviceLimitReached || isApproachingDeviceLimit) && (
            <div
              className={`mb-4 flex flex-col gap-2 rounded-lg border px-3 py-2 max-md:mx-3 max-md:mb-1 max-md:mt-3 sm:flex-row sm:items-center sm:justify-between ${
                isDeviceLimitReached
                  ? 'border-destructive/30 bg-destructive/10'
                  : 'border-warning/30 bg-warning/10'
              }`}
            >
              <div className='flex items-start gap-2'>
                <TriangleAlert
                  className={`mt-0.5 h-4 w-4 shrink-0 ${
                    isDeviceLimitReached
                      ? 'text-destructive'
                      : 'text-warning'
                  }`}
                />
                <p className='text-xs text-muted-foreground'>
                  {isDeviceLimitReached ? (
                    <>
                      You've reached your plan's limit of{' '}
                      <span className='font-medium text-foreground'>
                        {deviceLimit} active device{deviceLimit === 1 ? '' : 's'}
                      </span>
                      . New devices can't be registered or re-enabled.
                    </>
                  ) : (
                    <>
                      You're using{' '}
                      <span className='font-medium text-foreground'>
                        {activeDeviceCount} of {deviceLimit}
                      </span>{' '}
                      active devices included in your plan.
                    </>
                  )}
                </p>
              </div>
              {/* The dashboard has no /pricing route: this used to 404. */}
              {!hasPaymentIssue && (
                <Button variant='outline' size='sm' asChild className='shrink-0'>
                  <Link
                    href={`${Routes.landingPage}/pricing`}
                    target='_blank'
                    rel='noopener noreferrer'
                  >
                    Upgrade plan
                  </Link>
                </Button>
              )}
            </div>
          )}
          <div className='-my-2 max-md:my-0'>
            {isPending && (
              <>
                {[1, 2, 3].map((i) => (
                  <Card key={i} className='rounded-none border-x-0 border-b-0 border-t bg-transparent p-0 shadow-none first:border-t-0'>
                    <CardContent className='flex items-center rounded-none border-0 bg-transparent px-0 py-3 shadow-none max-md:px-3.5'>
                      <Skeleton className='h-6 w-6 rounded-full mr-3 shrink-0' />
                      <div className='min-w-0 flex-1'>
                        <div className='flex items-center justify-between'>
                          <Skeleton className='h-4 w-[120px]' />
                          <Skeleton className='h-4 w-[60px]' />
                        </div>
                        <div className='flex items-center space-x-2 mt-1'>
                          <Skeleton className='h-4 w-[180px]' />
                        </div>
                        <div className='flex items-center mt-1 space-x-3'>
                          <Skeleton className='h-3 w-[200px]' />
                        </div>
                      </div>
                      <Skeleton className='h-6 w-6 shrink-0' />
                    </CardContent>
                  </Card>
                ))}
              </>
            )}

            {error && (
              <div className='max-md:px-4'>
                <ErrorState
                  error={error}
                  title="Couldn't load your devices"
                  icon={Smartphone}
                  onRetry={() => refetch()}
                />
              </div>
            )}

            {!isPending && !error && devices?.length === 0 && (
              <div className='max-md:px-4'>
                <EmptyState
                  icon={Smartphone}
                  title='No devices found'
                  hint='Install the app on your phone and add it as a device to get started.'
                />
              </div>
            )}

            {devices?.map((device) => {
              const parts = nameParts(device)
              return (
                <Card
                  key={device._id}
                  // The target of "View device" on the API keys list
                  {...(connectedBySignIn(device) && { id: `device-${device._id}` })}
                  className='rounded-none border-x-0 border-b-0 border-t bg-transparent p-0 shadow-none first:border-t-0'>
                  {/* Phones wrap, so Reconnect can take its own full-width line at the bottom. */}
                  <CardContent className='flex items-start gap-3 rounded-none border-0 bg-transparent px-0 py-3 shadow-none max-md:flex-wrap max-md:gap-2.5 max-md:py-2.5 max-md:pl-3.5 max-md:pr-1'>
                    {/* 28px on phones, with the status as a dot on its corner. */}
                    <span className='relative mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border bg-muted/60 text-muted-foreground max-md:h-7 max-md:w-7 max-md:rounded-md'>
                      <Smartphone className='h-4 w-4 max-md:h-3.5 max-md:w-3.5' />
                      <span
                        aria-hidden
                        className={cn(
                          'absolute -bottom-[3px] -right-[3px] h-2.5 w-2.5 rounded-full border-2 border-card md:hidden',
                          disconnectedInDashboard(device)
                            ? 'bg-warning'
                            : showsApiKeyRevoked(device)
                              ? 'bg-destructive'
                              : PRESENCE_DOT[devicePresence(device)]
                        )}
                      />
                    </span>
                    <div className='min-w-0 flex-1'>
                      {/* Desktop: the full name wraps. Phones: the name alone on one
                          line, then the model and app version. Tags sit on their own line. */}
                      <h3
                        className='break-words text-sm font-medium leading-snug [overflow-wrap:anywhere] max-md:truncate max-md:pt-1 max-md:text-[15px]'
                        title={formatDeviceName(device)}
                      >
                        {parts.name}
                        {parts.model && (
                          <>
                            {' '}
                            <span className='max-md:hidden'>({parts.model})</span>
                          </>
                        )}
                      </h3>
                      {/* Wraps rather than cuts, so "version unknown" stays readable */}
                      <p className='mt-0.5 break-words text-xs text-muted-foreground md:hidden'>
                        {parts.model && <>{parts.model} · </>}
                        App{' '}
                        {formatDeviceVersionShort(device as DeviceVersionCandidate) ??
                          'version unknown'}
                      </p>
                      {/* Phones put the tags and the status chip on one row. */}
                      <div className='max-md:mt-2 max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-1.5'>
                        <DeviceTags device={device} signInOn={signInOn} />
                        {/* No battery or signal indicators: the app does not
                            report either, so they only ever rendered "unknown"
                            and "-" next to a meaningful-looking icon. */}
                        <p className='mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground max-md:mt-0 max-md:flex-nowrap max-md:whitespace-nowrap'>
                          {disconnectedInDashboard(device) ? (
                            <DisconnectedStatus device={device} signInOn={signInOn} />
                          ) : showsApiKeyRevoked(device) ? (
                            <>
                              <span className='inline-flex shrink-0 items-center gap-1 font-medium text-destructive max-md:rounded-full max-md:bg-destructive/10 max-md:px-2 max-md:leading-5'>
                                <span
                                  aria-hidden
                                  className='h-1.5 w-1.5 rounded-full bg-current max-md:hidden'
                                />
                                {connectedBySignIn(device)
                                  ? 'Disconnected'
                                  : 'API key revoked'}
                              </span>
                              {/* Phones keep the short last seen time, as PresenceStatus does. */}
                              {devicePresence(device) === 'offline' &&
                                device.lastHeartbeat && (
                                  <span className='shrink-0 md:hidden'>
                                    <RelativeTime value={device.lastHeartbeat} compact />
                                  </span>
                                )}
                            </>
                          ) : (
                            <PresenceStatus device={device} signInOn={signInOn} />
                          )}
                          <span aria-hidden className='max-md:hidden'>·</span>
                          <span className='hidden md:inline'>
                            App{' '}
                            {formatDeviceVersion(device as DeviceVersionCandidate) ??
                              'version unknown'}
                          </span>
                          {connectedBySignIn(device) && !device.apiKeyRevoked && (
                            <HintPopover
                              hint='Connected with Sign in with textbee. This device has its own key.'
                              contentLabel='How this device is connected'
                              triggerLabel='How this device is connected'
                              className='text-muted-foreground'
                            >
                              <SmartphoneCheck aria-hidden className='h-3.5 w-3.5' />
                            </HintPopover>
                          )}
                          <span aria-hidden className='hidden md:inline'>
                            ·
                          </span>
                          {/* Online already says the phone is reachable; the time
                              only adds information once it has gone quiet. Disabled
                              keeps it in the status explanation instead. */}
                          {devicePresence(device) === 'offline' &&
                            device.lastHeartbeat && (
                              <>
                                <span className='hidden md:inline'>
                                  Last seen{' '}
                                  <RelativeTime value={device.lastHeartbeat} />
                                </span>
                                <span aria-hidden className='hidden md:inline'>
                                  ·
                                </span>
                              </>
                            )}
                          {/* Builds older than 2.7.0 never send status updates. */}
                          {needsNewerAppForPresence(device) && (
                            <>
                              <span className='hidden md:inline'>
                                Online status needs app{' '}
                                {STATUS_UPDATE_MIN_VERSION_LABEL}+
                              </span>
                              <span aria-hidden className='hidden md:inline'>
                                ·
                              </span>
                            </>
                          )}
                          <span className='hidden md:inline'>
                            Registered <RelativeTime value={device.createdAt} />
                          </span>
                        </p>
                      </div>
                      {/* The ID on its own line: in full on desktop, shortened in the middle on phones. */}
                      <div className='mt-1.5 flex min-w-0 items-center gap-1 max-md:mt-2 max-md:gap-1.5'>
                        <span className='text-xs text-muted-foreground md:hidden'>ID</span>
                        <code
                          className='min-w-0 truncate rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground max-md:hidden'
                          title={device._id}
                        >
                          {device._id}
                        </code>
                        <code
                          aria-hidden
                          className='shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground md:hidden'
                          title={device._id}
                        >
                          {shortId(device._id)}
                        </code>
                        <span className='sr-only md:hidden'>{device._id}</span>
                        <Button
                          variant='ghost'
                          size='icon'
                          className="relative h-6 w-6 shrink-0 after:absolute after:-inset-x-2.5 after:-inset-y-1 after:content-[''] max-md:h-7 max-md:w-7"
                          aria-label='Copy device ID'
                          title='Copy device ID'
                          onClick={() => handleCopyId(device._id)}
                        >
                          <Copy className='h-3 w-3' />
                        </Button>
                      </div>
                      <SimNumbersLine device={device} />
                      <MoveNotices
                        device={device}
                        devices={devices ?? []}
                        signInOn={signInOn}
                        onMove={() => setMoveDeviceId(device._id)}
                      />
                      <RevokedKeyNotice
                        device={device}
                        onCreateKey={() => generateApiKeyRef.current?.open()}
                        className='max-md:hidden'
                      />
                      {isDeviceOutdated(device as DeviceVersionCandidate) && (
                        <div className='mt-2 hidden flex-wrap items-center justify-between gap-x-3 gap-y-1.5 rounded-md border border-warning/30 bg-warning/[0.08] px-2.5 py-1.5 md:flex'>
                          <p className='flex min-w-0 items-center gap-1.5 text-xs text-warning'>
                            <ArrowUpCircle aria-hidden className='h-3.5 w-3.5 shrink-0' />
                            <span>
                              Update available:{' '}
                              <span className='font-medium'>
                                {latestAppVersionLabel}
                              </span>
                            </span>
                          </p>
                          <a
                            href={Routes.downloadAndroidApp}
                            target='_blank'
                            rel='noreferrer'
                            className='shrink-0 text-xs font-medium text-primary underline-offset-2 hover:underline'
                          >
                            Update app
                          </a>
                        </div>
                      )}
                    </div>
                    {/* Same edges as Reconnect, which comes next */}
                    <RevokedKeyNotice
                      device={device}
                      onCreateKey={() => generateApiKeyRef.current?.open()}
                      className='md:hidden max-md:order-last max-md:mr-2.5 max-md:mt-0 max-md:basis-full'
                    />
                    {signInOn &&
                      (disconnectedInDashboard(device) || device.apiKeyRevoked === true) && (
                        <Button
                          variant='outline'
                          size='sm'
                          className='h-8 shrink-0 px-2.5 text-xs max-md:order-last max-md:mb-1 max-md:mr-2.5 max-md:h-11 max-md:shrink max-md:basis-full max-md:border-warning/45 max-md:bg-warning/10 max-md:text-sm max-md:text-warning max-md:hover:bg-warning/15 max-md:hover:text-warning'
                          onClick={() => reconnect(device)}
                        >
                          <RefreshCw aria-hidden className='mr-1 h-3.5 w-3.5' />
                          Reconnect
                        </Button>
                      )}
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant='ghost'
                          size='icon'
                          className='h-8 w-8 shrink-0 max-md:h-11 max-md:w-11'
                          aria-label='Device actions'
                        >
                          <MoreVertical className='h-4 w-4' />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align='end'>
                        {!device.isDefault && device.enabled && (
                          <DropdownMenuItem
                            disabled={isSettingDefaultDevice}
                            onClick={() => handleSetDefaultDevice(device._id)}
                          >
                            Set as default
                          </DropdownMenuItem>
                        )}
                        {signInOn && (
                          <DropdownMenuItem onClick={() => reconnect(device)}>
                            Reconnect
                          </DropdownMenuItem>
                        )}
                        {canMove(device, signInOn) && (
                          <DropdownMenuItem onClick={() => setMoveDeviceId(device._id)}>
                            Move to the new app
                          </DropdownMenuItem>
                        )}
                        <DropdownMenuItem
                          onClick={() => setSimNumbersDeviceId(device._id)}
                        >
                          SIM numbers
                        </DropdownMenuItem>
                        {/* Absent means on */}
                        <DropdownMenuCheckboxItem
                          checked={device.offlineAlertsEnabled !== false}
                          disabled={isSettingOfflineAlerts}
                          onCheckedChange={(checked) =>
                            handleOfflineAlerts(device._id, checked === true)
                          }
                        >
                          Offline alerts
                        </DropdownMenuCheckboxItem>
                        <DropdownMenuItem
                          className='text-destructive focus:text-destructive'
                          onClick={() =>
                            setDevicePendingDelete(device as DeviceRow)
                          }
                        >
                          Delete
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </CardContent>
                </Card>
              )
            })}
          </div>
      </CardContent>
      </Card>

      <MoveDeviceDialog
        device={moveDevice}
        open={Boolean(moveDeviceId)}
        onOpenChange={(open) => {
          if (!open) setMoveDeviceId(null)
        }}
      />

      <SimNumbersDialog
        device={simNumbersDevice}
        open={Boolean(simNumbersDeviceId)}
        onOpenChange={(open) => {
          if (!open) setSimNumbersDeviceId(null)
        }}
      />

      <Dialog
        open={!!devicePendingDelete}
        onOpenChange={(open) => {
          if (!open) setDevicePendingDelete(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove this device?</DialogTitle>
            <DialogDescription>
              {devicePendingDelete
                ? `This removes ${formatDeviceName(devicePendingDelete)} from your account. You will not be able to send or receive SMS through it until you register the app again.`
                : 'This removes the device from your account. You will not be able to send or receive SMS through it until you register the app again.'}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant='outline'
              onClick={() => setDevicePendingDelete(null)}
              disabled={isDeletingDevice}
            >
              Cancel
            </Button>
            <Button
              variant='destructive'
              onClick={() =>
                devicePendingDelete &&
                handleDeleteDevice(devicePendingDelete._id)
              }
              disabled={isDeletingDevice}
            >
              {isDeletingDevice ? (
                <Loader2 className='mr-2 h-4 w-4 animate-spin' />
              ) : null}
              Remove
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
