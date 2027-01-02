import type { SVGProps } from 'react'
import Image from 'next/image'
import { FileDown, Store } from 'lucide-react'
import type { Device } from '@/lib/api'
import { HintPopover } from '@/components/shared/hint-popover'
import { cn } from '@/lib/utils'
import { formatDeviceVersion } from './update-app-helpers'

type Source = NonNullable<Device['installSource']>

const SOURCE_NOT_REPORTED = 'This device does not report where the app was installed from.'

const SOURCES: Record<Source, { label: string; text: string }> = {
  play_store: { label: 'Google Play', text: 'Installed from Google Play' },
  apk: { label: 'APK file', text: 'Installed from an APK file' },
  other_store: { label: 'Another store', text: 'Installed from another store' },
  unknown: { label: 'Not reported', text: SOURCE_NOT_REPORTED },
}

// A value from a newer API reads as not reported
const sourceOf = (device: Device) => SOURCES[device.installSource ?? 'unknown'] ?? SOURCES.unknown

export const installSourceLabel = (device: Device) => sourceOf(device).label

const isNewApp = (appPackage: string) => appPackage.startsWith('app.textbee')

/** The Google Play logo, as on Google's own badge. Do not redraw or recolor it. */
function GooglePlayLogo(props: SVGProps<SVGSVGElement>) {
  return (
    <svg viewBox='0 0 28.99 31.99' {...props}>
      <path fill='#ea4335' d='M13.54 15.28.12 29.34a3.66 3.66 0 0 0 5.33 2.16l15.1-8.6Z' />
      <path
        fill='#fbbc04'
        d='m27.11 12.89-6.53-3.74-7.35 6.45 7.38 7.28 6.48-3.7a3.54 3.54 0 0 0 1.5-4.79 3.62 3.62 0 0 0-1.5-1.5z'
      />
      <path
        fill='#4285f4'
        d='M.12 2.66a3.57 3.57 0 0 0-.12.92v24.84a3.57 3.57 0 0 0 .12.92L14 15.64Z'
      />
      <path
        fill='#34a853'
        d='m13.64 16 6.94-6.85L5.5.51A3.73 3.73 0 0 0 3.63 0 3.64 3.64 0 0 0 .12 2.65Z'
      />
    </svg>
  )
}

function SourceIcon({ source }: { source: Device['installSource'] }) {
  const className = 'h-3.5 w-3.5 shrink-0'
  if (source === 'play_store') return <GooglePlayLogo aria-hidden className={className} />
  if (source === 'apk') return <FileDown aria-hidden className={className} />
  if (source === 'other_store') return <Store aria-hidden className={className} />
  return null
}

/**
 * Which textbee app the device runs and where it came from, as icons: the logo
 * in color for app.textbee, in grey for any other package. The words open on
 * hover or tap. An older API names no package, so nothing shows.
 */
export function DeviceApp({ device }: { device: Device }) {
  if (!device.appPackage) return null
  const source = sourceOf(device)
  const isNew = isNewApp(device.appPackage)
  return (
    <HintPopover
      contentLabel='App details'
      triggerLabel={`App ${device.appPackage}, ${source.label}`}
      className='gap-1.5 text-muted-foreground'
      hint={
        <>
          <p className='text-sm font-medium'>
            textbee {formatDeviceVersion(device) ?? '(version unknown)'}
          </p>
          <p className='break-all font-mono text-muted-foreground'>{device.appPackage}</p>
          <p className='mt-1'>{source.text}</p>
        </>
      }
    >
      <span
        className={cn(
          'flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[5px] ring-1',
          // The launcher backgrounds of the two apps
          isNew ? 'bg-[#fff0d2] ring-[#f3ddb0]' : 'bg-[#f3f3f3] ring-[#dcdcdc]'
        )}
      >
        <Image
          src='/images/logo.png'
          alt=''
          width={12}
          height={12}
          className={cn(!isNew && 'grayscale')}
        />
      </span>
      <SourceIcon source={device.installSource} />
    </HintPopover>
  )
}
