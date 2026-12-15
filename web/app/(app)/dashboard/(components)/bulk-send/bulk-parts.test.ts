import { describe, expect, it } from 'vitest'
import { describeParts, summarizeParts, EMPTY_PARTS } from './bulk-parts'
import type { RecipientRow } from './bulk-csv'

const row = (raw: string, name: string): RecipientRow => ({
  rowNumber: 1,
  raw,
  normalized: raw,
  data: { name },
})

describe('summarizeParts', () => {
  it('counts 1 part for short messages', () => {
    const s = summarizeParts([row('1', 'Ann'), row('2', 'Bo')], 'Hi {{ name }}')
    expect(s).toMatchObject({ recipients: 2, minParts: 1, maxParts: 1, multiPart: 0, totalParts: 2 })
    expect(describeParts(s).warn).toBe(false)
  })

  it('finds long values and the longest message', () => {
    const long = 'x'.repeat(200)
    const s = summarizeParts([row('1', 'Ann'), row('2', long)], 'Hi {{ name }}')
    expect(s.multiPart).toBe(1)
    expect(s.maxParts).toBe(2)
    expect(s.totalParts).toBe(3)
    expect(s.longest?.raw).toBe('2')
    const d = describeParts(s)
    expect(d.warn).toBe(true)
    expect(d.headline).toBe(
      'Messages take 1 to 2 SMS parts. 1 of 2 recipients get more than 1 part. About 3 SMS parts in total.'
    )
  })

  it('flags values that switch the message to Unicode', () => {
    const s = summarizeParts([row('1', 'Ann'), row('2', 'Zoë 😀')], 'Hi {{ name }}')
    expect(s.unicodeFromValues).toBe(1)
    expect(describeParts(s).unicode).toMatch(/Unicode/)
  })

  it('does not blame the values when the template is already Unicode', () => {
    const s = summarizeParts([row('1', 'Ann')], '😀 {{ name }}')
    expect(s.unicodeFromValues).toBe(0)
  })

  it('formats large numbers with separators and handles no rows', () => {
    const rows = Array.from({ length: 1200 }, (_, i) => row(String(i), 'x'.repeat(200)))
    expect(describeParts(summarizeParts(rows, '{{ name }}')).headline).toContain('2,400 SMS parts')
    expect(describeParts(EMPTY_PARTS).headline).toBe('')
  })
})
