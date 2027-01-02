// sim is the number people see: 1 is SIM 1, 2 is SIM 2. Only the API uses it.
// Storage and the phone keep the zero-based slot, so sim is turned into a slot
// when a request comes in and worked out from the slot when data goes out.

export const MAX_SIM_SLOT_INDEX = 7
export const MAX_SIM = MAX_SIM_SLOT_INDEX + 1

export const SIM_INVALID_ERROR =
  'sim must be a whole number from 1 to 8. 1 is SIM 1, 2 is SIM 2.'
export const SIM_SLOT_INDEX_INVALID_ERROR =
  'simSlotIndex must be a whole number from 0 to 7. 0 is SIM 1, 1 is SIM 2.'
export const SIM_ON_BULK_REQUEST_ERROR =
  'Put sim on each entry of messages, not on the request.'
export const simConflictError = (sim: number, slot: number) =>
  `sim and simSlotIndex name different SIMs: sim ${sim} is SIM ${sim}, simSlotIndex ${slot} is SIM ${slot + 1}. Send only sim.`

const isPresent = (value: unknown) => value !== undefined && value !== null

export const isValidSimSlotIndex = (value: unknown): value is number =>
  typeof value === 'number' &&
  Number.isInteger(value) &&
  value >= 0 &&
  value <= MAX_SIM_SLOT_INDEX

/** The SIM number of a slot, or undefined when the slot is not known. */
export const simOfSlot = (slot: unknown): number | undefined =>
  isValidSimSlotIndex(slot) ? slot + 1 : undefined

/**
 * The requested sim: undefined when none is chosen, null when invalid. Forms
 * and no-code tools send text, so "2" and "" are read too.
 */
export function parseSim(value: unknown): number | undefined | null {
  if (!isPresent(value)) return undefined
  let number = value
  if (typeof value === 'string') {
    const text = value.trim()
    if (text === '') return undefined
    if (!/^\d+$/.test(text)) return null
    number = Number(text)
  }
  return typeof number === 'number' &&
    Number.isInteger(number) &&
    number >= 1 &&
    number <= MAX_SIM
    ? number
    : null
}

/**
 * The slot named by sim, simSlotIndex or both. Two different SIMs are refused:
 * a guess could send from the wrong number, and an SMS cannot be taken back.
 */
export function resolveRequestedSlot(
  simInput: unknown,
  slotInput: unknown,
): { ok: true; slot: number | undefined } | { ok: false; error: string } {
  const sim = parseSim(simInput)
  if (sim === null) return { ok: false, error: SIM_INVALID_ERROR }
  if (!isPresent(slotInput)) {
    return { ok: true, slot: sim === undefined ? undefined : sim - 1 }
  }
  if (!isValidSimSlotIndex(slotInput)) {
    return { ok: false, error: SIM_SLOT_INDEX_INVALID_ERROR }
  }
  if (sim !== undefined && sim !== slotInput + 1) {
    return { ok: false, error: simConflictError(sim, slotInput) }
  }
  return { ok: true, slot: slotInput }
}

// A copy with sim first, or the same value when it names no known slot
function withSim<T>(value: T, slotKey: string): T {
  const sim = simOfSlot(value?.[slotKey])
  return sim === undefined ? value : { sim, ...value }
}

/** simUsed as the API and webhooks return it. */
export const presentSimUsed = <T>(simUsed: T) => withSim(simUsed, 'slotIndex')

/** The SIM parts of a message for a response: the SIM asked for and the one used. */
export function simFieldsOfSms(sms: {
  simSlotIndex?: unknown
  simUsed?: unknown
}): { sim?: number; simUsed?: unknown } {
  const sim = simOfSlot(sms.simSlotIndex)
  return {
    ...(sim !== undefined && { sim }),
    ...(isPresent(sms.simUsed) && { simUsed: presentSimUsed(sms.simUsed) }),
  }
}

/** Adds sim to the SIM lists of a device reply. */
export function addSimToDevice(device: Record<string, any>): void {
  if (Array.isArray(device.simInfo?.sims)) {
    device.simInfo = {
      ...device.simInfo,
      sims: device.simInfo.sims.map((sim: unknown) =>
        withSim(sim, 'simSlotIndex'),
      ),
    }
  }
  if (Array.isArray(device.simNumbers)) {
    device.simNumbers = device.simNumbers.map((entry: unknown) =>
      withSim(entry, 'slotIndex'),
    )
  }
}
