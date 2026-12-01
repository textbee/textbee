const SHOWN_START = 8
const DOTS = '••••'

/**
 * One format for a stored key: "txb_9kQ2••••Zr4m". The server stores the
 * key's start followed by "*", and the last 4 characters as keyTail.
 * Without a tail it shows "f48f8e65••••".
 */
export function apiKeyPreview(key: {
  apiKey?: string | null
  keyTail?: string | null
}): string {
  const start = (key.apiKey ?? '').split('*')[0].slice(0, SHOWN_START)
  const tail = typeof key.keyTail === 'string' ? key.keyTail.trim().slice(-4) : ''
  return `${start}${DOTS}${tail}`
}
