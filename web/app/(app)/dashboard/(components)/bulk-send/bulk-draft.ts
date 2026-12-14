// The choices made before a send, kept in local storage for 24 hours so a
// refresh does not lose them. The file itself is not kept.

export type BulkDraft = {
  fileName: string | null
  recipientColumn: string
  template: string
  deviceId: string | null
  simSlotIndex?: number
  simSubscriptionId?: number
  savedAt: number
}

export const DRAFT_KEY = 'textbee.bulk-send.draft'
export const DRAFT_TTL_MS = 24 * 60 * 60 * 1000

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>

export function loadDraft(storage: Storage, now = Date.now()): BulkDraft | null {
  try {
    const draft = JSON.parse(storage.getItem(DRAFT_KEY) ?? 'null') as BulkDraft | null
    if (!draft || typeof draft.savedAt !== 'number') return null
    if (now - draft.savedAt > DRAFT_TTL_MS) {
      storage.removeItem(DRAFT_KEY)
      return null
    }
    return draft
  } catch {
    return null
  }
}

export function saveDraft(
  storage: Storage,
  draft: Omit<BulkDraft, 'savedAt'>,
  now = Date.now()
) {
  const empty = !draft.template.trim() && !draft.recipientColumn && !draft.deviceId
  try {
    if (empty) storage.removeItem(DRAFT_KEY)
    else storage.setItem(DRAFT_KEY, JSON.stringify({ ...draft, savedAt: now }))
  } catch {
    // Storage full or blocked: the draft is a convenience only
  }
}

export function clearDraft(storage: Storage) {
  try {
    storage.removeItem(DRAFT_KEY)
  } catch {
    // Same as above
  }
}
