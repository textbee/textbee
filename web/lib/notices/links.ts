const LOCAL_ORIGIN = 'http://local'

// "//site" leaves the dashboard. Also written with a backslash or encoded, once
// or more than once.
const LEAVES = /^\/(?:[/\\]|%(?:25)*(?:2f|5c))/i

export interface NoticeLink {
  href: string
  external: boolean
}

/**
 * A link a notice can show: http(s), mailto, or a path inside the dashboard.
 * Anything else is null.
 */
export function noticeLink(href: unknown): NoticeLink | null {
  if (typeof href !== 'string') return null
  const text = href.trim()
  let url: URL
  try {
    url = new URL(text, LOCAL_ORIGIN)
  } catch {
    return null
  }
  if (/^(https?:\/\/|mailto:)/i.test(text)) return { href: text, external: true }
  return text.startsWith('/') &&
    url.origin === LOCAL_ORIGIN &&
    !LEAVES.test(text) &&
    !LEAVES.test(url.pathname)
    ? { href: text, external: false }
    : null
}

/** The only site a pop-up shows inside itself. */
export function formUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    return url.origin === 'https://docs.google.com' &&
      url.pathname.startsWith('/forms/')
      ? url.href
      : null
  } catch {
    return null
  }
}

export function httpsImage(value: unknown): string | null {
  return typeof value === 'string' && /^https:\/\//i.test(value) ? value : null
}
