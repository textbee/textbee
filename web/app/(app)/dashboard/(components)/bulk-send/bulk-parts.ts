// SMS parts per recipient after the template variables are filled in. Advisory
// only: nothing here blocks a send.

import { getSegmentInfo } from '@/lib/sms'
import { renderTemplate, type RecipientRow } from './bulk-csv'

export type PartsSummary = {
  recipients: number
  minParts: number
  maxParts: number
  // Recipients whose message takes more than 1 part
  multiPart: number
  totalParts: number
  // Recipients whose values switch an otherwise GSM-7 message to Unicode
  unicodeFromValues: number
  // Recipient with the most parts (the first one on a tie)
  longest: { raw: string; text: string; parts: number } | null
}

export const EMPTY_PARTS: PartsSummary = {
  recipients: 0,
  minParts: 0,
  maxParts: 0,
  multiPart: 0,
  totalParts: 0,
  unicodeFromValues: 0,
  longest: null,
}

/** Fold a slice of rows into a running summary. Pure, so it can run in chunks. */
export function addPartsChunk(
  summary: PartsSummary,
  rows: RecipientRow[],
  template: string,
  baseIsGsm: boolean
): PartsSummary {
  const next = { ...summary }
  for (const row of rows) {
    const text = renderTemplate(template, row.data)
    const info = getSegmentInfo(text)
    // An empty message has 0 parts but is still one SMS
    const parts = Math.max(1, info.segments)
    next.minParts = next.recipients === 0 ? parts : Math.min(next.minParts, parts)
    next.recipients += 1
    next.totalParts += parts
    if (parts > 1) next.multiPart += 1
    if (baseIsGsm && info.encoding === 'UCS-2') next.unicodeFromValues += 1
    if (parts > next.maxParts) {
      next.maxParts = parts
      next.longest = { raw: row.raw, text, parts }
    }
  }
  return next
}

/** Whether the template alone, with every value empty, is GSM-7. */
export function templateIsGsm(template: string): boolean {
  return getSegmentInfo(renderTemplate(template, {})).encoding === 'GSM-7'
}

/** All rows at once. For tests and small lists. */
export function summarizeParts(
  rows: RecipientRow[],
  template: string
): PartsSummary {
  return addPartsChunk(EMPTY_PARTS, rows, template, templateIsGsm(template))
}

/** Plain-words lines for the compose step. */
export function describeParts(s: PartsSummary): {
  headline: string
  warn: boolean
  unicode: string | null
} {
  const n = (v: number) => v.toLocaleString()
  const unicode =
    s.unicodeFromValues > 0
      ? 'Some values contain characters that make the message Unicode, so each part holds fewer characters.'
      : null
  if (s.recipients === 0) return { headline: '', warn: false, unicode: null }
  if (s.maxParts <= 1) {
    return { headline: 'Every message fits in 1 SMS part.', warn: false, unicode }
  }
  return {
    headline: `Messages take ${s.minParts === s.maxParts ? s.maxParts : `${s.minParts} to ${s.maxParts}`} SMS parts. ${n(s.multiPart)} of ${n(s.recipients)} recipients get more than 1 part. About ${n(s.totalParts)} SMS parts in total.`,
    warn: true,
    unicode,
  }
}
