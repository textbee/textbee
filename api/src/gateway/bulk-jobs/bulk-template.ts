// Same {{ column }} rules as the dashboard: an unknown or empty variable
// becomes an empty string.
const VARIABLE = /\{\{\s*([^}]+?)\s*\}\}/g

export type TemplateVars = Record<string, string>

// Bounds the work of rendering a template for every row
export const MAX_TEMPLATE_VARIABLES = 100

/** Variable names in a template, in order of first use, each once. */
export function templateVariables(template: string): string[] {
  const found = new Set<string>()
  for (const match of String(template ?? '').matchAll(VARIABLE)) {
    found.add(match[1].trim())
  }
  return [...found]
}

export function renderTemplate(
  template: string,
  vars: TemplateVars | null | undefined,
): string {
  return String(template ?? '').replace(VARIABLE, (_, key: string) => {
    const name = key.trim()
    // Own keys only: {{ constructor }} is not a column
    const value = vars && Object.hasOwn(vars, name) ? vars[name] : undefined
    return value == null ? '' : String(value)
  })
}

/** Template variables that no stored row provides. */
export function unknownVariables(
  template: string,
  seen: string[] | null | undefined,
): string[] {
  const known = new Set(seen ?? [])
  return templateVariables(template).filter((name) => !known.has(name))
}
