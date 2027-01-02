import { formatDateTime } from '@/lib/format'
import { noticeLink, type NoticeLink } from './links'

// The text of a notice. The server fills in every value except dates. The body
// can hold **bold**, [a link](https://...), line breaks and lines that start
// with "- ". A backslash makes the character after it plain text: the server
// puts one before such characters in a value, so a value is never formatting.

/**
 * Prints the dates in the reader's time zone. Null when one is not a date: the
 * notice cannot be shown then.
 */
export function withDates(
  text: string,
  values: Record<string, string> | undefined,
): string | null {
  let filled = text
  for (const [name, iso] of Object.entries(values ?? {})) {
    const token = `{{${name}}}`
    if (!filled.includes(token)) continue
    if (Number.isNaN(Date.parse(iso))) return null
    filled = filled.split(token).join(formatDateTime(iso))
  }
  return filled
}

export type InlineNode =
  | { type: 'text'; text: string }
  | { type: 'bold'; children: InlineNode[] }
  | { type: 'link'; link: NoticeLink; children: InlineNode[] }

export type TextBlock =
  | { type: 'line'; nodes: InlineNode[] }
  | { type: 'list'; items: InlineNode[][] }

const ESCAPED = /[!-/:-@[-`{-~]/

const isEscape = (text: string, at: number): boolean =>
  text[at] === '\\' && ESCAPED.test(text[at + 1] ?? '')

/** The place of a marker that is not escaped, or -1. */
function findMarker(text: string, marker: string, from: number): number {
  for (let i = from; i < text.length; i += 1) {
    if (isEscape(text, i)) i += 1
    else if (text.startsWith(marker, i)) return i
  }
  return -1
}

const unescaped = (text: string): string =>
  text.replace(/\\([!-/:-@[-`{-~])/g, '$1')

function parseInline(text: string): InlineNode[] {
  const nodes: InlineNode[] = []
  let plain = ''
  const flush = () => {
    if (plain) nodes.push({ type: 'text', text: plain })
    plain = ''
  }

  let i = 0
  while (i < text.length) {
    if (isEscape(text, i)) {
      plain += text[i + 1]
      i += 2
      continue
    }
    if (text.startsWith('**', i)) {
      const end = findMarker(text, '**', i + 2)
      if (end !== -1) {
        flush()
        const children = parseInline(text.slice(i + 2, end))
        if (children.length) nodes.push({ type: 'bold', children })
        i = end + 2
        continue
      }
    }
    if (text[i] === '[') {
      const middle = findMarker(text, '](', i + 1)
      const end = middle === -1 ? -1 : findMarker(text, ')', middle + 2)
      if (end !== -1) {
        flush()
        const children = parseInline(text.slice(i + 1, middle))
        const link = noticeLink(unescaped(text.slice(middle + 2, end)))
        // A link we do not allow keeps its words.
        if (link) nodes.push({ type: 'link', link, children })
        else nodes.push(...children)
        i = end + 1
        continue
      }
    }
    plain += text[i]
    i += 1
  }
  flush()
  return nodes
}

export function parseNoticeText(text: string): TextBlock[] {
  const blocks: TextBlock[] = []
  for (const line of text.split(/\r?\n/)) {
    const item = /^\s*- +(.*)$/.exec(line)
    const last = blocks[blocks.length - 1]
    if (!item) blocks.push({ type: 'line', nodes: parseInline(line.trim()) })
    else if (last?.type === 'list') last.items.push(parseInline(item[1]))
    else blocks.push({ type: 'list', items: [parseInline(item[1])] })
  }
  // An optional last line can be empty.
  while (blocks.length) {
    const last = blocks[blocks.length - 1]
    if (last.type === 'list' || last.nodes.length) break
    blocks.pop()
  }
  return blocks
}
