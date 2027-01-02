// Phone number labels the account owner types for each SIM slot. textbee never
// checks them and never sends by them.

import { resolveRequestedSlot } from './sim'

export type SimNumber = { slotIndex: number; phoneNumber: string }

export const SIM_NUMBERS_SLOT_ERROR =
  'simNumbers needs one entry per SIM, with sim from 1 to 8 (or slotIndex from 0 to 7). When an entry has both, they must name the same SIM.'
export const SIM_NUMBERS_PHONE_ERROR =
  'Enter the phone number with digits only, for example +15555550123.'

const SEPARATORS = /[\s\-.()[\]]/g
const PHONE_NUMBER = /^\+?\d{3,15}$/

/**
 * The stored labels after applying a request. A slot in the request replaces
 * the stored one, an empty phoneNumber removes it, and slots left out keep
 * their stored value.
 */
export function mergeSimNumbers(
  stored: SimNumber[] | null | undefined,
  input: unknown,
): { ok: true; simNumbers: SimNumber[] } | { ok: false; error: string } {
  if (!Array.isArray(input)) return { ok: false, error: SIM_NUMBERS_SLOT_ERROR }

  const requested = new Map<number, unknown>()
  for (const entry of input) {
    const named = resolveRequestedSlot(entry?.sim, entry?.slotIndex)
    if (
      named.ok === false ||
      named.slot === undefined ||
      requested.has(named.slot)
    ) {
      return { ok: false, error: SIM_NUMBERS_SLOT_ERROR }
    }
    requested.set(named.slot, entry.phoneNumber)
  }

  const bySlot = new Map<number, string>()
  for (const entry of Array.isArray(stored) ? stored : []) {
    bySlot.set(entry.slotIndex, entry.phoneNumber)
  }
  for (const [slotIndex, typed] of requested) {
    if (typeof typed !== 'string') {
      return { ok: false, error: SIM_NUMBERS_PHONE_ERROR }
    }
    const phoneNumber = typed.replace(SEPARATORS, '')
    if (phoneNumber === '') {
      bySlot.delete(slotIndex)
      continue
    }
    if (!PHONE_NUMBER.test(phoneNumber)) {
      return { ok: false, error: SIM_NUMBERS_PHONE_ERROR }
    }
    bySlot.set(slotIndex, phoneNumber)
  }

  const simNumbers = [...bySlot.entries()]
    .sort(([a], [b]) => a - b)
    .map(([slotIndex, phoneNumber]) => ({ slotIndex, phoneNumber }))
  return { ok: true, simNumbers }
}
