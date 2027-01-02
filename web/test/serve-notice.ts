import type { ServedNotification } from '@/lib/api'
import { DEFAULT_NOTICES } from './default-notices'

type Values = Record<string, string | number>

const TOKEN = /\{\{([\w.]+)(?:\|([^{}]*))?\}\}/g

// The feed keeps a date as a token and sends it in `values`.
const isDate = (value: string | number) => /^\d{4}-\d\d-\d\dT/.test(String(value))

const escaped = (value: string) => value.replace(/[\\*[\]()-]/g, '\\$&')

/** A default notice as the feed sends it, for an account with these values. */
export function serveNotice(
  key: string,
  { variant = 'v1', values = {} }: { variant?: string; values?: Values } = {},
): ServedNotification {
  const notice = DEFAULT_NOTICES.find((each) => each.key === key)!
  const { actions = [], body, title, id } = notice.variants.find(
    (each) => each.id === variant,
  )!
  const dates: Record<string, string> = {}
  const fill = (text: string, change = (value: string) => value) =>
    text
      .replace(TOKEN, (_token, name: string, missing?: string) => {
        const value = values[name] ?? missing
        if (value === undefined) throw new Error(`No value for ${name}`)
        if (!isDate(value)) return change(String(value))
        dates[name] = String(value)
        return `{{${name}}}`
      })
      .replace(/\*{4}/g, '')
      .replace(/\n+$/, '')

  return {
    id: key,
    key,
    kind: notice.kind,
    placement: notice.placement,
    tone: notice.tone,
    renderer: 'standard',
    rank: 1,
    variantId: id,
    title: fill(title),
    body: body && fill(body, escaped),
    actions: actions.map((action) => ({ ...action, label: fill(action.label) })),
    dismissible: notice.dismiss?.enabled === true,
    values: dates,
    icon: notice.icon,
    size: notice.size,
    sticky: notice.sticky,
    group: notice.group,
    showAfterSeconds: notice.showAfterSeconds,
    skipsLimit: notice.kind === 'system' || undefined,
    embedUrl: notice.embedUrl && fill(notice.embedUrl, encodeURIComponent),
  }
}
