import type { ReactNode } from 'react'
import { Info } from 'lucide-react'
import type { Device } from '@/lib/api'
import { HintPopover } from '@/components/shared/hint-popover'

export const KEEP_ONLINE_GUIDE =
  'https://textbee.dev/docs/troubleshooting/keep-the-phone-online#settings-for-each-phone-maker'

/** Android can pause the app. False while the phone has not reported the setting. */
export const isBatteryRestricted = (device: Pick<Device, 'powerInfo'>) =>
  device.powerInfo?.isIgnoringBatteryOptimizations === false

// Brands with their own battery manager. The textbee page in the phone settings
// may not change the setting there, so their steps start in the app.
const OWN_BATTERY_MANAGER =
  /xiaomi|redmi|poco|huawei|honor|oppo|realme|oneplus|vivo|iqoo|tecno|infinix|itel/i

const Strong = ({ children }: { children: ReactNode }) => (
  <span className='font-medium text-foreground'>{children}</span>
)

function steps(brand: string): ReactNode[] {
  if (OWN_BATTERY_MANAGER.test(brand)) {
    return [
      <>
        Open the textbee app and go to <Strong>Settings &gt; Device health</Strong>.
      </>,
      <>
        Next to Battery usage, tap <Strong>Open settings</Strong>.
      </>,
      <>
        Set textbee to <Strong>Unrestricted</Strong> or <Strong>Don&apos;t optimize</Strong>.
      </>,
    ]
  }
  return [
    <>
      Open <Strong>Settings &gt; Apps &gt; textbee</Strong>.
    </>,
    /samsung/i.test(brand) ? (
      <>
        Tap <Strong>Battery</Strong>.
      </>
    ) : (
      <>
        Tap <Strong>App battery usage</Strong>, then the text{' '}
        <Strong>Allow background usage</Strong> if you see it.
      </>
    ),
    <>
      Choose <Strong>Unrestricted</Strong>.
    </>,
  ]
}

function BatterySteps({ brand }: { brand: string }) {
  return (
    <>
      <p className='text-sm font-medium'>Android can pause textbee</p>
      <p className='text-muted-foreground'>
        Messages can arrive late while this phone sleeps. To fix it, on the phone:
      </p>
      <ol className='my-2.5 space-y-1.5'>
        {steps(brand).map((step, i) => (
          <li key={i} className='flex gap-2 text-muted-foreground'>
            <span
              aria-hidden
              className='flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full bg-foreground/10 text-[11px]'
            >
              {i + 1}
            </span>
            <span>{step}</span>
          </li>
        ))}
      </ol>
      {OWN_BATTERY_MANAGER.test(brand) && (
        <p className='mb-2.5 text-muted-foreground'>
          This brand can need one more setting. The guide has the steps.
        </p>
      )}
      <a
        href={KEEP_ONLINE_GUIDE}
        target='_blank'
        rel='noreferrer'
        className='font-medium text-primary underline-offset-2 hover:underline'
      >
        See the full guide
      </a>
    </>
  )
}

/** Grey, not amber: many devices have it and still work. */
export function BatteryRestrictedTag({ device }: { device: Device }) {
  // A device that is off, cut off or cannot get messages has a bigger problem
  if (
    !isBatteryRestricted(device) ||
    device.enabled === false ||
    device.disconnectedAt ||
    device.apiKeyRevoked === true ||
    device.deliveryMode === 'none'
  )
    return null
  return (
    <HintPopover
      hint={<BatterySteps brand={device.brand ?? ''} />}
      contentLabel='Battery usage'
      contentClassName='w-[290px] max-w-[calc(100vw-2rem)] p-3.5'
      hoverable
      interactive
      className='rounded-full border border-border bg-muted px-2 py-0 text-[11px] font-semibold leading-[18px] text-muted-foreground'
    >
      Battery restricted
      <Info aria-hidden className='h-3 w-3' />
    </HintPopover>
  )
}
