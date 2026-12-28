import { Info } from 'lucide-react'
import { useDeviceLinkSettings, type Device } from '@/lib/api'
import { signInOffered } from '@/lib/device-link'
import { HintPopover } from '@/components/shared/hint-popover'
import { cn } from '@/lib/utils'
import { devicePresence } from './device-presence'
import { canMove } from './move-app-helpers'
import { getDeviceVersionCode } from './update-app-helpers'

// First build whose always-on service checks for messages about every minute
export const FAST_POLL_MIN_VERSION_CODE = 27

export const NO_PUSH_TEXT = {
  notificationOff: 'To send faster, turn on the textbee notification in the app.',
  updateApp: 'To send faster, update the textbee app and keep its notification on.',
  moveApp:
    'To send faster, move this device to the new textbee app and keep its notification on.',
  offline: 'This device is offline. It sends waiting messages when it is online again.',
  unreachable:
    'This device cannot get messages to send. Open the textbee app on it. If that does not help, contact support.',
}

const takes = (time: string) => `Messages from this device can take ${time} to send.`

// Up to this interval, a message leaves within a few minutes
const FEW_MINUTES_MAX_SECONDS = 300

// An older API does not send the interval; its default is one minute
function fastText(seconds = 60): string {
  return takes(
    seconds <= FEW_MINUTES_MAX_SECONDS
      ? 'a few minutes'
      : `${Math.round(seconds / 60)} minutes or more`
  )
}

export function pollText(device: Device, signInOn: boolean): string {
  const slow = takes(`${device.periodicJobMinutes ?? 30} minutes or more`)
  const code = getDeviceVersionCode(device)
  if (code !== null && code < FAST_POLL_MIN_VERSION_CODE) {
    if (canMove(device, signInOn)) return `${slow} ${NO_PUSH_TEXT.moveApp}`
    // No advice while no published build checks faster, or for the old app, which has no update
    return device.appKind !== 'old' &&
      (device.latestAppVersionCode ?? 0) >= FAST_POLL_MIN_VERSION_CODE
      ? `${slow} ${NO_PUSH_TEXT.updateApp}`
      : slow
  }
  return device.appStateInfo?.stickyNotificationEnabled === false
    ? `${slow} ${NO_PUSH_TEXT.notificationOff}`
    : fastText(device.pollIntervalSeconds)
}

// A device that is off or has a revoked key has its own status and fix
const hasOwnStatus = (device: Device) =>
  device.enabled === false ||
  Boolean(device.disconnectedAt) ||
  device.apiKeyRevoked === true

// A device that has not reported yet has its own status text too
export const showsNoPush = (device: Device) =>
  !hasOwnStatus(device) &&
  (device.deliveryMode === 'poll' ||
    (device.deliveryMode === 'none' && Boolean(device.lastHeartbeat)))

function labelText(device: Device, signInOn: boolean): string {
  if (device.deliveryMode === 'none') return NO_PUSH_TEXT.unreachable
  return devicePresence(device) === 'offline' ? NO_PUSH_TEXT.offline : pollText(device, signInOn)
}

export function NoPushTag({ device, signInOn }: { device: Device; signInOn: boolean }) {
  if (!showsNoPush(device)) return null
  const cannotSend = device.deliveryMode === 'none'
  return (
    <HintPopover
      hint={labelText(device, signInOn)}
      contentLabel='Message delivery'
      className={cn(
        'rounded-full border px-2 py-0 text-[11px] font-semibold leading-[18px]',
        cannotSend
          ? 'border-warning/30 bg-warning/10 text-warning'
          : 'border-border bg-muted text-muted-foreground'
      )}
    >
      {cannotSend ? 'Cannot send' : 'Slower sending'}
      {/* Shows that the label opens an explanation */}
      <Info aria-hidden className='h-3 w-3' />
    </HintPopover>
  )
}

// What to say under the device choice on the send screens. An offline device
// that can get messages gets no hint: it sends late with or without push.
export function sendHint(
  device: Device | undefined,
  signInOn = true
): { text: string; warning: boolean } | null {
  if (!device || hasOwnStatus(device)) return null
  if (device.deliveryMode === 'none') return { text: NO_PUSH_TEXT.unreachable, warning: true }
  if (devicePresence(device) === 'offline') return null
  return device.deliveryMode === 'poll'
    ? { text: pollText(device, signInOn), warning: false }
    : null
}

// Give the device field aria-describedby={sendHintId(id, device)}
export const sendHintId = (id: string, device: Device | undefined) =>
  sendHint(device) ? id : undefined

export function DeviceSendHint({ id, device }: { id: string; device?: Device }) {
  const signInOn = signInOffered(useDeviceLinkSettings().data)
  const hint = sendHint(device, signInOn)
  if (!hint) return null
  return (
    <p id={id} className={cn('text-xs', hint.warning ? 'text-warning' : 'text-muted-foreground')}>
      {hint.text}
    </p>
  )
}
