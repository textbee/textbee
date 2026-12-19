import { Types } from 'mongoose'
import { escapeRegExp } from '../common/escape-regexp'
import { CONTACT_MAX_LENGTH, toContactNumber } from './contact-number'
import { decodeCursor, MessageCursor } from './cursor'
import { asSingleString, badRequest, parseDeviceIds } from './message-query'

export const CONVERSATION_LIMIT_DEFAULT = 30
export const CONVERSATION_LIMIT_MAX = 50
// The unread count stops here: the dashboard shows 99+ above 99
export const UNREAD_COUNT_CAP = 100
const MAX_SEARCH_LENGTH = 64
const LETTER = /\p{L}/u

export interface ParsedConversationQuery {
  limit: number
  cursor?: MessageCursor
  deviceIds?: Types.ObjectId[]
  search?: string
}

export function parseConversationQuery(
  query: Record<string, unknown>,
): ParsedConversationQuery {
  const limitRaw = asSingleString(query.limit, 'limit')?.trim()
  let limit = CONVERSATION_LIMIT_DEFAULT
  if (limitRaw) {
    const value = /^\d+$/.test(limitRaw) ? Number(limitRaw) : NaN
    if (!(value >= 1 && value <= CONVERSATION_LIMIT_MAX)) {
      badRequest(
        `Invalid limit '${limitRaw}'. Use a whole number from 1 to ${CONVERSATION_LIMIT_MAX}`,
      )
    }
    limit = value
  }

  const cursorRaw = asSingleString(query.cursor, 'cursor')?.trim()
  const cursor = cursorRaw ? decodeCursor(cursorRaw) : undefined

  const search = asSingleString(query.search, 'search')?.trim() || undefined
  if (search && search.length > MAX_SEARCH_LENGTH) {
    badRequest(`search is too long. Maximum is ${MAX_SEARCH_LENGTH} characters`)
  }

  return { limit, cursor, deviceIds: parseDeviceIds(query.deviceIds), search }
}

/** The stored contactNumber a mark-read request names. */
export function parseConversationContact(body: unknown): string {
  const raw = (body as { contact?: unknown } | null)?.contact
  if (typeof raw !== 'string' || !raw.trim()) {
    badRequest(
      'contact is required. Pass the contact value from GET /gateway/conversations',
    )
  }
  const trimmed = (raw as string).trim()
  if (trimmed.length > CONTACT_MAX_LENGTH) {
    badRequest(
      `contact is too long. Maximum is ${CONTACT_MAX_LENGTH} characters`,
    )
  }
  const contact = /[\p{L}\d]/u.test(trimmed)
    ? toContactNumber(trimmed)
    : undefined
  if (!contact) {
    badRequest(
      `Invalid contact '${trimmed}'. Pass a phone number or a sender name`,
    )
  }
  return contact as string
}

/**
 * The time of the newest message the reader saw, from a mark-read request.
 * Undefined when the request names none. Never later than now.
 */
export function parseReadAt(body: unknown, now = new Date()): Date | undefined {
  const raw = (body as { readAt?: unknown } | null)?.readAt
  if (raw === undefined || raw === null || raw === '') return undefined
  const at = typeof raw === 'string' ? new Date(raw) : new Date(NaN)
  if (Number.isNaN(at.getTime())) {
    badRequest(
      'Invalid readAt. Pass the createdAt of the newest message shown, as an ISO 8601 date',
    )
  }
  return at.getTime() > now.getTime() ? now : at
}

/**
 * Matches stored contactNumber values that contain the search text. Numbers
 * match on digits, without a leading 0 or 00, so a local or international
 * spelling finds the E.164 value. Sender names are stored lowercase.
 */
export function contactSearchPattern(search: string): RegExp {
  const text = search.trim().toLowerCase()
  if (!LETTER.test(text)) {
    const digits = text.replace(/\D/g, '')
    const core = digits.replace(/^0+/, '') || digits
    if (core) return new RegExp(core)
  }
  return new RegExp(escapeRegExp(text))
}

/**
 * Filter for one page of the conversation list: conversations with a
 * message on one of these devices. Pass only live devices, so a
 * conversation of deleted devices alone never shows.
 */
export function conversationListFilter(options: {
  userId: Types.ObjectId
  deviceIds: Types.ObjectId[]
  search?: string
  cursor?: MessageCursor
}): Record<string, unknown> {
  const filter: Record<string, unknown> = {
    user: options.userId,
    deviceIds: { $in: options.deviceIds },
  }
  if (options.search) {
    filter.contactNumber = { $regex: contactSearchPattern(options.search) }
  }
  if (options.cursor) {
    // Keyset on (lastMessageAt, _id) to match the sort, so rows that share
    // a millisecond are neither repeated nor skipped
    const { createdAt, id } = options.cursor
    filter.$or = [
      { lastMessageAt: { $lt: createdAt } },
      { lastMessageAt: createdAt, _id: { $lt: id } },
    ]
  }
  return filter
}

export const CONVERSATION_LIST_SORT = { lastMessageAt: -1, _id: -1 } as const
