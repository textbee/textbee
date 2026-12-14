// Same {{ column }} rules as the dashboard: an unknown or empty variable
// becomes an empty string.
const VARIABLE = /\{\{\s*([^}]+?)\s*\}\}/g

export type TemplateVars = Record<string, string>

/** Variable names in a template, in order of first use, each once. */
export function templateVariables(template: string): string[] {
  const found: string[] = []
  for (const match of String(template ?? '').matchAll(VARIABLE)) {
    const name = match[1].trim()
    if (!found.includes(name)) found.push(name)
  }
  return found
}

export function renderTemplate(
  template: string,
  vars: TemplateVars | null | undefined,
): string {
  return String(template ?? '').replace(VARIABLE, (_, key: string) => {
    const value = vars?.[key.trim()]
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
