import type { ReactNode } from 'react'
import { format } from 'date-fns'
import { Zap } from 'lucide-react'
import type { Device } from '@/lib/api'
import { SIGN_IN_KEY_SOURCE } from '@/lib/api/types'
import { HintPopover } from '@/components/shared/hint-popover'
import { toRelativeLabel } from '@/components/shared/relative-time'
import { cn } from '@/lib/utils'
import { installSourceLabel } from './device-app'
import { batteryPercent, isBatteryLow } from './device-battery'
import { devicePresence } from './device-presence'
import { deviceSims } from './sim-tags'
import { formatDeviceVersion } from './update-app-helpers'

const NETWORKS: Record<string, string> = { wifi: 'Wi-Fi', cellular: 'Mobile data' }

// "3 hours ago", with a pattern "3 hours ago (Dec 28, 10:12 AM)"
function relative(value: string | null | undefined, exact?: string): string | null {
  const date = value ? new Date(value) : null
  if (!date || Number.isNaN(date.getTime())) return null
  const label = toRelativeLabel(date).replace('Just now', 'just now')
  return exact ? `${label} (${format(date, exact)})` : label
}

/** "84%, charging, 4 minutes ago": the level is as old as the last report. */
function batteryText(device: Device): string | null {
  const percent = batteryPercent(device)
  if (percent === null) return null
  return [
    `${percent}%`,
    device.batteryInfo?.isCharging && 'charging',
    relative(device.batteryInfo?.lastUpdated),
  ]
    .filter(Boolean)
    .join(', ')
}

function receivedText(device: Device): string | null {
  const count = device.receivedSMSCount ?? 0
  // Builds that send no status updates never report the setting
  if (device.receiveSMSEnabled !== false || !device.lastHeartbeat) {
    return device.receivedSMSCount === undefined ? null : count.toLocaleString()
  }
  return count > 0 ? `${count.toLocaleString()}, now off in the app` : 'Off in the app'
}

/** Everything the row leaves out, in words. */
function DetailsList({ device, name, model }: { device: Device; name: string; model: string | null }) {
  const code = (text: string) => <span className='break-all font-mono'>{text}</span>
  const rows: [string, ReactNode][] = [
    [
      'Last seen',
      relative(
        device.lastHeartbeat,
        devicePresence(device) === 'online' ? undefined : 'MMM d, h:mm a'
      ),
    ],
    ['Battery', batteryText(device)],
    ['Network', NETWORKS[device.networkInfo?.networkType ?? ''] ?? null],
    ...deviceSims(device).map((sim): [string, ReactNode] => [
      `SIM ${sim.slotIndex + 1}`,
      [sim.carrier, sim.phoneNumber].filter(Boolean).join(' ') || 'No carrier name',
    ]),
    ['Sent', device.sentSMSCount?.toLocaleString()],
    ['Received', receivedText(device)],
    ['App', formatDeviceVersion(device) ?? 'version unknown'],
    ['Package', device.appPackage && code(device.appPackage)],
    ['Installed from', device.appPackage && installSourceLabel(device)],
    ['Connected with', device.apiKeySource === SIGN_IN_KEY_SOURCE && 'Sign in with textbee'],
    ['Registered', relative(device.createdAt, 'MMM d, yyyy')],
    ['Device ID', code(device._id)],
  ]
  return (
    <>
      <p className='text-sm font-medium [overflow-wrap:anywhere]'>{name}</p>
      {model && <p className='text-muted-foreground'>{model}</p>}
      <dl className='mt-2 space-y-1.5'>
        {rows.map(
          ([label, value]) =>
            value && (
              <div key={label} className='flex justify-between gap-5'>
                <dt className='shrink-0 text-muted-foreground'>{label}</dt>
                <dd className='min-w-0 text-right [overflow-wrap:anywhere]'>{value}</dd>
              </div>
            )
        )}
      </dl>
    </>
  )
}

type DetailsProps = { device: Device; name: string; model: string | null }

const details = (props: DetailsProps) => ({
  hint: <DetailsList {...props} />,
  contentLabel: 'Device details',
  contentClassName: 'w-[300px] max-w-[calc(100vw-2rem)] p-3.5',
  hoverable: true,
})

/** The device name, which opens the details on hover or tap. */
export function DeviceName(props: DetailsProps) {
  return (
    <HintPopover {...details(props)} className='max-w-full shrink text-left'>
      {/* Two lines, so phones of one brand still differ on a narrow card */}
      <span className='line-clamp-2 [overflow-wrap:anywhere]'>{props.name}</span>
    </HintPopover>
  )
}

/**
 * A small phone whose screen fills to the last reported battery level: amber
 * when low, grey when the device is not online, dashed when it is cut off.
 * It opens the same details as the name, which is the one in the tab order.
 */
export function DeviceGlyph({ cutOff, ...props }: DetailsProps & { cutOff: boolean }) {
  const { device } = props
  const percent = cutOff ? null : batteryPercent(device)
  const online = devicePresence(device) === 'online'
  const charging = online && device.batteryInfo?.isCharging === true
  return (
    <HintPopover
      {...details(props)}
      triggerLabel={`Details of ${props.name}`}
      tabIndex={-1}
      className='self-start rounded-lg'
    >
      <span
        aria-hidden
        className={cn(
          'relative flex h-14 w-8 items-end overflow-hidden rounded-lg border-[1.5px] border-foreground/40 p-[2.5px]',
          cutOff && 'border-dashed'
        )}
      >
        <span className='absolute left-1/2 top-[5px] h-0.5 w-2 -translate-x-1/2 rounded-full bg-foreground/40' />
        {percent !== null && (
          <span
            data-testid='battery-fill'
            style={{ height: `${percent}%` }}
            className={cn(
              'block min-h-1 w-full rounded border-t-[1.5px]',
              !online
                ? 'border-muted-foreground bg-muted-foreground/35'
                : isBatteryLow(device)
                  ? 'border-warning bg-warning/35'
                  : 'border-success bg-success/35'
            )}
          />
        )}
        {percent !== null && charging && (
          <Zap className='absolute left-1/2 top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 fill-foreground stroke-none' />
        )}
      </span>
    </HintPopover>
  )
}
