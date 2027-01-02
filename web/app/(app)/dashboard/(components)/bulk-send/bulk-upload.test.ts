import { describe, expect, it } from 'vitest'
import { buildJobRows, chunkRows } from './bulk-upload'

const row = (raw: string, data: Record<string, string>) => ({
  rowNumber: 2,
  raw,
  normalized: raw,
  data,
})

describe('buildJobRows', () => {
  it('sends the phone as typed and only the columns the template uses', () => {
    expect(
      buildJobRows(
        [row('+1 555 010 0123', { name: 'Ada', phone: '+1 555 010 0123', secret: 'x' })],
        'Hi {{ name }} {{ nickname }}',
        ['name', 'phone', 'secret'],
      ),
    ).toEqual([{ phone: '+1 555 010 0123', vars: { name: 'Ada' } }])
  })
})

describe('chunkRows', () => {
  const rows = (count: number, text = '') =>
    Array.from({ length: count }, (_, i) => ({ phone: String(i), vars: { t: text } }))

  it('cuts at 5,000 rows a call', () => {
    expect(chunkRows(rows(12_001)).map((chunk) => chunk.length)).toEqual([5000, 5000, 2001])
  })

  it('cuts sooner when the rows are large', () => {
    const big = rows(10, 'x'.repeat(400_000))
    const chunks = chunkRows(big)
    expect(chunks.map((chunk) => chunk.length)).toEqual([3, 3, 3, 1])
    expect(chunks.flat()).toHaveLength(10)
  })

  it('makes no call for no rows', () => {
    expect(chunkRows([])).toEqual([])
  })
})
