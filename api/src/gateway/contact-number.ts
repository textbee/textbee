import {
  CountryCode,
  isSupportedCountry,
  parsePhoneNumberFromString,
} from 'libphonenumber-js/min'

const LETTER = /\p{L}/u
const SEPARATORS = /[\s\-().]/g
const SHORT_CODE = /^\d{3,6}$/

type SimLike = {
  subscriptionId?: number | null
  simSlotIndex?: number | null
  countryIso?: string | null
}

type DeviceLike = {
  simInfo?: { sims?: SimLike[] | null } | null
} | null

type SimChoice = {
  simUsed?: {
    subscriptionId?: number | null
    slotIndex?: number | null
    countryIso?: string | null
  } | null
  simSubscriptionId?: number | null
  simSlotIndex?: number | null
}

function countryCode(countryIso?: string | null): CountryCode | undefined {
  if (typeof countryIso !== 'string') return undefined
  const upper = countryIso.trim().toUpperCase()
  return upper && isSupportedCountry(upper) ? (upper as CountryCode) : undefined
}

function parsed(text: string, country?: CountryCode): string | undefined {
  try {
    const number = parsePhoneNumberFromString(text, country)
    return number && (number.isValid() || number.isPossible())
      ? number.number
      : undefined
  } catch {
    return undefined
  }
}

// Longest contact a lookup accepts: an email address sender (RFC 5321) is
// the longest form a stored contactNumber takes
export const CONTACT_MAX_LENGTH = 320

/**
 * The other party's number in one standard form, so the same person matches
 * however the number was written. Sender names are lowercased, short codes
 * keep their digits, numbers become E.164 when they parse, else digits only.
 * Undefined when nothing is left to store.
 */
export function toContactNumber(
  raw: unknown,
  countryIso?: string | null,
): string | undefined {
  if (typeof raw !== 'string') return undefined
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  if (LETTER.test(trimmed)) return trimmed.toLowerCase()

  const compact = trimmed.replace(SEPARATORS, '')
  if (SHORT_CODE.test(compact)) return compact

  const digits = compact.replace(/\D/g, '')
  if (!digits) return undefined

  const international = compact.startsWith('+') || compact.startsWith('00')
  const standard = international
    ? parsed(`+${compact.replace(/^(\+|00)/, '').replace(/\D/g, '')}`)
    : parsed(digits, countryCode(countryIso))
  return standard ?? digits
}

/**
 * The country of the SIM a message used: the reported SIM first, then the
 * requested one, then the device's first SIM that names a country.
 */
export function simCountryIso(
  device: DeviceLike,
  sms: SimChoice = {},
): string | undefined {
  const reported = countryCode(sms.simUsed?.countryIso)
  if (reported) return reported

  const sims = device?.simInfo?.sims ?? []
  const subscriptionId = sms.simUsed?.subscriptionId ?? sms.simSubscriptionId
  const slotIndex = sms.simUsed?.slotIndex ?? sms.simSlotIndex
  const chosen =
    (subscriptionId != null &&
      sims.find((sim) => sim?.subscriptionId === subscriptionId)) ||
    (slotIndex != null &&
      sims.find((sim) => sim?.simSlotIndex === slotIndex)) ||
    undefined
  return (
    countryCode(chosen?.countryIso) ??
    sims.map((sim) => countryCode(sim?.countryIso)).find(Boolean)
  )
}

/** Every SIM country on these devices, upper case, each once. */
export function deviceCountries(devices: DeviceLike[]): string[] {
  const countries = new Set<string>()
  for (const device of devices) {
    for (const sim of device?.simInfo?.sims ?? []) {
      const code = countryCode(sim?.countryIso)
      if (code) countries.add(code)
    }
  }
  return [...countries]
}

// A local number read with one SIM country, by the same rule as the stored
// value: a valid or possible number there
function validNational(raw: string, countryIso: string): string | undefined {
  const trimmed = raw.trim()
  if (LETTER.test(trimmed)) return undefined
  const compact = trimmed.replace(SEPARATORS, '')
  if (
    SHORT_CODE.test(compact) ||
    compact.startsWith('+') ||
    compact.startsWith('00')
  ) {
    return undefined
  }
  const country = countryCode(countryIso)
  if (!country) return undefined
  try {
    const number = parsePhoneNumberFromString(
      compact.replace(/\D/g, ''),
      country,
    )
    return number && (number.isValid() || number.isPossible())
      ? number.number
      : undefined
  } catch {
    return undefined
  }
}

/**
 * The stored forms a contact filter can match: the input read with each SIM
 * country of the account, without a country, and as an international number
 * written without its plus.
 */
export function contactQueryValues(raw: string, countries: string[]): string[] {
  const values = new Set<string>()
  const add = (value?: string) => value && values.add(value)
  add(toContactNumber(raw))
  for (const country of countries) add(validNational(raw, country))
  if (!LETTER.test(raw)) {
    const digits = raw.replace(/\D/g, '')
    if (digits.length > 6) {
      try {
        const number = parsePhoneNumberFromString(`+${digits}`)
        // Valid only: a merely possible guess would match another person's
        // number, and storage never keeps this plus-less form
        if (number?.isValid()) add(number.number)
      } catch {
        // not an international number
      }
    }
  }
  return [...values]
}
