import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  FILE_MESSAGES,
  MAX_FILE_ROWS,
  cellText,
  detectDelimiter,
  fileKind,
  mayHaveLostPrefix,
  parseCsvText,
  parseFile,
  sheetFromCells,
} from './bulk-file'

const encode = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer

const fixture = () => {
  const file = readFileSync(path.resolve(__dirname, '../../../../../test/files/bulk-two-sheets.xlsx'))
  return file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer
}

describe('fileKind', () => {
  it.each([
    ['list.csv', 'csv'],
    ['LIST.XLSX', 'xlsx'],
    ['old.xls', 'xls'],
    ['notes.pdf', null],
  ])('%s is %s', (name, kind) => {
    expect(fileKind(name)).toBe(kind)
  })
})

describe('CSV text', () => {
  it('drops the UTF-8 byte order mark from the first header', () => {
    const sheet = parseCsvText('﻿name,phone\nAda,+15550100123')
    expect(sheet.columns).toEqual(['name', 'phone'])
    expect(sheet.rows[0]).toEqual({ name: 'Ada', phone: '+15550100123' })
  })

  it.each([
    ['name;phone;total\nAda;+15550100123;1,50', ';'],
    ['name\tphone\nAda\t+15550100123', '\t'],
    ['name,phone\nAda,+15550100123', ','],
    // A comma inside a quoted header does not count
    ['"last, first";phone\n"Lovelace, Ada";+15550100123', ';'],
  ])('finds the delimiter of %j', (text, delimiter) => {
    expect(detectDelimiter(text)).toBe(delimiter)
  })

  it('reads a semicolon file into the right columns', () => {
    const sheet = parseCsvText('name;phone;total\nAda;+15550100123;1,50')
    expect(sheet.rows).toEqual([{ name: 'Ada', phone: '+15550100123', total: '1,50' }])
  })

  it('skips blank lines', () => {
    expect(parseCsvText('name,phone\n\nAda,1\n  \n').rows).toHaveLength(1)
  })

  it('reports characters the file could not decode', async () => {
    // "Jos\xe9" in Windows-1252 is not valid UTF-8
    const bytes = new Uint8Array([...new TextEncoder().encode('name\nJos'), 0xe9])
    const parsed = await parseFile({ name: 'a.csv', buffer: bytes.buffer })
    expect(parsed.brokenCharacters).toBe(true)
    expect(FILE_MESSAGES.brokenCharacters).toBe(
      'Some characters in this file could not be read. Save the file as CSV UTF-8 and upload it again.',
    )

    const clean = await parseFile({ name: 'a.csv', buffer: encode('name\nJosé') })
    expect(clean.brokenCharacters).toBe(false)
  })

  it('refuses an old Excel file with its own message', async () => {
    await expect(parseFile({ name: 'old.xls', buffer: encode('x') })).rejects.toThrow(
      'Old Excel files (.xls) are not supported. Save the file as .xlsx or .csv and upload it again.',
    )
  })
})

describe('cellText', () => {
  it.each([
    [15550100123, '15550100123'],
    [2348012345678, '2348012345678'],
    [1e21, '1000000000000000000000'],
    [49.99, '49.99'],
    [new Date(Date.UTC(2026, 0, 15)), '2026-01-15'],
    [new Date(Date.UTC(2026, 0, 15, 9, 30)), '2026-01-15 09:30'],
    [true, 'TRUE'],
    [null, ''],
    ['  Ada ', 'Ada'],
  ])('%j reads as %j', (value, text) => {
    expect(cellText(value)).toBe(text)
  })
})

describe('CSV headers', () => {
  it('keeps every column when a repeated header clashes with another', () => {
    const sheet = parseCsvText('phone,phone,phone_1\n+15550100121,+15550100122,+15550100123')
    expect(new Set(sheet.columns).size).toBe(3)
    expect(Object.values(sheet.rows[0]).sort()).toEqual([
      '+15550100121',
      '+15550100122',
      '+15550100123',
    ])
  })
})

describe('sheetFromCells', () => {
  it('takes the first filled row as the header and drops empty rows', () => {
    const sheet = sheetFromCells('S', [
      [null, null],
      ['name', 'phone', null, 'name'],
      [null, null, null, null],
      ['Ada', 15550100123, 'x', 'Lovelace'],
    ])
    expect(sheet.columns).toEqual(['name', 'phone', 'name_1'])
    expect(sheet.rows).toEqual([{ name: 'Ada', phone: '15550100123', name_1: 'Lovelace' }])
    expect(sheet.numericColumns).toEqual(['phone'])
  })

  it('gives a repeated header a name no other header uses', () => {
    const sheet = sheetFromCells('S', [
      ['phone', 'phone', 'phone_1'],
      ['+15550100121', '+15550100122', '+15550100123'],
    ])
    expect(sheet.columns).toEqual(['phone', 'phone_2', 'phone_1'])
    expect(sheet.rows).toEqual([
      { phone: '+15550100121', phone_2: '+15550100122', phone_1: '+15550100123' },
    ])
  })
})

describe('Excel workbook', () => {
  it('reads every sheet with numbers in full and dates as days', async () => {
    const parsed = await parseFile({ name: 'list.xlsx', buffer: fixture() })

    expect(parsed.kind).toBe('xlsx')
    expect(parsed.sheets.map((sheet) => sheet.name)).toEqual(['Customers', 'Notes', 'Empty'])
    const [customers, notes, empty] = parsed.sheets
    expect(customers.columns).toEqual(['name', 'phone', 'joined', 'note'])
    expect(customers.rows).toEqual([
      { name: 'Ada', phone: '15550100123', joined: '2026-01-15', note: 'VIP' },
      { name: 'Bo', phone: '+15550100124', joined: '', note: '' },
      { name: 'Cy', phone: '2348012345678', joined: '', note: 'second' },
    ])
    expect(customers.numericColumns).toEqual(['phone'])
    expect(notes.rows).toEqual([{ title: 'hello' }])
    expect(empty.rows).toEqual([])
  })

  it('says when the file is not a workbook', async () => {
    await expect(parseFile({ name: 'list.xlsx', buffer: encode('not a zip') })).rejects.toThrow(
      FILE_MESSAGES.unreadableXlsx,
    )
  })
})

describe('mayHaveLostPrefix', () => {
  const sheet = (values: string[], numeric = false) => ({
    name: '',
    columns: ['phone'],
    rows: values.map((phone) => ({ phone })),
    numericColumns: numeric ? ['phone'] : [],
    problems: [],
  })

  it('warns for a phone column Excel stored as numbers', () => {
    expect(mayHaveLostPrefix(sheet(['15550100123'], true), 'phone')).toBe(true)
  })

  it('warns when some numbers start with 0 or + and others do not', () => {
    expect(mayHaveLostPrefix(sheet(['+15550100123', '15550100124']), 'phone')).toBe(true)
    expect(mayHaveLostPrefix(sheet(['0712345678', '712345679']), 'phone')).toBe(true)
  })

  it('stays quiet for a consistent text column', () => {
    expect(mayHaveLostPrefix(sheet(['+15550100123', '+15550100124', '']), 'phone')).toBe(false)
    expect(mayHaveLostPrefix(sheet(['5550100123', '5550100124']), 'phone')).toBe(false)
    expect(FILE_MESSAGES.lostPrefix).toBe(
      'Some numbers may have lost a leading 0 or +. Check the preview before you send.',
    )
  })
})

describe('row cap', () => {
  it('refuses a file with more rows than one bulk send holds', async () => {
    const lines = ['phone', ...Array.from({ length: MAX_FILE_ROWS + 1 }, () => '+15550100123')]
    await expect(parseFile({ name: 'big.csv', buffer: encode(lines.join('\n')) })).rejects.toThrow(
      FILE_MESSAGES.tooManyRows
    )
  })
})
