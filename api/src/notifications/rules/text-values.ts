// Live values in notification texts and links. Pure, and mirrored outside this
// repository. The cases are in notice-cases.json.
//
// A text can hold {{name}} or {{name|fallback}}. The server fills in every value
// except dates: the dashboard prints those in the reader's time zone.

export type TextValueKind = 'text' | 'date'

export interface TextValueDescriptor {
  name: string
  label: string
  kind: TextValueKind
  /** Only for links. A text cannot use it. */
  linksOnly?: boolean
  /** Gets old fast, so a stored answer must not show it. */
  volatile?: boolean
}

export const TEXT_VALUES: ReadonlyArray<TextValueDescriptor> = [
  {
    name: 'usage.used',
    label: 'Messages in this billing period',
    kind: 'text',
    volatile: true,
  },
  {
    name: 'usage.limit',
    label: 'Monthly message limit',
    kind: 'text',
    volatile: true,
  },
  {
    name: 'usage.percent',
    label: 'Percent of the monthly limit',
    kind: 'text',
    volatile: true,
  },
  {
    name: 'usage.resetAt',
    label: 'When the monthly limit resets',
    kind: 'date',
    volatile: true,
  },
  {
    name: 'device.onName',
    label: '" on <device>" for the device without SMS permission, or empty',
    kind: 'text',
  },
  {
    name: 'devices.outdatedNames',
    label: 'Devices with an old app',
    kind: 'text',
  },
  { name: 'devices.outdatedVerb', label: '"is" or "are"', kind: 'text' },
  {
    name: 'devices.offlineName',
    label: 'Device offline the longest',
    kind: 'text',
    volatile: true,
  },
  {
    name: 'devices.offlineSince',
    label: 'Last heartbeat of that device',
    kind: 'date',
    volatile: true,
  },
  { name: 'app.latestVersion', label: 'Latest app version', kind: 'text' },
  {
    name: 'account.deletionIn',
    label: 'Time until the deletion',
    kind: 'text',
  },
  { name: 'promo.headline', label: 'Pro promotion: headline', kind: 'text' },
  {
    name: 'promo.detail',
    label: 'Pro promotion: price and term',
    kind: 'text',
  },
  { name: 'promo.line', label: 'Pro promotion: one line', kind: 'text' },
  { name: 'promo.button', label: 'Pro promotion: button', kind: 'text' },
  { name: 'user.id', label: 'Account id', kind: 'text', linksOnly: true },
  { name: 'user.name', label: 'Account name', kind: 'text', linksOnly: true },
  { name: 'user.email', label: 'Account email', kind: 'text', linksOnly: true },
]

const BY_NAME: ReadonlyMap<string, TextValueDescriptor> = new Map(
  TEXT_VALUES.map((value) => [value.name, value]),
)

/** Only null and undefined are missing. An empty text and 0 are values. */
export type TextValues = Record<string, string | number | null | undefined>

const TOKEN = /\{\{\s*([A-Za-z0-9_.]+)\s*(?:\|([^{}]*))?\}\}/g

const isMissing = (value: unknown): value is null | undefined =>
  value === null || value === undefined

/** Every name a text mentions, in order, also the ones we do not know. */
export function textValueNames(template: string | null | undefined): string[] {
  const names = [...String(template ?? '').matchAll(TOKEN)].map((m) => m[1])
  return [...new Set(names)]
}

/** The names an author got wrong. A broken token is reported as "{{". */
export function unknownValueNames(
  template: string | null | undefined,
  place: 'text' | 'link',
): string[] {
  const unknown = textValueNames(template).filter((name) => {
    const known = BY_NAME.get(name)
    return !known || (place === 'text' && known.linksOnly === true)
  })
  const broken = String(template ?? '')
    .replace(TOKEN, '')
    .includes('{{')
  return broken ? [...unknown, '{{'] : unknown
}

const MAX_NAME_LENGTH = 100
const MAX_RAW_LENGTH = 1000

/**
 * A value an account wrote, such as a device name: one line, and never long.
 * Always use this before such a value goes anywhere else.
 */
export function cleanText(
  value: string | null | undefined,
  maxLength = MAX_NAME_LENGTH,
): string {
  const line = String(value ?? '')
    .slice(0, MAX_RAW_LENGTH)
    .replace(/\s+/g, ' ')
    .trim()
  // By character, so an emoji is never cut in half. Half of one cannot go into
  // a link.
  return [...line.slice(0, maxLength * 2)]
    .slice(0, maxLength)
    .join('')
    .replace(/\p{Surrogate}/gu, '\ufffd')
    .trim()
}

// A value that looks like a date token would be filled in by the dashboard, so
// an invisible character splits its braces.
const asPlainText = (value: string | number): string =>
  String(value).replace(TOKEN, (token, name: string) =>
    BY_NAME.get(name)?.kind === 'date'
      ? token.replace('{{', '{\u2060{')
      : token,
  )

/** Whether a text uses a value that gets old fast. */
export const usesVolatileValue = (
  template: string | null | undefined,
): boolean =>
  textValueNames(template).some((name) => BY_NAME.get(name)?.volatile === true)

// The body accepts bold, links, lists and line breaks. A device name or a
// promotion label must never be read as one of them.
const escapeFormatting = (value: string): string =>
  value
    .replace(/\s+/g, (space) => (/[\r\n]/.test(space) ? ' ' : space))
    .replace(/[\\*[\]()-]/g, '\\$&')

// Without a regular expression, which needs very long for many line breaks.
const withoutEmptyLastLines = (text: string): string => {
  const end = text.trimEnd().length
  const lineBreak = text.slice(end).search(/\r?\n/)
  return lineBreak < 0 ? text : text.slice(0, end + lineBreak)
}

export interface FilledText {
  text: string
  /** ISO dates for the date tokens that are still in the text. */
  dates: Record<string, string>
}

/**
 * Fills in a title, body or label. Null when a value is missing and has no
 * fallback: the variant cannot be used. A date stays in the text as {{name}}.
 * With `formatted`, as for a body, a backslash keeps a value plain text.
 */
export function fillText(
  template: string | null | undefined,
  values: TextValues,
  { formatted = false } = {},
): FilledText | null {
  const source = String(template ?? '')
  const dates: Record<string, string> = {}
  if (!source.includes('{{')) return { text: source, dates }
  if (source.replace(TOKEN, '').includes('{{')) return null

  let missing = false
  const text = source.replace(
    TOKEN,
    (_token, name: string, fallback?: string) => {
      const known = BY_NAME.get(name)
      const value = known && !known.linksOnly ? values[name] : undefined
      if (isMissing(value)) {
        if (fallback === undefined) missing = true
        return fallback ?? ''
      }
      if (known.kind === 'date') {
        dates[name] = String(value)
        return `{{${name}}}`
      }
      const plain = asPlainText(value)
      return formatted ? escapeFormatting(plain) : plain
    },
  )
  if (missing) return null
  // An optional last line, such as a promotion, leaves no gap when it is empty.
  const kept = formatted ? text.replace(/\*{4}/g, '') : text
  return { text: withoutEmptyLastLines(kept), dates }
}

/**
 * Fills in a link with percent-encoded values. An unknown name, or an account
 * value that is not there, becomes empty, so the link owner never gets a raw
 * token. Null when any other value is missing without a fallback.
 */
export function fillLink(
  template: string | null | undefined,
  values: TextValues = {},
): string | null {
  const source = String(template ?? '')
  if (!source.includes('{{')) return source
  if (source.replace(TOKEN, '').includes('{{')) return null

  let missing = false
  const link = source.replace(
    TOKEN,
    (_token, name: string, fallback?: string) => {
      const known = BY_NAME.get(name)
      const value = known ? values[name] : undefined
      if (isMissing(value)) {
        if (fallback === undefined && known && !known.linksOnly) missing = true
        return encodeURIComponent(fallback ?? '')
      }
      // %20 for a space, never +, which is a literal plus in a path.
      return encodeURIComponent(String(value))
    },
  )
  return missing ? null : link
}
