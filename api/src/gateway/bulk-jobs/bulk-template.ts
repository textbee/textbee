// Same {{ column }} rules as the dashboard: an unknown or empty variable
// becomes an empty string.

/**
 * Each {{ name }} in a template, in order, as [start, end, name]. A linear
 * scan: a regex for this can backtrack for a long time on runs of braces or
 * spaces. Matches what /\{\{\s*([^}]+?)\s*\}\}/g matched.
 */
function findVariables(template: string): Array<[number, number, string]> {
  const found: Array<[number, number, string]> = []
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
      found.push([open, close + 2, template.slice(open + 2, close).trim()])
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
  fill: (name: string) => string,
  maxLength = Infinity,
) {
  let out = ''
  let at = 0
  for (const [start, end, name] of findVariables(template)) {
    out += template.slice(at, start) + fill(name)
    at = end
    if (out.length > maxLength) return out.slice(0, maxLength + 1)
  }
  out += template.slice(at)
  return out.length > maxLength ? out.slice(0, maxLength + 1) : out
}

export type TemplateVars = Record<string, string>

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
  for (const [start, end, name] of findVariables(text)) {
    const value = vars && Object.hasOwn(vars, name) ? vars[name] : undefined
    length += (value == null ? 0 : String(value).length) - (end - start)
  }
  return length
}

/** Variable names in a template, in order of first use, each once. */
export function templateVariables(template: string): string[] {
  const found = new Set<string>()
  for (const [, , name] of findVariables(String(template ?? ''))) {
    found.add(name)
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
  return fillVariables(
    String(template ?? ''),
    (name) => {
      // Own keys only: {{ constructor }} is not a column
      const value = vars && Object.hasOwn(vars, name) ? vars[name] : undefined
      return value == null ? '' : String(value)
    },
    maxLength,
  )
}

/** Template variables that no stored row provides. */
export function unknownVariables(
  template: string,
  seen: string[] | null | undefined,
): string[] {
  const known = new Set(seen ?? [])
  return templateVariables(template).filter((name) => !known.has(name))
}
