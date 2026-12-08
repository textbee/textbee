import {
  contactQueryValues,
  deviceCountries,
  simCountryIso,
  toContactNumber,
} from './contact-number'

describe('toContactNumber', () => {
  it.each([
    [
      'a local number with the SIM country',
      '0912345678',
      'ET',
      '+251912345678',
    ],
    ['an international number', '+251912345678', 'ET', '+251912345678'],
    [
      'an international number on another SIM',
      '+251912345678',
      'US',
      '+251912345678',
    ],
    ['the 00 prefix', '00251912345678', undefined, '+251912345678'],
    [
      'spaces, dashes, brackets and dots',
      '+251 (91) 234-56.78',
      'ET',
      '+251912345678',
    ],
    ['a short code', '8080', 'ET', '8080'],
    ['a short code with a space', '80 80', undefined, '8080'],
    ['a sender name', ' MPESA ', 'ET', 'mpesa'],
    ['a sender name with digits', 'MyBank24', 'ET', 'mybank24'],
    [
      'a local number with no SIM country',
      '0912345678',
      undefined,
      '0912345678',
    ],
    ['a SIM country that is not a country', '0912345678', 'XX', '0912345678'],
    ['a lower case SIM country', '0912345678', 'et', '+251912345678'],
    ['a US 10-digit number with a US SIM', '2015550123', 'US', '+12015550123'],
    [
      'a US 10-digit number written with dashes',
      '201-555-0123',
      'US',
      '+12015550123',
    ],
    ['a number that does not parse', '1234567', 'ET', '1234567'],
    [
      'a long number that does not parse',
      '+999 1234 5678',
      undefined,
      '99912345678',
    ],
  ])('reads %s', (_, raw, country, expected) => {
    expect(toContactNumber(raw, country)).toBe(expected)
  })

  it.each([undefined, null, '', '   ', '+--', 42, { $ne: null }])(
    'stores nothing for %p',
    (raw) => {
      expect(toContactNumber(raw as any, 'ET')).toBeUndefined()
    },
  )
})

describe('simCountryIso', () => {
  const device = {
    simInfo: {
      sims: [
        { subscriptionId: 1, simSlotIndex: 0 },
        { subscriptionId: 2, simSlotIndex: 1, countryIso: 'us' },
        { subscriptionId: 3, simSlotIndex: 2, countryIso: 'et' },
      ],
    },
  }

  it('takes the country the phone reported for the SIM it used', () => {
    expect(
      simCountryIso(device, {
        simUsed: { countryIso: 'ke', subscriptionId: 2 },
      }),
    ).toBe('KE')
  })

  it('finds the used SIM by subscription id, then by slot', () => {
    expect(simCountryIso(device, { simUsed: { subscriptionId: 3 } })).toBe('ET')
    expect(simCountryIso(device, { simUsed: { slotIndex: 2 } })).toBe('ET')
  })

  it('finds the requested SIM of a send', () => {
    expect(simCountryIso(device, { simSubscriptionId: 3 })).toBe('ET')
    expect(simCountryIso(device, { simSlotIndex: 2 })).toBe('ET')
  })

  it('falls back to the first SIM that names a country', () => {
    expect(simCountryIso(device, {})).toBe('US')
    expect(simCountryIso(device, { simSlotIndex: 0 })).toBe('US')
    expect(simCountryIso(device, { simSubscriptionId: 99 })).toBe('US')
  })

  it('is undefined when no SIM names a country', () => {
    expect(
      simCountryIso({ simInfo: { sims: [{ subscriptionId: 1 }] } }),
    ).toBeUndefined()
    expect(simCountryIso({})).toBeUndefined()
    expect(simCountryIso(null)).toBeUndefined()
  })
})

describe('deviceCountries', () => {
  it('lists each SIM country of the devices once, upper case', () => {
    expect(
      deviceCountries([
        { simInfo: { sims: [{ countryIso: 'et' }, { countryIso: 'US' }] } },
        { simInfo: { sims: [{ countryIso: 'ET' }, {}] } },
        {},
        null,
      ]),
    ).toEqual(['ET', 'US'])
  })
})

describe('contactQueryValues', () => {
  it('reads a local number with every SIM country of the account', () => {
    const values = contactQueryValues('0912345678', ['ET', 'US'])
    expect(values).toContain('+251912345678')
    expect(values).toContain('0912345678')
  })

  it('reads a local number with each SIM country by the stored rule', () => {
    const values = contactQueryValues('0912345678', ['ET', 'US'])
    expect(values).toContain('+251912345678')
    expect(values).toContain('0912345678')
  })

  it('matches a possible US number the way it was stored', () => {
    const stored = toContactNumber('5555550123', 'US')
    expect(stored).toBe('+15555550123')
    expect(contactQueryValues('5555550123', ['US'])).toContain(stored)
    expect(contactQueryValues('(555) 555-0123', ['ET', 'US'])).toContain(stored)
  })

  it('reads a US number with a US SIM and finds an Ethiopian one written in full', () => {
    expect(contactQueryValues('2015550123', ['ET', 'US'])).toContain(
      '+12015550123',
    )
    expect(contactQueryValues('+251 91 234 5678', ['US'])).toEqual([
      '+251912345678',
    ])
  })

  it('reads an international number written without its plus', () => {
    expect(contactQueryValues('251912345678', [])).toContain('+251912345678')
  })

  it('guesses a plus-less international number only when it is valid', () => {
    const values = contactQueryValues('5555550123', ['US'])
    expect(values).toContain('+15555550123')
    expect(values).not.toContain('+5555550123')
    expect(contactQueryValues('15555550123', [])).not.toContain('+15555550123')
  })

  it('matches sender names and short codes as stored', () => {
    expect(contactQueryValues('MPESA', ['ET'])).toEqual(['mpesa'])
    expect(contactQueryValues('8080', ['ET', 'US'])).toEqual(['8080'])
  })
})
