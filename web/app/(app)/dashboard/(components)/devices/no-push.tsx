import { Info } from 'lucide-react'
import type { Device } from '@/lib/api'
import { HintPopover } from '@/components/shared/hint-popover'
import { cn } from '@/lib/utils'
import { devicePresence } from './device-presence'
import { getDeviceVersionCode } from './update-app-helpers'

// First build whose always-on service checks for messages about every minute
export const FAST_POLL_MIN_VERSION_CODE = 27

export const NO_PUSH_TEXT = {
  notificationOff: 'To send faster, keep the textbee notification on.',
  updateApp: 'To send faster, update the textbee app and keep its notification on.',
  // No published build checks faster yet
  slow: 'Sending can take longer.',
  offline: 'This device has no push. It gets waiting messages when it is online again.',
  unreachable:
    'This device cannot get messages to send. Open the textbee app on it. If that does not help, contact support.',
}

// The interval in force, or words for it when an older API does not send it
export function fastText(seconds?: number): string {
  const minutes = seconds ? seconds / 60 : 0
  const every = !seconds
    ? 'often, about every minute by default'
    : !Number.isInteger(minutes)
      ? `about every ${seconds} seconds`
      : minutes === 1
        ? 'about every minute'
        : `about every ${minutes} minutes`
  return `This device checks for messages ${every}. Sending can take a little longer.`
}

export function pollText(device: Device): string {
  const slow = (help: string) =>
    `This device checks for messages about every ${device.periodicJobMinutes ?? 30} minutes. ${help}`
  const code = getDeviceVersionCode(device)
  if (code !== null && code < FAST_POLL_MIN_VERSION_CODE) {
    return slow(
      (device.latestAppVersionCode ?? 0) >= FAST_POLL_MIN_VERSION_CODE
        ? NO_PUSH_TEXT.updateApp
        : NO_PUSH_TEXT.slow
    )
  }
  return device.appStateInfo?.stickyNotificationEnabled === false
    ? slow(NO_PUSH_TEXT.notificationOff)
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

function labelText(device: Device): string {
  if (device.deliveryMode === 'none') return NO_PUSH_TEXT.unreachable
  return devicePresence(device) === 'offline' ? NO_PUSH_TEXT.offline : pollText(device)
}

export function NoPushTag({ device }: { device: Device }) {
  if (!showsNoPush(device)) return null
  return (
    <HintPopover
      hint={labelText(device)}
      contentLabel='Message delivery'
      className='rounded-full border border-border bg-muted px-2 py-0 text-[11px] font-semibold leading-[18px] text-muted-foreground'
    >
      No push
      {/* Shows that the label opens an explanation */}
      <Info aria-hidden className='h-3 w-3' />
    </HintPopover>
  )
}

// What to say under the device choice on the send screens. An offline device
// gets nothing more: it sends late with or without push.
export function sendHint(
  device: Device | undefined
): { text: string; warning: boolean } | null {
  if (!device || hasOwnStatus(device) || devicePresence(device) === 'offline') return null
  if (device.deliveryMode === 'none') return { text: NO_PUSH_TEXT.unreachable, warning: true }
  return device.deliveryMode === 'poll' ? { text: pollText(device), warning: false } : null
}

// Give the device field aria-describedby={sendHintId(id, device)}
export const sendHintId = (id: string, device: Device | undefined) =>
  sendHint(device) ? id : undefined

export function DeviceSendHint({ id, device }: { id: string; device?: Device }) {
  const hint = sendHint(device)
  if (!hint) return null
  return (
    <p id={id} className={cn('text-xs', hint.warning ? 'text-warning' : 'text-muted-foreground')}>
      {hint.text}
    </p>
  )
}
