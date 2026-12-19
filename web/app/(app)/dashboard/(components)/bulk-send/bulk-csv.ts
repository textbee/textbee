// Pure CSV / template logic for bulk send. No React and no network, so the
// rules that decide who actually receives a message are directly testable.

import { isPlausiblePhone, normalizePhone } from '@/lib/sms'

export type CsvRow = Record<string, string>

export type RecipientRow = {
  // 1-based row number as it appears in the user's file, so problems can be
  // reported in terms of their spreadsheet.
  rowNumber: number
  raw: string
  normalized: string
  data: CsvRow
}

export type ExclusionReason = 'empty' | 'invalid' | 'duplicate'

export type ExcludedRow = {
  rowNumber: number
  raw: string
  reason: ExclusionReason
}

export type RecipientPlan = {
  valid: RecipientRow[]
  excluded: ExcludedRow[]
  counts: {
    total: number
    valid: number
    empty: number
    invalid: number
    duplicate: number
  }
}

// Column names people actually use for a phone number, most specific first.
const RECIPIENT_COLUMN_HINTS = [
  'phone',
  'phone_number',
  'phonenumber',
  'mobile',
  'msisdn',
  'recipient',
  'number',
  'cell',
  'cellphone',
  'contact',
  'telephone',
  'to',
  'tel',
]

// Short hints are matched exactly only. Substring-matching "to" would claim a
// "total" column, and "tel" would claim "hotel", silently texting the wrong
// data.
const EXACT_ONLY_HINTS = new Set(['to', 'tel', 'cell'])

// "order_number" or "invoice_number" holds ids, not phones. Short codes are
// valid recipients, so a column of short ids would otherwise pass as valid.
const NOT_A_PHONE_COLUMN = /order|invoice|account|tracking|serial|ref|(^|_)id(_|$)/

/**
 * Guess which column holds the phone number.
 *
 * Exact matches win over partial ones so a file with both "phone" and
 * "phone_type" picks "phone".
 */
export function detectRecipientColumn(columns: string[]): string | undefined {
  const normalized = columns.map((c) => ({
    original: c,
    key: c.trim().toLowerCase().replace(/[\s-]+/g, '_'),
  }))

  for (const hint of RECIPIENT_COLUMN_HINTS) {
    const exact = normalized.find((c) => c.key === hint)
    if (exact) return exact.original
  }

  for (const hint of RECIPIENT_COLUMN_HINTS) {
    if (EXACT_ONLY_HINTS.has(hint)) continue
    const partial = normalized.find(
      (c) => c.key.includes(hint) && !NOT_A_PHONE_COLUMN.test(c.key)
    )
    if (partial) return partial.original
  }

  return undefined
}

/**
 * Decide who actually receives a message.
 *
 * The previous implementation mapped every parsed row straight into the
 * payload, so blank cells produced messages addressed to "" and duplicated
 * rows were texted twice.
 */
export function buildRecipientPlan(
  rows: CsvRow[],
  column: string
): RecipientPlan {
  const valid: RecipientRow[] = []
  const excluded: ExcludedRow[] = []
  const seen = new Set<string>()

  rows.forEach((row, index) => {
    // +2: one for the header row, one for 1-based counting, so the number
    // matches what the user sees in their spreadsheet.
    const rowNumber = index + 2
    const raw = (row[column] ?? '').trim()

    if (!raw) {
      excluded.push({ rowNumber, raw, reason: 'empty' })
      return
    }

    if (!isPlausiblePhone(raw)) {
      excluded.push({ rowNumber, raw, reason: 'invalid' })
      return
    }

    const normalized = normalizePhone(raw)
    if (seen.has(normalized)) {
      excluded.push({ rowNumber, raw, reason: 'duplicate' })
      return
    }

    seen.add(normalized)
    valid.push({ rowNumber, raw, normalized, data: row })
  })

  return {
    valid,
    excluded,
    counts: {
      total: rows.length,
      valid: valid.length,
      empty: excluded.filter((e) => e.reason === 'empty').length,
      invalid: excluded.filter((e) => e.reason === 'invalid').length,
      duplicate: excluded.filter((e) => e.reason === 'duplicate').length,
    },
  }
}

// [start, end, name, default]. default is undefined when there is no |, or
// the default is empty.
type Variable = [number, number, string, string | undefined]

/**
 * The default after the first |, trimmed. One matching pair of quotes at
 * both ends is removed, so "there", 'there' and there are the same, and
 * " sir " keeps its spaces. An empty default is no default.
 */
function defaultText(raw: string): string | undefined {
  let text = raw.trim()
  const quote = text[0]
  if (text.length >= 2 && (quote === '"' || quote === "'") && text[text.length - 1] === quote) {
    text = text.slice(1, -1)
  }
  return text === '' ? undefined : text
}

/**
 * Each {{ name }} in a template, in order. A linear scan: a regex for this
 * can backtrack for a long time on runs of braces or spaces. Matches what
 * /\{\{\s*([^}]+?)\s*\}\}/g matched. In {{ name | text }}, the name ends
 * at the first |, trimmed, and the default is the rest (see defaultText).
 * Same rules as the API.
 */
function findVariables(template: string): Variable[] {
  const found: Variable[] = []
  let from = 0
  for (;;) {
    const open = template.indexOf('{{', from)
    if (open === -1) break
    const close = template.indexOf('}', open + 2)
    if (close === -1) break
    if (template[close + 1] !== '}') {
      // No start before close - 1 can end anywhere else
      from = Math.max(open + 1, close - 1)
    } else if (close === open + 2) {
      from = open + 1
    } else {
      const inner = template.slice(open + 2, close)
      const bar = inner.indexOf('|')
      found.push(
        bar === -1
          ? [open, close + 2, inner.trim(), undefined]
          : [open, close + 2, inner.slice(0, bar).trim(), defaultText(inner.slice(bar + 1))]
      )
      from = close + 2
    }
  }
  return found
}

/** Column placeholders present in a template, in order of first appearance. */
export function extractTemplateVariables(template: string): string[] {
  const found: string[] = []
  // An empty name, as in {{ }} or {{ | x }}, takes no value
  findVariables(template).forEach(([, , name]) => {
    if (name && found.indexOf(name) === -1) found.push(name)
  })
  return found
}

/**
 * Variables with no default in at least one use, in order of first use.
 * Only these can render as empty text.
 */
export function requiredVariables(template: string): string[] {
  const found: string[] = []
  findVariables(template).forEach(([, , name, fallback]) => {
    if (name && fallback === undefined && found.indexOf(name) === -1) found.push(name)
  })
  return found
}

/** The first default of each variable that has one, by name. */
export function variableDefaults(template: string): Record<string, string> {
  const defaults: Record<string, string> = Object.create(null)
  findVariables(template).forEach(([, , name, fallback]) => {
    if (name && fallback !== undefined && !Object.hasOwn(defaults, name)) {
      defaults[name] = fallback
    }
  })
  return defaults
}

/** Variables without a default that the CSV does not provide. */
export function findUnknownVariables(
  template: string,
  columns: string[]
): string[] {
  return requiredVariables(template).filter((v) => !columns.includes(v))
}

/**
 * Fill a template for one row. A default takes the place of a missing,
 * empty or blank value. Other unknown or empty placeholders collapse to an
 * empty string; callers can surface them up front with findUnknownVariables.
 */
export function renderTemplate(template: string, row: CsvRow): string {
  let out = ''
  let at = 0
  // Each name is read and checked for blankness once, so a long value used
  // many times costs its length once
  const cache = new Map<string, { text: string; blank: boolean }>()
  findVariables(template).forEach(([start, end, name, fallback]) => {
    let entry = cache.get(name)
    if (!entry) {
      // Own keys only, so {{ constructor }} renders empty
      const text = String((Object.hasOwn(row, name) ? row[name] : undefined) ?? '')
      entry = { text, blank: !text.trim() }
      cache.set(name, entry)
    }
    out +=
      template.slice(at, start) +
      (fallback !== undefined && entry.blank ? fallback : entry.text)
    at = end
  })
  return out + template.slice(at)
}

/** Human-readable file size, so limits are not shown in raw bytes. */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  const mb = bytes / (1024 * 1024)
  return `${Number.isInteger(mb) ? mb : mb.toFixed(1)} MB`
}

/** Rough send duration, so a large batch states its cost in time up front. */
export function formatSendDuration(ms: number): string {
  // Boundaries compare raw ms. Rounding first would report 59.9 seconds as
  // "about 1 minute" and 89.9 minutes as hours, each below its stated bound.
  if (ms < 60_000) return 'under a minute'
  const minutes = Math.round(ms / 60_000)
  if (ms < 90 * 60_000) {
    return `about ${minutes} minute${minutes === 1 ? '' : 's'}`
  }
  const hours = ms / 3_600_000
  if (hours < 24) return `about ${hours.toFixed(1)} hours`
  const days = hours / 24
  return `about ${days.toFixed(1)} days`
}

export { isPlausiblePhone, normalizePhone }
