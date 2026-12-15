// The choices made before a send, kept in local storage for 24 hours so a
// refresh does not lose them. Kept per account, and removed at sign-out.
// The file itself is not kept.

export type BulkDraft = {
  fileName: string | null
  recipientColumn: string
  template: string
  deviceId: string | null
  simSlotIndex?: number
  simSubscriptionId?: number
  savedAt: number
}

const DRAFT_PREFIX = 'textbee.bulk-send.draft.'
export const draftKey = (userId: string): string => `${DRAFT_PREFIX}${userId}`
export const DRAFT_TTL_MS = 24 * 60 * 60 * 1000

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>

export function loadDraft(
  storage: Storage,
  userId: string,
  now = Date.now()
): BulkDraft | null {
  try {
    const draft = JSON.parse(storage.getItem(draftKey(userId)) ?? 'null') as BulkDraft | null
    if (!draft || typeof draft.savedAt !== 'number') return null
    if (now - draft.savedAt > DRAFT_TTL_MS) {
      storage.removeItem(draftKey(userId))
      return null
    }
    return draft
  } catch {
    return null
  }
}

export function saveDraft(
  storage: Storage,
  userId: string,
  draft: Omit<BulkDraft, 'savedAt'>,
  now = Date.now()
) {
  const empty = !draft.template.trim() && !draft.recipientColumn && !draft.deviceId
  try {
    if (empty) storage.removeItem(draftKey(userId))
    else storage.setItem(draftKey(userId), JSON.stringify({ ...draft, savedAt: now }))
  } catch {
    // Storage full or blocked: the draft is a convenience only
  }
}

export function clearDraft(storage: Storage, userId: string) {
  try {
    storage.removeItem(draftKey(userId))
  } catch {
    // Same as above
  }
}

// At sign-out: the next account in this browser sees no draft. Blocked
// storage throws on access, so that is inside the try too.
export function forgetDrafts() {
  try {
    const storage = window.localStorage
    for (const key of Object.keys(storage)) {
      if (key.startsWith(DRAFT_PREFIX)) storage.removeItem(key)
    }
  } catch {
    // Nothing was stored
  }
}
