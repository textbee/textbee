'use client'

import { useId, useRef, useState, type ReactNode } from 'react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'

/**
 * A short label or icon whose explanation opens on hover with a mouse, and
 * on tap, Enter or Space otherwise. A tooltip never opens on touch, so this
 * is a popover.
 */
export function HintPopover({
  hint,
  contentLabel,
  triggerLabel,
  tabIndex,
  className,
  contentClassName,
  children,
}: {
  hint: ReactNode
  // Names the popover for screen readers
  contentLabel: string
  // Names a trigger that shows only an icon
  triggerLabel?: string
  tabIndex?: number
  className?: string
  contentClassName?: string
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const hintId = useId()
  const pointerType = useRef<string | null>(null)
  const closedByMouse = useRef(false)

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type='button'
          tabIndex={tabIndex}
          aria-label={triggerLabel}
          aria-describedby={open ? hintId : undefined}
          className={cn(
            // The ::after widens the tap target on phones without moving the text.
            "relative inline-flex shrink-0 cursor-default items-center gap-1 rounded-sm font-medium after:absolute after:-inset-x-1 after:-inset-y-1.5 after:content-['']",
            'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            className
          )}
          onPointerDown={(e) => {
            pointerType.current = e.pointerType
          }}
          onPointerEnter={(e) => {
            pointerType.current = e.pointerType
            if (e.pointerType === 'mouse') {
              closedByMouse.current = false
              setOpen(true)
            }
          }}
          onPointerLeave={(e) => {
            pointerType.current = null
            if (e.pointerType === 'mouse') {
              closedByMouse.current = true
              setOpen(false)
            }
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
        className={cn(
          'w-auto max-w-[280px] rounded-md p-2.5 text-xs leading-relaxed',
          contentClassName
        )}
        onOpenAutoFocus={(e) => e.preventDefault()}
        // Focus back on this trigger would close the popover the mouse went to
        onCloseAutoFocus={(e) => {
          if (closedByMouse.current) e.preventDefault()
          closedByMouse.current = false
        }}
      >
        {hint}
      </PopoverContent>
    </Popover>
  )
}
