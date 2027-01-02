// Same {{ column }} rules as the dashboard: an unknown or empty variable
// becomes an empty string. {{ name | text }} uses text in its place.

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
  if (
    text.length >= 2 &&
    (quote === '"' || quote === "'") &&
    text[text.length - 1] === quote
  ) {
    text = text.slice(1, -1)
  }
  return text === '' ? undefined : text
}

/**
 * Each {{ name }} in a template, in order. A linear scan: a regex for this
 * can backtrack for a long time on runs of braces or spaces. Matches what
 * /\{\{\s*([^}]+?)\s*\}\}/g matched. In {{ name | text }}, the name ends
 * at the first |, trimmed, and the default is the rest (see defaultText).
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
          : [
              open,
              close + 2,
              inner.slice(0, bar).trim(),
              defaultText(inner.slice(bar + 1)),
            ],
      )
      from = close + 2
    }
  }
  return found
}

/**
 * Replaces each variable with what fill returns for its name. With
 * maxLength, stops once the text is longer and returns the first
 * maxLength + 1 characters.
 */
function fillVariables(
  template: string,
  fill: (name: string, fallback: string | undefined) => string,
  maxLength = Infinity,
) {
  let out = ''
  let at = 0
  for (const [start, end, name, fallback] of findVariables(template)) {
    out += template.slice(at, start) + fill(name, fallback)
    at = end
    if (out.length > maxLength) return out.slice(0, maxLength + 1)
  }
  out += template.slice(at)
  return out.length > maxLength ? out.slice(0, maxLength + 1) : out
}

export type TemplateVars = Record<string, string>

/**
 * Reads the text for each variable. Own keys only: {{ constructor }} is not
 * a column. A default takes the place of a missing, empty or blank value.
 * Each name is read and checked for blankness once, so a long value used
 * many times costs its length once.
 */
function valueReader(vars: TemplateVars | null | undefined) {
  const cache = new Map<string, { text: string; blank: boolean }>()
  return (name: string, fallback?: string): string => {
    let entry = cache.get(name)
    if (!entry) {
      const value = vars && Object.hasOwn(vars, name) ? vars[name] : undefined
      const text = value == null ? '' : String(value)
      entry = { text, blank: !text.trim() }
      cache.set(name, entry)
    }
    return fallback !== undefined && entry.blank ? fallback : entry.text
  }
}

// Bounds the work of rendering a template for every row
export const MAX_TEMPLATE_VARIABLES = 100

/**
 * The length of the rendered template, in characters, without building it:
 * the text outside the variables plus each value's length per use.
 */
export function renderedLength(
  template: string,
  vars: TemplateVars | null | undefined,
): number {
  const text = String(template ?? '')
  let length = text.length
  const valueOf = valueReader(vars)
  for (const [start, end, name, fallback] of findVariables(text)) {
    length += valueOf(name, fallback).length - (end - start)
  }
  return length
}

/**
 * Variable names in a template, in order of first use, each once. An empty
 * name, as in {{ }} or {{ | x }}, takes no value and is left out.
 */
export function templateVariables(template: string): string[] {
  const found = new Set<string>()
  for (const [, , name] of findVariables(String(template ?? ''))) {
    if (name) found.add(name)
  }
  return [...found]
}

/**
 * The template with each variable filled in. With maxLength, the work stops
 * once the text is longer than maxLength characters: the result is then
 * cut to maxLength + 1 characters, so a caller sees it is too long.
 */
export function renderTemplate(
  template: string,
  vars: TemplateVars | null | undefined,
  maxLength?: number,
): string {
  return fillVariables(String(template ?? ''), valueReader(vars), maxLength)
}

/**
 * Variable names with no default in at least one use, in order of first
 * use, each once. Only these can render as empty text.
 */
export function requiredVariables(template: string): string[] {
  const found = new Set<string>()
  for (const [, , name, fallback] of findVariables(String(template ?? ''))) {
    if (name && fallback === undefined) found.add(name)
  }
  return [...found]
}

/** The names in required with no value, or an empty or blank one. */
export function missingVariables(
  required: string[],
  vars: TemplateVars | null | undefined,
): string[] {
  const valueOf = valueReader(vars)
  return required.filter((name) => !valueOf(name).trim())
}

/** Template variables without a default that no stored row provides. */
export function unknownVariables(
  template: string,
  seen: string[] | null | undefined,
): string[] {
  const known = new Set(seen ?? [])
  return requiredVariables(template).filter((name) => !known.has(name))
}
