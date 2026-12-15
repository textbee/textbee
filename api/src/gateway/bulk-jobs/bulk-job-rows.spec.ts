import { ROW_ERRORS, normalizeRecipient, prepareRows } from './bulk-job-rows'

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
