import { describe, expect, it } from 'vitest'
import Papa from 'papaparse'
import {
  buildRecipientPlan,
  detectRecipientColumn,
  extractTemplateVariables,
  findUnknownVariables,
  formatFileSize,
  formatSendDuration,
  isPlausiblePhone,
  normalizePhone,
  renderTemplate,
  requiredVariables,
  variableDefaults,
} from './bulk-csv'

// Shared with api/src/gateway/bulk-jobs/bulk-template.spec.ts: keep both
// tables the same.
// [template, values, rendered, variables, variables without a default]
const DEFAULT_CASES: Array<
  [string, Record<string, string>, string, string[], string[]]
> = [
  ['Hi {{ name | there }},', {}, 'Hi there,', ['name'], []],
  ['Hi {{ name | there }},', { name: 'Ada' }, 'Hi Ada,', ['name'], []],
  ['Hi {{ name | there }},', { name: '' }, 'Hi there,', ['name'], []],
  ['Hi {{ name | there }},', { name: '  ' }, 'Hi there,', ['name'], []],
  ['Hi {{name|there}},', {}, 'Hi there,', ['name'], []],
  ['Hi {{ name | dear friend }}!', {}, 'Hi dear friend!', ['name'], []],
  ['Hi {{ name }},', { name: '  ' }, 'Hi   ,', ['name'], ['name']],
  ['{{ a | x | y }}', {}, 'x | y', ['a'], []],
  ['{{ a | }}', {}, '', ['a'], ['a']],
  ['{{ a | b } c }}', {}, '{{ a | b } c }}', [], []],
  ['{{ n | x }} and {{ n }}', {}, 'x and ', ['n'], ['n']],
  ['{{ a | b }}{{ c }}', { c: 'C' }, 'bC', ['a', 'c'], ['c']],
  ['{{ | x }}', {}, 'x', [], []],
  ['Hi {{ }}!', {}, 'Hi !', [], []],
  ['{{ | x }}{{ }}{{ a }}', {}, 'x', ['a'], ['a']],
  ['{{ constructor | x }}', {}, 'x', ['constructor'], []],
  ['Hi {{ name | "there" }},', {}, 'Hi there,', ['name'], []],
  ["Hi {{ name | 'there' }},", {}, 'Hi there,', ['name'], []],
  ['Hi {{ name | "there" }},', { name: ' ' }, 'Hi there,', ['name'], []],
  ['Dear{{ title | " sir " }}!', {}, 'Dear sir !', ['title'], []],
  ['{{ name | "" }}', {}, '', ['name'], ['name']],
  ["{{ name | '' }}", { name: 'Ada' }, 'Ada', ['name'], ['name']],
  ['{{ name | "there }}', {}, '"there', ['name'], []],
  ['{{ name | "there\' }}', {}, '"there\'', ['name'], []],
  ['{{ name | " }}', {}, '"', ['name'], []],
  ['{{ name | "a" b" }}', {}, 'a" b', ['name'], []],
]

describe('detectRecipientColumn', () => {
  it('finds the obvious column', () => {
    expect(detectRecipientColumn(['name', 'phone', 'code'])).toBe('phone')
  })

  it('is case and separator insensitive', () => {
    expect(detectRecipientColumn(['Name', 'Phone Number'])).toBe('Phone Number')
    expect(detectRecipientColumn(['name', 'MSISDN'])).toBe('MSISDN')
  })

  it('prefers an exact match over a partial one', () => {
    expect(detectRecipientColumn(['phone_type', 'phone'])).toBe('phone')
  })

  it('falls back to a partial match', () => {
    expect(detectRecipientColumn(['customer_mobile_no'])).toBe(
      'customer_mobile_no'
    )
  })

  it('returns undefined when nothing looks like a phone column', () => {
    expect(detectRecipientColumn(['name', 'city', 'total'])).toBeUndefined()
  })

  it('does not let short hints claim unrelated columns', () => {
    // "to" must not match "total", "tel" must not match "hotel".
    expect(detectRecipientColumn(['total', 'hotel', 'country'])).toBeUndefined()
    // But an exact "to" column is still a valid recipient column.
    expect(detectRecipientColumn(['to', 'body'])).toBe('to')
  })

  it('does not take an order or invoice number for a phone', () => {
    // Short codes are valid recipients, so short ids would pass as valid.
    expect(detectRecipientColumn(['order_number', 'name'])).toBeUndefined()
    expect(detectRecipientColumn(['invoice number', 'phone number'])).toBe('phone number')
  })
})

describe('normalizePhone', () => {
  it('strips formatting but keeps a leading plus', () => {
    expect(normalizePhone('+1 (415) 555-0101')).toBe('+14155550101')
    expect(normalizePhone(' 415.555.0101 ')).toBe('4155550101')
  })
})

describe('isPlausiblePhone', () => {
  it('accepts common formats', () => {
    expect(isPlausiblePhone('+14155550101')).toBe(true)
    expect(isPlausiblePhone('+1 (415) 555-0101')).toBe(true)
    expect(isPlausiblePhone('0911000001')).toBe(true)
  })

  it('accepts short codes', () => {
    expect(isPlausiblePhone('605')).toBe(true)
    expect(isPlausiblePhone('12345')).toBe(true)
  })

  it('accepts the longest E.164 number', () => {
    expect(isPlausiblePhone('+123456789012345')).toBe(true)
  })

  it('rejects text, empties and impossible lengths', () => {
    expect(isPlausiblePhone('not a number')).toBe(false)
    expect(isPlausiblePhone('')).toBe(false)
    expect(isPlausiblePhone('12')).toBe(false)
    expect(isPlausiblePhone('MYBANK')).toBe(false)
    expect(isPlausiblePhone('1234567890123456789')).toBe(false)
  })
})

describe('buildRecipientPlan', () => {
  const rows = [
    { name: 'Alice', phone: '+14155550101' },
    { name: 'Blank', phone: '' },
    { name: 'Bob', phone: '+16475550187' },
    { name: 'Junk', phone: 'call me' },
    // Same number as Alice in a different format.
    { name: 'Alice again', phone: '+1 (415) 555-0101' },
  ]

  it('keeps only rows that can actually receive a message', () => {
    const plan = buildRecipientPlan(rows, 'phone')

    expect(plan.valid.map((r) => r.raw)).toEqual([
      '+14155550101',
      '+16475550187',
    ])
    expect(plan.counts).toEqual({
      total: 5,
      valid: 2,
      empty: 1,
      invalid: 1,
      duplicate: 1,
    })
  })

  it('explains every exclusion against the user spreadsheet row number', () => {
    const plan = buildRecipientPlan(rows, 'phone')

    // Header is row 1, so the blank row is row 3 in the file.
    expect(plan.excluded).toEqual([
      { rowNumber: 3, raw: '', reason: 'empty' },
      { rowNumber: 5, raw: 'call me', reason: 'invalid' },
      { rowNumber: 6, raw: '+1 (415) 555-0101', reason: 'duplicate' },
    ])
  })

  it('detects duplicates across differing formats', () => {
    const plan = buildRecipientPlan(
      [{ phone: '4155550101' }, { phone: '415-555-0101' }],
      'phone'
    )
    expect(plan.counts.valid).toBe(1)
    expect(plan.counts.duplicate).toBe(1)
  })

  it('carries the full row so templates can use other columns', () => {
    const plan = buildRecipientPlan(rows, 'phone')
    expect(plan.valid[0].data.name).toBe('Alice')
  })
})

describe('templates', () => {
  it('extracts variables regardless of spacing', () => {
    expect(
      extractTemplateVariables('Hi {{name}}, order {{ order_id }} confirmed')
    ).toEqual(['name', 'order_id'])
  })

  it('deduplicates repeated variables', () => {
    expect(extractTemplateVariables('{{ a }} and {{a}}')).toEqual(['a'])
  })

  it('flags variables the CSV cannot fill', () => {
    expect(
      findUnknownVariables('Hi {{ name }}, {{ nickname }}', ['name', 'phone'])
    ).toEqual(['nickname'])
  })

  it('renders a row', () => {
    expect(
      renderTemplate('Hi {{ name }}, your order {{ order_id }} is confirmed.', {
        name: 'Alice',
        order_id: 'ORD-1042',
      })
    ).toBe('Hi Alice, your order ORD-1042 is confirmed.')
  })

  it('renders unknown or missing placeholders as empty', () => {
    expect(renderTemplate('Hi {{ nickname }}!', { name: 'Alice' })).toBe('Hi !')
    expect(renderTemplate('Hi {{ constructor }}{{ toString }}!', {})).toBe('Hi !')
  })
})

describe('template default values', () => {
  it.each(DEFAULT_CASES)(
    'renders %j with %j',
    (template, values, rendered, variables, required) => {
      expect(renderTemplate(template, values)).toBe(rendered)
      expect(extractTemplateVariables(template)).toEqual(variables)
      expect(requiredVariables(template)).toEqual(required)
    }
  )

  it('never reports a variable with a default as unknown', () => {
    expect(findUnknownVariables('{{ name | there }} {{ order }}', [])).toEqual([
      'order',
    ])
  })

  it('reads a long blank value once, however often it is used', () => {
    // A blank 9,000-character value must cost about as much as a short one.
    // A ratio, not a time limit, so a busy machine does not fail it.
    const template = '{{a|x}}'.repeat(1285)
    const time = (row: Record<string, string>) => {
      const started = performance.now()
      for (let i = 0; i < 20; i++) renderTemplate(template, row)
      return performance.now() - started
    }
    time({ a: 'y' })
    const short = time({ a: 'y' })
    const blank = time({ a: ' '.repeat(9000) })
    expect(blank).toBeLessThan(short * 4 + 20)
    expect(renderTemplate(template, { a: ' '.repeat(9000) })).toBe('x'.repeat(1285))
  })

  it('gives the first default of each variable', () => {
    expect(
      variableDefaults('{{ a | x }} {{ a | y }} {{ b }} {{ constructor | z }}')
    ).toEqual({ a: 'x', constructor: 'z' })
  })
})

describe('formatFileSize', () => {
  it('never shows raw bytes for large sizes', () => {
    expect(formatFileSize(1024 * 1024)).toBe('1 MB')
    expect(formatFileSize(512 * 1024)).toBe('512 KB')
    expect(formatFileSize(900)).toBe('900 B')
  })
})

// The upload step reads its column list straight from papaparse. These pin the
// specific parser behaviour that made reading keys off the first data row
// wrong, so a future refactor back to Object.keys(data[0]) fails here.
describe('csv column extraction', () => {
  const csv = 'name,phone,city\nAlice\nBob,+14155550101,Denver'

  it('meta.fields keeps every header even when the first row is short', () => {
    const parsed = Papa.parse<Record<string, string>>(csv, {
      header: true,
      skipEmptyLines: true,
    })

    expect(parsed.meta.fields).toEqual(['name', 'phone', 'city'])
  })

  it('the first data row does not list every header', () => {
    const parsed = Papa.parse<Record<string, string>>(csv, {
      header: true,
      skipEmptyLines: true,
    })

    // This is the bug: papaparse only assigns keys for values present in the
    // row, so a short first row silently hides real columns from the mapping
    // dropdown and the phone column becomes unselectable.
    expect(Object.keys(parsed.data[0])).toEqual(['name'])
    expect(Object.keys(parsed.data[0])).not.toContain('phone')
  })

  it('still detects the phone column from the full header list', () => {
    const parsed = Papa.parse<Record<string, string>>(csv, {
      header: true,
      skipEmptyLines: true,
    })

    expect(detectRecipientColumn(parsed.meta.fields ?? [])).toBe('phone')
    // Whereas the short first row offers nothing to detect.
    expect(detectRecipientColumn(Object.keys(parsed.data[0]))).toBeUndefined()
  })
})

describe('formatSendDuration', () => {
  // The phone paces sends, so the review step quotes the batch in time. These
  // are the boundaries where the unit changes.
  it('reports sub-minute sends without a number', () => {
    expect(formatSendDuration(20_000)).toBe('under a minute')
    // Just under the boundary. Rounding before comparing called this 1 minute.
    expect(formatSendDuration(59_999)).toBe('under a minute')
  })

  it('reports minutes up to the 90 minute boundary', () => {
    expect(formatSendDuration(60_000)).toBe('about 1 minute')
    expect(formatSendDuration(5 * 60_000)).toBe('about 5 minutes')
    expect(formatSendDuration(89 * 60_000)).toBe('about 89 minutes')
  })

  it('switches to hours past 90 minutes', () => {
    // Just under the boundary, so still minutes.
    expect(formatSendDuration(89 * 60_000 + 59_999)).toBe('about 90 minutes')
    expect(formatSendDuration(90 * 60_000)).toBe('about 1.5 hours')
    // 2500 recipients at the default 5 second pacing, the case this exists for
    expect(formatSendDuration(2_500 * 5 * 1000)).toBe('about 3.5 hours')
  })

  it('switches to days past 24 hours', () => {
    expect(formatSendDuration(30 * 3_600_000)).toBe('about 1.3 days')
  })
})

describe('template variable scan', () => {
  // The regex the scan replaced, kept here to check both agree
  const OLD = /\{\{\s*([^}]+?)\s*\}\}/g
  const oldRender = (t: string, row: Record<string, string>) =>
    t.replace(OLD, (_, key: string) => row[key.trim()] ?? '')

  it.each([
    'Hi {{ name }}!',
    '{{name}}{{ name }}',
    '{{}} {{ }} {{ name }',
    '{{{ name }}}',
    '{{ a } b }} {{ c }}',
    '{ {{x}} }} {{',
  ])('renders %j as the old pattern did', (template) => {
    const row = { name: 'Ada', c: 'C', x: 'X', '{ name': 'B', a: 'A' }
    expect(renderTemplate(template, row)).toBe(oldRender(template, row))
  })

  it('scans a 9,000-byte template of braces and spaces quickly', () => {
    const started = Date.now()
    extractTemplateVariables('{{' + ' '.repeat(8998))
    renderTemplate('{{ '.repeat(3000), {})
    expect(Date.now() - started).toBeLessThan(100)
  })
})
