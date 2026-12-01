'use client'

import { useId, useRef, useState, type ReactNode } from 'react'
import { createLucideIcon } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'

// A phone with a check mark, drawn like the lucide icons (lucide has none)
export const SmartphoneCheck = createLucideIcon('smartphone-check', [
  ['rect', { x: '5', y: '2', width: '14', height: '20', rx: '2', key: 'phone' }],
  ['path', { d: 'm9 12 2 2 4-4', key: 'check' }],
])

/**
 * A short label or icon whose explanation opens on hover with a mouse, and
 * on tap, Enter or Space otherwise. A tooltip never opens on touch, so this
 * is a popover.
 */
export function HintPopover({
  hint,
  contentLabel,
  triggerLabel,
  underline = false,
  className,
  children,
}: {
  hint: ReactNode
  // Names the popover for screen readers
  contentLabel: string
  // Names a trigger that shows only an icon
  triggerLabel?: string
  // A dotted underline marks a word that explains itself on hover or tap
  underline?: boolean
  className?: string
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const hintId = useId()
  const pointerType = useRef<string | null>(null)

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type='button'
          aria-label={triggerLabel}
          aria-describedby={open ? hintId : undefined}
          className={cn(
            // The ::after widens the tap target on phones without moving the text.
            "relative inline-flex shrink-0 cursor-default items-center gap-1 rounded-sm font-medium after:absolute after:-inset-x-1 after:-inset-y-1.5 after:content-['']",
            underline && 'underline decoration-dotted underline-offset-2',
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            className
          )}
          onPointerDown={(e) => {
            pointerType.current = e.pointerType
          }}
          onPointerEnter={(e) => {
            pointerType.current = e.pointerType
            if (e.pointerType === 'mouse') setOpen(true)
          }}
          onPointerLeave={(e) => {
            pointerType.current = null
            if (e.pointerType === 'mouse') setOpen(false)
          }}
          onClick={(e) => {
            // Hover already opened it, so a mouse click must not toggle it
            // shut. Keyboard clicks have detail 0 and always toggle.
            if (e.detail > 0 && pointerType.current === 'mouse' && open) {
              e.preventDefault()
            }
          }}
        >
          {children}
        </button>
      </PopoverTrigger>
      <PopoverContent
        side='bottom'
        align='start'
        id={hintId}
        role='status'
        aria-label={contentLabel}
        className='w-auto max-w-[280px] rounded-md p-2.5 text-xs leading-relaxed'
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        {hint}
      </PopoverContent>
    </Popover>
  )
}
