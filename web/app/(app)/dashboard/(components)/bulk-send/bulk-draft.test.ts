import { describe, expect, it, vi } from 'vitest'
import {
  DRAFT_TTL_MS,
  clearDraft,
  draftKey,
  forgetDrafts,
  loadDraft,
  saveDraft,
} from './bulk-draft'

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
    saveDraft(storage, 'u1', choices, 1000)

    expect(loadDraft(storage, 'u1', 1000 + DRAFT_TTL_MS)).toEqual({ ...choices, savedAt: 1000 })
    expect(loadDraft(storage, 'u1', 1001 + DRAFT_TTL_MS)).toBeNull()
    expect(storage.items.has(draftKey('u1'))).toBe(false)
  })

  it('removes the draft when nothing is chosen', () => {
    const storage = memory()
    saveDraft(storage, 'u1', choices)
    saveDraft(storage, 'u1', { fileName: null, recipientColumn: '', template: ' ', deviceId: null })
    expect(loadDraft(storage, 'u1')).toBeNull()
  })

  it('ignores a damaged entry and clears on request', () => {
    const storage = memory()
    storage.setItem(draftKey('u1'), '{not json')
    expect(loadDraft(storage, 'u1')).toBeNull()
    saveDraft(storage, 'u1', choices)
    clearDraft(storage, 'u1')
    expect(loadDraft(storage, 'u1')).toBeNull()
  })

  it('never shows one account the draft of another', () => {
    const storage = memory()
    saveDraft(storage, 'u1', choices)
    expect(loadDraft(storage, 'u2')).toBeNull()
    expect(loadDraft(storage, 'u1')).toEqual(expect.objectContaining(choices))
  })

  it('forgets every account draft at sign-out', () => {
    window.localStorage.clear()
    saveDraft(window.localStorage, 'u1', choices)
    saveDraft(window.localStorage, 'u2', choices)
    window.localStorage.setItem('other', 'kept')

    forgetDrafts()

    expect(loadDraft(window.localStorage, 'u1')).toBeNull()
    expect(loadDraft(window.localStorage, 'u2')).toBeNull()
    expect(window.localStorage.getItem('other')).toBe('kept')
  })

  it('does not throw at sign-out when storage is blocked', () => {
    const spy = vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError')
    })
    expect(() => forgetDrafts()).not.toThrow()
    spy.mockRestore()
  })
})
