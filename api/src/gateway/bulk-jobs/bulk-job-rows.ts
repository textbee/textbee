import { toContactNumber } from '../contact-number'
import { messageByteLength, MAX_MESSAGE_BYTES } from '../message-size'
import {
  renderTemplate,
  templateVariables,
  TemplateVars,
} from './bulk-template'

export const MAX_ROWS_PER_CALL = 5000
const MIN_DIGITS = 3
const MAX_DIGITS = 15
// Digits, the separators people type, and a leading plus. The Japanese long
// vowel mark is typed in place of a hyphen.
const PHONE_CHARACTERS = /^\+?[\d\s()./\-ーｰ]+$/

export const ROW_ERRORS = {
  emptyPhone: 'Phone number is empty',
  notAPhone: 'Not a phone number',
  emptyMessage: 'Message is empty',
  messageTooLong: `Message is longer than ${MAX_MESSAGE_BYTES} bytes`,
} as const

export type PreparedRow = {
  index: number
  phone: string
  contactNumber: string
  vars: TemplateVars
}

export type PreparedRows = {
  rows: PreparedRow[]
  invalid: Array<{ index: number; reason: string }>
  // Repeats of a number already in this call
  duplicates: number
  // Template variables that at least one row provides
  seenVariables: string[]
}

export function cellText(value: unknown): string | undefined {
  if (typeof value === 'string') return value
  if (typeof value === 'number' && Number.isFinite(value)) {
    // Integers print in full, never as 1.2e+21
    return Number.isInteger(value) ? BigInt(value).toString() : String(value)
  }
  if (typeof value === 'boolean') return String(value)
  return undefined
}

/** Digits with a leading plus when one was typed, or undefined when not a phone. */
export function normalizeRecipient(raw: unknown): string | undefined {
  const text = cellText(raw)?.trim()
  if (!text || !PHONE_CHARACTERS.test(text)) return undefined
  const digits = text.replace(/\D/g, '')
  if (digits.length < MIN_DIGITS || digits.length > MAX_DIGITS) return undefined
  return text.startsWith('+') ? `+${digits}` : digits
}

/**
 * Checks one call's rows: phone, rendered message size, and repeats inside
 * the call. Only the template's variables are kept from each row.
 */
export function prepareRows(
  input: unknown[],
  options: { template: string; countryIso?: string },
): PreparedRows {
  const variables = templateVariables(options.template)
  const seen = new Set<string>()
  const seenVariables = new Set<string>()
  const result: PreparedRows = {
    rows: [],
    invalid: [],
    duplicates: 0,
    seenVariables: [],
  }

  input.forEach((row: any, index) => {
    const rawPhone = cellText(row?.phone)
    if (!rawPhone?.trim()) {
      result.invalid.push({ index, reason: ROW_ERRORS.emptyPhone })
      return
    }
    const phone = normalizeRecipient(rawPhone)
    if (!phone) {
      result.invalid.push({ index, reason: ROW_ERRORS.notAPhone })
      return
    }

    const vars: TemplateVars = {}
    const source = row?.vars && typeof row.vars === 'object' ? row.vars : {}
    for (const name of variables) {
      if (!Object.hasOwn(source, name)) continue
      const text = cellText(source[name])
      vars[name] = text ?? ''
      seenVariables.add(name)
    }

    const message = renderTemplate(options.template, vars)
    if (!message.trim()) {
      result.invalid.push({ index, reason: ROW_ERRORS.emptyMessage })
      return
    }
    if (messageByteLength(message) > MAX_MESSAGE_BYTES) {
      result.invalid.push({ index, reason: ROW_ERRORS.messageTooLong })
      return
    }

    const contactNumber = toContactNumber(phone, options.countryIso) ?? phone
    if (seen.has(contactNumber)) {
      result.duplicates++
      return
    }
    seen.add(contactNumber)
    result.rows.push({ index, phone, contactNumber, vars })
  })

  result.seenVariables = [...seenVariables]
  return result
}
