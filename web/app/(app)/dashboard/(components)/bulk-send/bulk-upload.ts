// How a recipient list is cut into calls to POST /gateway/bulk-jobs/:id/rows

import { extractTemplateVariables, type RecipientRow } from './bulk-csv'

export type JobRow = { phone: string; vars: Record<string, string> }

export const MAX_ROWS_PER_CALL = 5000
// The API takes JSON bodies up to 2 MB
export const MAX_BYTES_PER_CALL = 1_500_000

/** One row a call: the phone as typed and only the columns the template uses. */
export function buildJobRows(
  valid: RecipientRow[],
  template: string,
  columns: string[]
): JobRow[] {
  const used = extractTemplateVariables(template).filter((name) =>
    columns.includes(name)
  )
  return valid.map((row) => {
    const vars: Record<string, string> = {}
    for (const name of used) vars[name] = row.data[name] ?? ''
    return { phone: row.raw, vars }
  })
}

/** Calls of at most 5,000 rows and about 1.5 MB each. */
export function chunkRows(
  rows: JobRow[],
  maxRows = MAX_ROWS_PER_CALL,
  maxBytes = MAX_BYTES_PER_CALL
): JobRow[][] {
  const chunks: JobRow[][] = []
  let current: JobRow[] = []
  let bytes = 0
  for (const row of rows) {
    const size = new TextEncoder().encode(JSON.stringify(row)).length + 1
    if (current.length > 0 && (current.length >= maxRows || bytes + size > maxBytes)) {
      chunks.push(current)
      current = []
      bytes = 0
    }
    current.push(row)
    bytes += size
  }
  if (current.length > 0) chunks.push(current)
  return chunks
}
