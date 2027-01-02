// SMS encoding helpers, shared by the send page, the bulk send flow and the
// reply composer so all three report segment counts identically.

export type SegmentInfo = {
  // Plain text length, for "N characters" labels
  length: number
  // Slots used: GSM-7 extension characters take 2. Drives the parts math.
  units: number
  segments: number
  perSegment: number
  // GSM-7 fits more per segment than UCS-2, which is needed for non-Latin
  // characters and most emoji.
  encoding: 'GSM-7' | 'UCS-2'
}

// Characters representable in the GSM 03.38 alphabet.
const GSM_7_CHARS =
  "@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà"
const GSM_7_EXTENDED = '^{}\\[~]|€'

export function isGsm7(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const char = text.charAt(i)
    if (GSM_7_CHARS.indexOf(char) === -1 && GSM_7_EXTENDED.indexOf(char) === -1) {
      return false
    }
  }
  return true
}

/** Segment count for a message, so a user is not surprised by cost. */
export function getSegmentInfo(text: string): SegmentInfo {
  const gsm = isGsm7(text)
  const encoding = gsm ? 'GSM-7' : 'UCS-2'
  const single = gsm ? 160 : 70
  const multi = gsm ? 153 : 67
  // Extension characters take 2 in GSM-7 (an escape plus the character)
  const length = text.length
  let units = length
  if (gsm) {
    for (let i = 0; i < text.length; i += 1) {
      if (GSM_7_EXTENDED.indexOf(text.charAt(i)) !== -1) units += 1
    }
  }

  if (length === 0) {
    return { length: 0, units: 0, segments: 0, perSegment: single, encoding }
  }
  if (units <= single) {
    return { length, units, segments: 1, perSegment: single, encoding }
  }
  return {
    length,
    units,
    segments: Math.ceil(units / multi),
    perSegment: multi,
    encoding,
  }
}

/** "1 SMS part" or "2 SMS parts". */
export function partsLabel(info: SegmentInfo): string {
  return `${info.segments} SMS part${info.segments === 1 ? '' : 's'}`
}

/** The encoding in plain words: "standard" (GSM-7) or "Unicode" (UCS-2). */
export function encodingLabel(info: SegmentInfo): string {
  return info.encoding === 'GSM-7' ? 'standard' : 'Unicode'
}

/**
 * Strip formatting so "+1 (415) 555-0101" and "+14155550101" are recognised as
 * the same recipient for duplicate detection.
 */
export function normalizePhone(value: string): string {
  const trimmed = value.trim()
  const hasPlus = trimmed.startsWith('+')
  const digits = trimmed.replace(/\D/g, '')
  return hasPlus ? `+${digits}` : digits
}

// 3 digits covers the shortest short codes. 15 is the E.164 maximum.
export const MIN_RECIPIENT_DIGITS = 3
export const MAX_RECIPIENT_DIGITS = 15
// The shortest full phone number, as opposed to a short code.
export const MIN_FULL_NUMBER_DIGITS = 7

// Letters in any script. The Japanese long vowel mark (U+30FC, halfwidth
// U+FF70) is left out because Japanese input often types it in place of a
// hyphen.
const LETTER = /(?![\u30fc\uff70])\p{L}/u

/** Sender names such as "MYBANK" send messages but cannot receive them. */
export function hasLetters(value: string): boolean {
  return LETTER.test(value)
}

/** Remove the formatting people type inside a number, keeping a leading plus. */
export function stripPhoneFormatting(value: string): string {
  return value.trim().replace(/[\s.()/\-\u30fc\uff70]/g, '')
}

/**
 * A short code: fewer digits than any full phone number and no country code.
 * Android can ask on the phone before it texts one, and some cost extra.
 */
export function isShortCode(value: string): boolean {
  const normalized = normalizePhone(value)
  return !normalized.startsWith('+') && normalized.length < MIN_FULL_NUMBER_DIGITS
}

/**
 * Why a recipient cannot be sent to, as text for the user, or null when it can.
 * Each failure gets its own message so the user knows what to change.
 */
export function recipientError(value: string): string | null {
  const shown = `"${value.trim()}"`
  if (hasLetters(value)) {
    return `${shown} contains letters. Enter a phone number or short code. Sender names such as MYBANK cannot receive SMS.`
  }
  const digits = value.replace(/\D/g, '').length
  if (digits < MIN_RECIPIENT_DIGITS) {
    return `${shown} is too short. Enter a phone number or a short code of at least ${MIN_RECIPIENT_DIGITS} digits.`
  }
  if (digits > MAX_RECIPIENT_DIGITS) {
    return `${shown} is too long. A phone number has at most ${MAX_RECIPIENT_DIGITS} digits.`
  }
  if (!isPlausiblePhone(value)) {
    return `${shown} is not a phone number. Use digits, with an optional + at the start.`
  }
  return null
}

/**
 * Permissive validity check. The carrier is the real authority on whether a
 * number can be reached, so this accepts international numbers, local numbers
 * and short codes, and only rejects input that cannot be any of them.
 */
export function isPlausiblePhone(value: string): boolean {
  const normalized = normalizePhone(value)
  const digits = normalized.replace(/\D/g, '')
  if (digits.length < MIN_RECIPIENT_DIGITS || digits.length > MAX_RECIPIENT_DIGITS) {
    return false
  }
  return hasOnlyPhoneCharacters(value)
}

/** Digits, separators and a leading plus, and nothing else. */
export function hasOnlyPhoneCharacters(value: string): boolean {
  return /^\+?[\d\s()./\-\u30fc\uff70]+$/.test(value.trim())
}
