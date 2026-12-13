import type { ReactNode, RefObject } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import { cn } from '@/lib/utils'

// The parts every state of the link page is built from, so the page keeps
// one look from the first paint to the result

export const mainButtonClass =
  'h-auto min-h-12 w-full whitespace-normal text-balance py-2.5 text-center text-base [overflow-wrap:anywhere] sm:min-h-11 sm:text-sm'

export function LinkCard({ children }: { children: ReactNode }) {
  return (
    <Card className='w-full max-w-[440px] rounded-2xl shadow-[0_16px_40px_-20px_rgb(28_27_26/0.18)]'>
      <CardContent className='rounded-xl px-5 pb-6 pt-4 sm:px-7 sm:pb-7'>{children}</CardContent>
    </Card>
  )
}

// Back and Cancel. Also there when it is empty, so the title below keeps its
// place from one state to the next.
export function LinkTopBar({ children }: { children?: ReactNode }) {
  return (
    <div className='-mx-1 flex min-h-8 items-center justify-between text-sm'>{children}</div>
  )
}

export const linkTitleClass =
  'max-w-full break-words text-balance text-[24px] font-semibold leading-8 tracking-tight [overflow-wrap:anywhere] focus:outline-none sm:text-2xl'

// The centred icon, title and text, with more lines under them
export function LinkHead({
  icon,
  title,
  text,
  headingRef,
  children,
}: {
  icon?: ReactNode
  title: ReactNode
  text?: ReactNode
  // Takes the focus when the state appears, so screen readers read it
  headingRef?: RefObject<HTMLHeadingElement | null>
  children?: ReactNode
}) {
  return (
    <div className='flex flex-col items-center gap-2 text-center'>
      {icon && <LinkIcon>{icon}</LinkIcon>}
      <h1 ref={headingRef} tabIndex={headingRef ? -1 : undefined} className={linkTitleClass}>
        {title}
      </h1>
      {text && (
        <div className='max-w-full break-words text-pretty text-[15px] leading-[22px] text-muted-foreground [overflow-wrap:anywhere] sm:text-sm'>
          {text}
        </div>
      )}
      {children}
    </div>
  )
}

export function LinkIcon({ children }: { children: ReactNode }) {
  return (
    <span
      aria-hidden
      className='mb-2 grid h-14 w-14 place-items-center rounded-2xl border bg-background [&_svg]:h-6 [&_svg]:w-6'
    >
      {children}
    </span>
  )
}

// The small grey lines at the bottom: the safety reminder and the account
export function LinkFoot({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn('space-y-1 text-center text-xs leading-5 text-muted-foreground', className)}>
      {children}
    </div>
  )
}
