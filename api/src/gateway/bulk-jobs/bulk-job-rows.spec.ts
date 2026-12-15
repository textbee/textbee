import {
  ROW_ERRORS,
  missingValuesReason,
  normalizeRecipient,
  prepareRows,
  rowVarsError,
} from './bulk-job-rows'

describe('rowVarsError', () => {
  const used = ['a', 'b']

  it('accepts text, numbers, true or false, and empty values', () => {
    expect(
      rowVarsError(
        [{ phone: '1', vars: { a: 'x', b: 2 } }, { phone: '2' }],
        used,
      ),
    ).toBeUndefined()
    expect(rowVarsError([{ vars: { a: true, b: null } }], used)).toBeUndefined()
  })

  it('names the row and column of a value too long for one message', () => {
    expect(
      rowVarsError(
        [
          { phone: '1', vars: { a: 'ok' } },
          { phone: '2', vars: { a: 'x'.repeat(1_600_000) } },
        ],
        used,
      ),
    ).toBe(
      'rows[1].vars.a is longer than 9000 bytes, the limit for one message',
    )
    // Under 9000 characters, over 9000 bytes
    expect(
      rowVarsError([{ vars: { b: '\u00e9'.repeat(4600) } }], used),
    ).toContain('rows[0].vars.b is longer')
  })

  it('refuses an object as a used value', () => {
    expect(rowVarsError([{ vars: { a: { b: 1 } } }], used)).toBe(
      'rows[0].vars.a must be text, a number, or true or false',
    )
  })

  it('does not read columns the template does not use', () => {
    const wide = Object.fromEntries(
      Array.from({ length: 500 }, (_, i) => [`c${i}`, 'x']),
    )
    expect(
      rowVarsError(
        [
          { vars: { a: 'ok', note: 'x'.repeat(100_000), meta: { deep: 1 } } },
          { vars: wide },
        ],
        used,
      ),
    ).toBeUndefined()
  })

  it('refuses vars that are not an object', () => {
    for (const vars of ['Ada', ['a'], 3]) {
      expect(rowVarsError([{ vars }], used)).toBe(
        'rows[0].vars must be an object of column names and values',
      )
    }
  })
})

describe('normalizeRecipient', () => {
  it.each([
    ['+1 (555) 010-0123', '+15550100123'],
    ['555.010.0123', '5550100123'],
    ['  0712 345 678 ', '0712345678'],
    ['12345', '12345'],
    [15550100123, '15550100123'],
  ])('%j becomes %s', (raw, normalized) => {
    expect(normalizeRecipient(raw)).toBe(normalized)
  })

  it.each([
    ['call me'],
    ['12'],
    ['+1234567890123456'],
    ['MYBANK'],
    [''],
    [null],
    [{}],
  ])('refuses %j', (raw) => {
    expect(normalizeRecipient(raw)).toBeUndefined()
  })

  it('prints a large numeric cell in full, never as an exponent', () => {
    expect(normalizeRecipient(2348012345678)).toBe('2348012345678')
  })
})

describe('prepareRows', () => {
  it('marks a row with a missing value invalid with strict on', () => {
    const template = 'Hi {{ name }}, {{ order }} {{ city | here }}'
    const rows = [
      { phone: '+15550100001', vars: { name: 'Ada', order: 'A1' } },
      { phone: '+15550100002', vars: { name: ' ', order: 'A2' } },
      { phone: '+15550100003', vars: { name: 'Bo' } },
      { phone: '+15550100004' },
    ]
    const strict = prepareRows(rows, { template, strict: true })
    expect(strict.rows.map((row) => row.index)).toEqual([0])
    expect(strict.invalid).toEqual([
      { index: 1, reason: 'No value for name' },
      { index: 2, reason: 'No value for order' },
      { index: 3, reason: missingValuesReason(['name', 'order']) },
    ])
    expect(missingValuesReason(['name', 'order'])).toBe(
      'No value for name, order',
    )
    // A column counts as seen only from a row that passed
    expect(
      prepareRows([{ phone: '+15550100002', vars: { name: '' } }], {
        template,
        strict: true,
      }).seenVariables,
    ).toEqual([])
    // Off by default: the same rows are sent with empty text
    expect(prepareRows(rows, { template }).rows).toHaveLength(4)
  })

  const template = 'Hi {{ name }}'

  it('keeps valid rows with only the template variables', () => {
    const result = prepareRows(
      [{ phone: '+1 555 010 0123', vars: { name: 'Ada', secret: 'x' } }],
      { template },
    )
    expect(result.rows).toEqual([
      {
        index: 0,
        phone: '+15550100123',
        contactNumber: '+15550100123',
        vars: { name: 'Ada' },
      },
    ])
    expect(result.seenVariables).toEqual(['name'])
  })

  it('reports each invalid row with its index and reason', () => {
    const result = prepareRows(
      [
        { phone: '' },
        { phone: 'call me' },
        { phone: '+15550100123', vars: { name: 'Ada' } },
      ],
      { template },
    )
    expect(result.invalid).toEqual([
      { index: 0, reason: ROW_ERRORS.emptyPhone },
      { index: 1, reason: ROW_ERRORS.notAPhone },
    ])
    expect(result.rows).toHaveLength(1)
  })

  it('refuses, without building it, a message of many long variables', () => {
    const template = '{{a}}'.repeat(320)
    const result = prepareRows(
      [{ phone: '+15550100123', vars: { a: 'x'.repeat(8000) } }],
      { template },
    )
    expect(result.invalid).toEqual([
      { index: 0, reason: ROW_ERRORS.messageTooLong },
    ])
  })

  it('refuses a row whose message is empty or too long', () => {
    const result = prepareRows(
      [
        { phone: '+15550100123', vars: { body: '   ' } },
        { phone: '+15550100124', vars: { body: 'x'.repeat(9001) } },
      ],
      { template: '{{ body }}' },
    )
    expect(result.invalid.map((row) => row.reason)).toEqual([
      ROW_ERRORS.emptyMessage,
      ROW_ERRORS.messageTooLong,
    ])
  })

  it('counts a number written two ways as one duplicate', () => {
    const result = prepareRows(
      [
        { phone: '+1 555 010 0123', vars: { name: 'A' } },
        { phone: '+15550100123', vars: { name: 'B' } },
      ],
      { template },
    )
    expect(result.rows).toHaveLength(1)
    expect(result.duplicates).toBe(1)
  })

  it('matches a local number to its international form with the SIM country', () => {
    const result = prepareRows(
      [
        { phone: '(201) 555-0123', vars: { name: 'A' } },
        { phone: '+1 201 555 0123', vars: { name: 'B' } },
      ],
      { template, countryIso: 'us' },
    )
    expect(result.rows).toHaveLength(1)
    // The number is sent as typed, in clean form
    expect(result.rows[0].phone).toBe('2015550123')
    expect(result.duplicates).toBe(1)
  })

  it('stores numbers and booleans in vars as text', () => {
    const result = prepareRows(
      [{ phone: '+15550100123', vars: { name: 42 } }],
      { template },
    )
    expect(result.rows[0].vars).toEqual({ name: '42' })
  })
})
