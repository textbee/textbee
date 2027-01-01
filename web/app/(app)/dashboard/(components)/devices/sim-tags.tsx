import type { Device } from '@/lib/api'
import { simSlots } from '@/lib/sim-slots'

/** The SIMs in the phone, and empty slots with a saved number. */
export const deviceSims = (device: Device) =>
  simSlots(device.simInfo, device.simNumbers).filter((sim) => sim.present || sim.phoneNumber)

/** Each SIM as a small SIM card with a cut corner: carrier and saved number. */
export function SimTags({ device }: { device: Device }) {
  const sims = deviceSims(device)
  if (sims.length === 0) return null
  // One SIM in the first slot needs no slot number
  const numbered = sims.length > 1 || sims[0].slotIndex > 0
  return (
    <ul aria-label='SIM cards' className='mt-2.5 flex flex-wrap gap-1.5 text-xs'>
      {sims.map((sim) => (
        <li
          key={sim.slotIndex}
          className='flex max-w-full items-center gap-2 rounded-[5px] bg-muted py-1 pl-2 pr-3 [clip-path:polygon(0_0,calc(100%-8px)_0,100%_8px,100%_100%,0_100%)]'
        >
          {(numbered || !sim.carrier) && (
            <span className='shrink-0 text-muted-foreground'>
              <span className={sim.carrier ? 'sr-only' : undefined}>SIM </span>
              {sim.slotIndex + 1}
            </span>
          )}
          {sim.carrier && (
            <span className='min-w-0 truncate' title={sim.carrier}>
              {sim.carrier}
            </span>
          )}
          {sim.phoneNumber && (
            <span className='shrink-0 font-mono text-muted-foreground'>{sim.phoneNumber}</span>
          )}
        </li>
      ))}
    </ul>
  )
}
