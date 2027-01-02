'use client'

import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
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
import { useRef, useState, type ReactNode } from 'react'
import { formatDistanceStrict } from 'date-fns'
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
import { alertMinutes, alertTimeLabel } from './alert-time'
import { AlertTimeDialog } from './alert-time-dialog'
import { NoPushTag } from './no-push'
import { SimNumbersDialog } from './sim-numbers-dialog'
import { SimTags } from './sim-tags'
import { MoveDeviceDialog } from './move-device-dialog'
import { canMove, moveOffered } from './move-app-helpers'
import { DeviceApp } from './device-app'
import { isBatteryLow } from './device-battery'
import { BatteryRestrictedTag, isBatteryRestricted } from './battery-restricted'
import { DeviceGlyph, DeviceName } from './device-details'
import {
  devicePresence,
  needsNewerAppForPresence,
  PRESENCE,
  presenceHint,
  STATUS_UPDATE_MIN_VERSION_LABEL,
} from './device-presence'
import { HintPopover } from '@/components/shared/hint-popover'
import { shortDate, signInOffered } from '@/lib/device-link'
import {
  DeviceVersionCandidate,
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

// Colour and text come from the same field. The explanation opens on hover with
// a mouse and on tap or Enter otherwise.
function PresenceStatus({ device, signInOn }: { device: Device; signInOn: boolean }) {
  const presence = devicePresence(device)
  const label =
    presence === 'offline' && device.lastHeartbeat
      ? `Offline for ${formatDistanceStrict(new Date(device.lastHeartbeat), new Date())}`
      : PRESENCE[presence].label
  return (
    <HintPopover
      hint={presenceHint(device, Date.now(), signInOn)}
      contentLabel='Status details'
      className={PRESENCE[presence].className}
    >
      <StatusDot />
      {label}
    </HintPopover>
  )
}

const StatusDot = () => (
  <span aria-hidden className='h-1.5 w-1.5 shrink-0 rounded-full bg-current' />
)

function DeviceStatus({ device, signInOn }: { device: Device; signInOn: boolean }) {
  if (disconnectedInDashboard(device)) {
    const date = shortDate(device.disconnectedAt)
    return (
      <span className='inline-flex items-center gap-1 font-medium text-warning'>
        <StatusDot />
        {date ? `Disconnected on ${date}` : 'Disconnected'}
      </span>
    )
  }
  if (showsApiKeyRevoked(device)) {
    return (
      <span className='inline-flex items-center gap-1 font-medium text-destructive'>
        <StatusDot />
        {connectedBySignIn(device) ? 'Disconnected' : 'API key revoked'}
      </span>
    )
  }
  return <PresenceStatus device={device} signInOn={signInOn} />
}

// The next step for a device that is not working, or null. A revoked key has
// its own notice.
// signInOn: the row has a Reconnect button; without it the text says where to reconnect
function helpText(
  device: Device,
  { signInOn, limitReached }: { signInOn: boolean; limitReached: boolean }
): string | null {
  if (disconnectedInDashboard(device)) {
    return `This device cannot send or receive messages until you reconnect it.${signInOn ? '' : ' Reconnect it from the textbee app.'}`
  }
  if (device.apiKeyRevoked === true) return null
  const presence = devicePresence(device)
  if (presence === 'offline') {
    return `Open the textbee app on this device to bring it back.${isBatteryRestricted(device) ? ' To prevent this, set its battery usage to Unrestricted.' : ''}`
  }
  if (presence === 'disabled') {
    return limitReached
      ? 'You cannot turn on this device while your plan is at its device limit.'
      : 'Turn on the gateway in the textbee app on this device.'
  }
  // Builds older than 2.7.0 never send status updates.
  if (needsNewerAppForPresence(device)) {
    return `Online status needs app ${STATUS_UPDATE_MIN_VERSION_LABEL}+`
  }
  return null
}

// What needs attention, next to the status
function DeviceTags({ device, signInOn }: { device: Device; signInOn: boolean }) {
  return (
    <>
      {isBatteryLow(device) && <span className='font-medium text-warning'>Battery low</span>}
      {reportsSmsPermissionOff(device) && (
        <Badge
          variant='outline'
          className='shrink-0 border-destructive/30 bg-destructive/10 px-2 py-0 text-[11px] text-destructive'
        >
          SMS permission off
        </Badge>
      )}
      <NoPushTag device={device} signInOn={signInOn} />
      <BatteryRestrictedTag device={device} />
      {isDeviceOutdated(device as DeviceVersionCandidate) && (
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
    </>
  )
}

// What to do about a revoked key, just above Reconnect
function RevokedKeyNotice({
  device,
  onCreateKey,
}: {
  device: Device
  onCreateKey: () => void
}) {
  if (disconnectedInDashboard(device) || device.apiKeyRevoked !== true) return null
  if (connectedBySignIn(device)) {
    return (
      <div className='mt-2 rounded-md border border-destructive/30 bg-destructive/[0.07] px-2.5 py-1.5'>
        <p className='flex min-w-0 items-start gap-1.5 text-xs text-destructive'>
          <KeyRound aria-hidden className='mt-px h-3.5 w-3.5 shrink-0' />
          <span>Disconnected. Open the app on the phone and tap Reconnect.</span>
        </p>
      </div>
    )
  }
  return (
    <div className='mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 rounded-md border border-destructive/30 bg-destructive/[0.07] px-2.5 py-1.5'>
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
      text: 'The old app is still running. It gets no new messages to send. Wait until it has sent its last ones. If you receive SMS, turn on Receive SMS in the new app first. Then go to Settings > Apps on the phone and remove the old app. It is the one named textbee.dev.',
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

// formatDeviceName in two parts: the row shows the name, the details add the model
function nameParts(device: Device): { name: string; model: string | null } {
  const model = `${device.brand ?? ''} ${device.model ?? ''}`.trim()
  const custom = device.name?.trim()
  return custom && custom !== model
    ? { name: custom, model: model || null }
    : { name: model, model: null }
}

// "6a0811…9046"; the button copies the full ID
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
  // apkOnly is kept from the moment it opens: the device stops saying it once the new app connects
  const [move, setMove] = useState<{ id: string; apkOnly: boolean } | null>(null)
  const openMove = (device: Device) =>
    setMove({ id: device._id, apkOnly: device.moveNeedsApk === true })
  const [alertTimeDeviceId, setAlertTimeDeviceId] = useState<string | null>(null)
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
  const moveDevice = devices?.find((d) => d._id === move?.id)
  const alertTimeDevice = devices?.find((d) => d._id === alertTimeDeviceId)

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
                  <div key={i} className='flex gap-4 border-t py-4 first:border-t-0 max-md:px-3.5'>
                    <Skeleton className='h-14 w-8 shrink-0 rounded-lg' />
                    <div className='min-w-0 flex-1 space-y-2'>
                      <Skeleton className='h-4 w-[120px]' />
                      <Skeleton className='h-3.5 w-[90px]' />
                      <Skeleton className='h-5 w-[100px]' />
                    </div>
                    <Skeleton className='h-4 w-[90px] shrink-0' />
                  </div>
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
              const help = helpText(device, { signInOn, limitReached: isDeviceLimitReached })
              const alertAfter = alertMinutes(device)
              const needsReconnect =
                disconnectedInDashboard(device) || device.apiKeyRevoked === true
              return (
                <div
                  key={device._id}
                  // The target of "View device" on the API keys list
                  {...(connectedBySignIn(device) && { id: `device-${device._id}` })}
                  className='flex items-start gap-4 border-t py-4 first:border-t-0 max-md:gap-3 max-md:px-3.5'
                >
                  <DeviceGlyph
                    device={device}
                    {...parts}
                    cutOff={disconnectedInDashboard(device) || showsApiKeyRevoked(device)}
                  />
                  {/* The name shares its line with the ID and the menu; everything
                      below has the full width. */}
                  <div className='min-w-0 flex-1'>
                    <div className='flex min-w-0 items-start gap-2'>
                      <h3 className='flex min-w-0 text-[15px] font-medium leading-5'>
                        <DeviceName device={device} {...parts} />
                      </h3>
                      {device.isDefault && (
                        <HintPopover
                          hint='Messages go out from this device when you do not choose one.'
                          contentLabel='Default device'
                          className='text-xs leading-5 text-primary'
                        >
                          Default
                        </HintPopover>
                      )}
                      <div className='-my-1.5 -mr-2 ml-auto flex shrink-0 items-center'>
                        <Button
                          variant='ghost'
                          size='sm'
                          className="relative h-8 shrink-0 gap-1.5 px-2 font-mono text-xs font-normal text-muted-foreground after:absolute after:inset-x-0 after:-inset-y-1.5 after:content-[''] [&_svg]:size-3"
                          aria-label={`Copy device ID ${device._id}`}
                          title={`Copy ${device._id}`}
                          onClick={() => handleCopyId(device._id)}
                        >
                          {shortId(device._id)}
                          <Copy />
                        </Button>
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button
                              variant='ghost'
                              size='icon'
                              className="relative h-8 w-8 shrink-0 after:absolute after:-inset-y-1.5 after:-right-1.5 after:left-0 after:content-['']"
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
                              <DropdownMenuItem onClick={() => openMove(device)}>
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
                            {alertAfter !== null && (
                              <DropdownMenuItem
                                inset
                                onClick={() => setAlertTimeDeviceId(device._id)}
                              >
                                Alert time
                                <span className='ml-auto pl-4 text-xs text-muted-foreground'>
                                  {alertTimeLabel(alertAfter)}
                                </span>
                              </DropdownMenuItem>
                            )}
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
                      </div>
                    </div>
                    <div className='mt-0.5 flex flex-wrap items-center gap-x-3.5 gap-y-1 text-[13px] leading-5 text-muted-foreground'>
                      <DeviceStatus device={device} signInOn={signInOn} />
                      <DeviceTags device={device} signInOn={signInOn} />
                      <DeviceApp device={device} />
                    </div>
                    {help && <p className='mt-1.5 text-[13px] leading-5'>{help}</p>}
                    {/* A device that needs a fix shows that instead; its SIMs are in the details. */}
                    {!needsReconnect && !['offline', 'disabled'].includes(devicePresence(device)) && (
                      <SimTags device={device} />
                    )}
                    <MoveNotices
                      device={device}
                      devices={devices}
                      signInOn={signInOn}
                      onMove={() => openMove(device)}
                    />
                    <RevokedKeyNotice
                      device={device}
                      onCreateKey={() => generateApiKeyRef.current?.open()}
                    />
                    {signInOn && needsReconnect && (
                      <Button
                        variant='outline'
                        size='sm'
                        className='mt-2.5 max-md:h-11 max-md:w-full max-md:text-sm'
                        onClick={() => reconnect(device)}
                      >
                        <RefreshCw aria-hidden className='h-3.5 w-3.5' />
                        Reconnect
                      </Button>
                    )}
                    {isDeviceOutdated(device as DeviceVersionCandidate) && (
                      <div className='mt-2 hidden flex-wrap items-center justify-between gap-x-3 gap-y-1.5 rounded-md border border-warning/30 bg-warning/[0.08] px-2.5 py-1.5 md:flex'>
                        <p className='flex min-w-0 items-center gap-1.5 text-xs text-warning'>
                          <ArrowUpCircle aria-hidden className='h-3.5 w-3.5 shrink-0' />
                          <span>
                            Update available:{' '}
                            <span className='font-medium'>{latestAppVersionLabel}</span>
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
                </div>
              )
            })}
          </div>
      </CardContent>
      </Card>

      <MoveDeviceDialog
        device={moveDevice}
        apkOnly={move?.apkOnly === true}
        open={Boolean(move)}
        onOpenChange={(open) => {
          if (!open) setMove(null)
        }}
      />

      <SimNumbersDialog
        device={simNumbersDevice}
        open={Boolean(simNumbersDeviceId)}
        onOpenChange={(open) => {
          if (!open) setSimNumbersDeviceId(null)
        }}
      />

      <AlertTimeDialog
        device={alertTimeDevice}
        open={Boolean(alertTimeDeviceId)}
        onOpenChange={(open) => {
          if (!open) setAlertTimeDeviceId(null)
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
