import { toContactNumber } from '../contact-number'
import { messageByteLength, MAX_MESSAGE_BYTES } from '../message-size'
import {
  renderedLength,
  renderTemplate,
  templateVariables,
  TemplateVars,
} from './bulk-template'

export const MAX_ROWS_PER_CALL = 5000
// Keys one row's vars may hold. Above the template's 100 variables, so
// a row can carry a few spare columns.
export const MAX_ROW_VARS = 200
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
 * The first problem with the rows' vars, or undefined. Each vars is an
 * object of at most MAX_ROW_VARS keys. Each value is text, a number, true
 * or false, or empty, and fits in one message.
 */
export function rowVarsError(input: unknown[]): string | undefined {
  for (let index = 0; index < input.length; index++) {
    const vars = (input[index] as any)?.vars
    if (vars == null) continue
    const at = `rows[${index}].vars`
    if (typeof vars !== 'object' || Array.isArray(vars)) {
      return `${at} must be an object of column names and values`
    }
    const names = Object.keys(vars)
    if (names.length > MAX_ROW_VARS) {
      return `${at} has ${names.length} columns. The limit is ${MAX_ROW_VARS}.`
    }
    for (const name of names) {
      const value = vars[name]
      if (value == null) continue
      if (!['string', 'number', 'boolean'].includes(typeof value)) {
        return `${at}.${name} must be text, a number, or true or false`
      }
      const text = String(value)
      if (messageByteLength(text, MAX_MESSAGE_BYTES) > MAX_MESSAGE_BYTES) {
        return `${at}.${name} is longer than ${MAX_MESSAGE_BYTES} bytes, the limit for one message`
      }
    }
  }
  return undefined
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

    // A character takes at least one byte: a message longer than the limit
    // in characters is refused before it is built
    if (renderedLength(options.template, vars) > MAX_MESSAGE_BYTES) {
      result.invalid.push({ index, reason: ROW_ERRORS.messageTooLong })
      return
    }
    const message = renderTemplate(options.template, vars, MAX_MESSAGE_BYTES)
    if (!message.trim()) {
      result.invalid.push({ index, reason: ROW_ERRORS.emptyMessage })
      return
    }
    if (messageByteLength(message, MAX_MESSAGE_BYTES) > MAX_MESSAGE_BYTES) {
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
