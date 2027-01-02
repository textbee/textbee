import { Globe, Monitor, Plug } from 'lucide-react'
import { APP_MARKS } from '@/components/shared/app-marks'
import type { ApiKey } from '@/lib/api/types'
import { cn } from '@/lib/utils'

/**
 * A tile with the app's mark, or its first letter when there is no mark. Only a
 * confirmed app gets either, since any app can call itself Claude. The rest get
 * an icon of where they run.
 */
export function AppIcon({ app, className }: { app: ApiKey['app']; className?: string }) {
  const name = app?.confirmed ? app.name.trim() : ''
  const mark = APP_MARKS.get(name)
  const Fallback =
    app?.kind === 'web' ? Globe : app?.kind === 'local' || app?.kind === 'app' ? Monitor : Plug
  return (
    <span
      aria-hidden
      className={cn(
        'flex h-8 w-8 shrink-0 items-center justify-center rounded-md border bg-background',
        !name && 'border-dashed text-muted-foreground',
        className
      )}
    >
      {mark ? (
        <svg viewBox='0 0 24 24' data-app-mark={name} className={cn('h-4 w-4', mark.className)}>
          <path fill='currentColor' d={mark.path} />
        </svg>
      ) : name ? (
        <span className='text-xs font-semibold'>{name.charAt(0).toUpperCase()}</span>
      ) : (
        <Fallback className='h-4 w-4' />
      )}
    </span>
  )
}
