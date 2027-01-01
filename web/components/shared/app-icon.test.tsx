import { describe, expect, it } from 'vitest'
import { render } from '@testing-library/react'
import type { ApiKey } from '@/lib/api/types'
import { AppIcon } from './app-icon'

type App = NonNullable<ApiKey['app']>
const icon = (over: Partial<App>) => {
  const app: App = { name: 'Claude', confirmed: true, kind: 'known', returnHost: 'claude.ai', ...over }
  return render(<AppIcon app={app} />).container
}
const markOf = (el: HTMLElement) =>
  el.querySelector('[data-app-mark]')?.getAttribute('data-app-mark') ?? null

describe('AppIcon', () => {
  it.each(['Zapier', 'ChatGPT', 'Claude', 'Muse'])('shows the mark of %s', (name) => {
    expect(markOf(icon({ name }))).toBe(name)
  })

  it('shows the first letter of a confirmed app without a mark', () => {
    const el = icon({ name: 'Grok' })
    expect(markOf(el)).toBeNull()
    expect(el).toHaveTextContent('G')
  })

  it.each([
    ['web', 'lucide-globe'],
    ['local', 'lucide-monitor'],
    ['app', 'lucide-monitor'],
  ] as const)('gives an unconfirmed %s app no mark, even with a known name', (kind, cls) => {
    const el = icon({ confirmed: false, kind })
    expect(markOf(el)).toBeNull()
    expect(el).toHaveTextContent('')
    expect(el.querySelector(`.${cls}`)).not.toBeNull()
  })

  it.each([null, undefined])('shows a plug when the app is %s', (app) => {
    const { container } = render(<AppIcon app={app} />)
    expect(container.querySelector('.lucide-plug')).not.toBeNull()
  })
})
