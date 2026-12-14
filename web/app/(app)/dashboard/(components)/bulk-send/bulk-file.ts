// Reads an uploaded CSV or Excel file into header columns and rows. No React,
// so it runs in the parse worker and in tests alike.

import Papa from 'papaparse'
import type { CsvRow } from './bulk-csv'

export type FileKind = 'csv' | 'xlsx' | 'xls'

// The most rows one sheet may hold; a bulk send holds at most 100,000
export const MAX_FILE_ROWS = 100_000

export type ParsedSheet = {
  name: string
  columns: string[]
  rows: CsvRow[]
  // Columns with at least one numeric cell. A number can never keep a
  // leading 0 or +.
  numericColumns: string[]
  // Rows the CSV parser could not read cleanly
  problems: { row: number; message: string }[]
}

export type ParsedFile = {
  kind: 'csv' | 'xlsx'
  sheets: ParsedSheet[]
  brokenCharacters: boolean
}

export const FILE_MESSAGES = {
  xls: 'Old Excel files (.xls) are not supported. Save the file as .xlsx or .csv and upload it again.',
  brokenCharacters:
    'Some characters in this file could not be read. Save the file as CSV UTF-8 and upload it again.',
  lostPrefix:
    'Some numbers may have lost a leading 0 or +. Check the preview before you send.',
  unreadableCsv: 'That file could not be read as CSV.',
  unreadableXlsx:
    'That file could not be read as an Excel workbook. Save it again as .xlsx or .csv and upload it again.',
  tooManyRows: `This file has more than ${MAX_FILE_ROWS.toLocaleString('en-US')} rows. Split it into smaller files and upload them one at a time.`,
  tooSlow:
    'Reading the file took too long. Split it into smaller files and upload them one at a time.',
  readerStopped:
    'The file reader stopped. Reload the page and upload the file again, or save it as .csv first.',
}

export class FileReadError extends Error {}

export function fileKind(name: string): FileKind | null {
  const extension = name.toLowerCase().split('.').pop()
  if (extension === 'csv' || extension === 'txt') return 'csv'
  if (extension === 'xlsx') return 'xlsx'
  if (extension === 'xls') return 'xls'
  return null
}

export function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
}

const DELIMITERS = [',', ';', '\t'] as const

/** The delimiter used most often in the header line, outside quotes. */
export function detectDelimiter(text: string): ',' | ';' | '\t' {
  const counts = { ',': 0, ';': 0, '\t': 0 }
  let quoted = false
  for (const char of text) {
    if (char === '"') quoted = !quoted
    else if (!quoted && (char === '\n' || char === '\r')) break
    else if (!quoted && char in counts) counts[char as keyof typeof counts]++
  }
  return DELIMITERS.reduce((best, d) => (counts[d] > counts[best] ? d : best), ',')
}

// A repeated header gets a suffix no other header of the sheet uses:
// "name", "name" becomes "name", "name_1"
export function uniqueNames(names: string[]): string[] {
  const used = new Set(names)
  const first = new Set<string>()
  const suffix = new Map<string, number>()
  return names.map((name) => {
    if (!first.has(name)) {
      first.add(name)
      return name
    }
    let count = suffix.get(name) ?? 0
    let next: string
    do {
      count++
      next = `${name}_${count}`
    } while (used.has(next))
    suffix.set(name, count)
    used.add(next)
    return next
  })
}

export function parseCsvText(text: string): ParsedSheet {
  const clean = stripBom(text)
  const result = Papa.parse<CsvRow>(clean, {
    header: true,
    skipEmptyLines: 'greedy',
    delimiter: detectDelimiter(clean),
    transformHeader: (header) => header.trim(),
  })
  const columns = (result.meta?.fields ?? []).filter(Boolean)
  return {
    name: '',
    columns,
    rows: (result.data ?? []).filter(Boolean),
    numericColumns: [],
    problems: (result.errors ?? []).map((error) => ({
      row: (error.row ?? 0) + 1,
      message: error.message,
    })),
  }
}

const pad = (n: number) => String(n).padStart(2, '0')

/** The text a spreadsheet cell shows, with whole numbers in full digits. */
export function cellText(value: unknown): string {
  if (value == null) return ''
  if (typeof value === 'number') {
    if (Number.isInteger(value)) return BigInt(value).toString()
    return String(value)
  }
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return ''
    const day = `${value.getUTCFullYear()}-${pad(value.getUTCMonth() + 1)}-${pad(value.getUTCDate())}`
    const hasTime =
      value.getUTCHours() + value.getUTCMinutes() + value.getUTCSeconds() > 0
    return hasTime
      ? `${day} ${pad(value.getUTCHours())}:${pad(value.getUTCMinutes())}`
      : day
  }
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE'
  return String(value).trim()
}

/** One sheet of cells to columns and rows. The first non-empty row is the header. */
export function sheetFromCells(name: string, data: unknown[][]): ParsedSheet {
  const filled = data.filter((row) =>
    (row ?? []).some((cell) => cellText(cell) !== '')
  )
  const [header = [], ...body] = filled
  const headerCells = header.map((cell) => cellText(cell))
  const positions = headerCells
    .map((title, index) => ({ title, index }))
    .filter((column) => column.title !== '')
  const columns = uniqueNames(positions.map((column) => column.title))
  const numeric = new Set<string>()

  const rows = body.map((cells) => {
    const row: CsvRow = {}
    positions.forEach(({ index }, i) => {
      const cell = cells[index]
      if (typeof cell === 'number') numeric.add(columns[i])
      row[columns[i]] = cellText(cell)
    })
    return row
  })

  return {
    name,
    columns,
    rows,
    numericColumns: columns.filter((column) => numeric.has(column)),
    problems: [],
  }
}

export async function parseXlsx(buffer: ArrayBuffer): Promise<ParsedSheet[]> {
  // Loaded only when an Excel file is dropped. The single-thread build: this
  // already runs inside the parse worker.
  const { default: readXlsxFile } = await import(
    'read-excel-file/universal-single-thread'
  )
  let sheets: { sheet: string; data: unknown[][] }[]
  try {
    // A byte view: the library refuses an ArrayBuffer made in another realm
    sheets = await readXlsxFile(new Uint8Array(buffer))
  } catch {
    throw new FileReadError(FILE_MESSAGES.unreadableXlsx)
  }
  return sheets.map(({ sheet, data }) => sheetFromCells(sheet, data))
}

export async function parseFile(input: {
  name: string
  buffer: ArrayBuffer
}): Promise<ParsedFile> {
  const file = await parseAnyFile(input)
  if (file.sheets.some((sheet) => sheet.rows.length > MAX_FILE_ROWS)) {
    throw new FileReadError(FILE_MESSAGES.tooManyRows)
  }
  return file
}

async function parseAnyFile(input: {
  name: string
  buffer: ArrayBuffer
}): Promise<ParsedFile> {
  const kind = fileKind(input.name)
  if (kind === 'xls') throw new FileReadError(FILE_MESSAGES.xls)
  if (kind === 'xlsx') {
    return {
      kind,
      sheets: await parseXlsx(input.buffer),
      brokenCharacters: false,
    }
  }
  let text: string
  try {
    text = new TextDecoder('utf-8').decode(input.buffer)
  } catch {
    throw new FileReadError(FILE_MESSAGES.unreadableCsv)
  }
  return {
    kind: 'csv',
    sheets: [parseCsvText(text)],
    brokenCharacters: text.includes('�'),
  }
}

/**
 * True when the phone column may have lost a leading 0 or +: Excel stored the
 * number as a number, or the column mixes numbers with and without one.
 */
export function mayHaveLostPrefix(sheet: ParsedSheet, column: string): boolean {
  if (!column) return false
  if (sheet.numericColumns.includes(column)) return true
  let withPrefix = false
  let withoutPrefix = false
  for (const row of sheet.rows) {
    const value = (row[column] ?? '').trim()
    if (!value) continue
    if (/^[+0]/.test(value)) withPrefix = true
    else if (/^\d/.test(value)) withoutPrefix = true
    if (withPrefix && withoutPrefix) return true
  }
  return false
}
