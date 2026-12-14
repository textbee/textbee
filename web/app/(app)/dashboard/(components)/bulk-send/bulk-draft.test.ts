import { describe, expect, it } from 'vitest'
import { DRAFT_KEY, DRAFT_TTL_MS, clearDraft, loadDraft, saveDraft } from './bulk-draft'

const memory = () => {
  const items = new Map<string, string>()
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
    items,
  }
}

const choices = {
  fileName: 'list.xlsx',
  recipientColumn: 'phone',
  template: 'Hi {{ name }}',
  deviceId: 'd1',
  simSlotIndex: 1,
}

describe('bulk send draft', () => {
  it('keeps the choices for 24 hours', () => {
    const storage = memory()
    saveDraft(storage, choices, 1000)

    expect(loadDraft(storage, 1000 + DRAFT_TTL_MS)).toEqual({ ...choices, savedAt: 1000 })
    expect(loadDraft(storage, 1001 + DRAFT_TTL_MS)).toBeNull()
    expect(storage.items.has(DRAFT_KEY)).toBe(false)
  })

  it('removes the draft when nothing is chosen', () => {
    const storage = memory()
    saveDraft(storage, choices)
    saveDraft(storage, { fileName: null, recipientColumn: '', template: ' ', deviceId: null })
    expect(loadDraft(storage)).toBeNull()
  })

  it('ignores a damaged entry and clears on request', () => {
    const storage = memory()
    storage.setItem(DRAFT_KEY, '{not json')
    expect(loadDraft(storage)).toBeNull()
    saveDraft(storage, choices)
    clearDraft(storage)
    expect(loadDraft(storage)).toBeNull()
  })
})
