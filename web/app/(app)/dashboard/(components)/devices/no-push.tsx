import type { Device } from '@/lib/api'
import { HintPopover } from '@/components/shared/hint-popover'
import { getDeviceVersionCode } from './update-app-helpers'

// First build whose always-on service checks for messages about every minute
export const FAST_POLL_MIN_VERSION_CODE = 27

// Without that service, or on an older build, only a slow timer checks
export function checksSlowly(device: Device): boolean {
  const code = getDeviceVersionCode(device)
  return (
    (code !== null && code < FAST_POLL_MIN_VERSION_CODE) ||
    device.appStateInfo?.stickyNotificationEnabled === false
  )
}

export const POLL_HINT =
  'This device checks for messages about every minute. Sending can take a little longer.'
export const SLOW_POLL_HINT =
  'This device checks for messages about every 30 minutes. To send faster, update the textbee app and keep its notification on.'
export const UNREACHABLE_HINT =
  'This device cannot get messages to send. Update the textbee app on it and open the app.'

export const pollHint = (device: Device) =>
  checksSlowly(device) ? SLOW_POLL_HINT : POLL_HINT

// A device that is off, or has not reported yet, has its own status text
export const showsNoPush = (device: Device) =>
  device.enabled !== false &&
  (device.deliveryMode === 'poll' ||
    (device.deliveryMode === 'none' && Boolean(device.lastHeartbeat)))

export function NoPushTag({ device }: { device: Device }) {
  if (!showsNoPush(device)) return null
  return (
    <HintPopover
      hint={device.deliveryMode === 'poll' ? pollHint(device) : UNREACHABLE_HINT}
      contentLabel='Message delivery'
      className='rounded-full border border-border bg-muted px-2 py-0 text-[11px] font-semibold leading-[18px] text-muted-foreground'
    >
      No push
    </HintPopover>
  )
}

// The line under the device choice on the send screens
export function PollSendHint({ device }: { device?: Device }) {
  if (!device?.enabled || device.deliveryMode !== 'poll') return null
  return <p className='text-xs text-muted-foreground'>{pollHint(device)}</p>
}
