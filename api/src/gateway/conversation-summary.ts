import { Types } from 'mongoose'
import { SMSType } from './sms-type.enum'

/** The fields of a stored SMS that the conversation summary reads. */
export interface ConversationMessage {
  _id: Types.ObjectId
  // A ref, or the populated document
  user: Types.ObjectId | { _id?: unknown }
  device: Types.ObjectId | { _id?: unknown }
  contactNumber?: string | null
  type: string
  createdAt?: Date | null
}

export interface ConversationChange {
  user: Types.ObjectId
  contactNumber: string
  lastMessageId: Types.ObjectId
  lastMessageAt: Date
  lastDirection: 'sent' | 'received'
  lastDeviceId: Types.ObjectId
  // Newest received message of the change, absent when none was received
  lastReceivedAt?: Date
  // Every device of the change's messages
  deviceIds: Types.ObjectId[]
}

const idOf = (ref: ConversationMessage['user']): Types.ObjectId =>
  (ref instanceof Types.ObjectId ? ref : ref?._id) as Types.ObjectId

const isNewer = (
  at: Date,
  id: Types.ObjectId,
  than: { lastMessageAt: Date; lastMessageId: Types.ObjectId },
) =>
  at.getTime() > than.lastMessageAt.getTime() ||
  (at.getTime() === than.lastMessageAt.getTime() &&
    id.toHexString() > than.lastMessageId.toHexString())

/**
 * One change per account and contact: the newest message of the batch, and
 * the newest received time. Messages without contactNumber are skipped.
 */
export function conversationChanges(
  messages: ConversationMessage[],
): ConversationChange[] {
  const byContact = new Map<string, ConversationChange>()
  for (const message of messages) {
    if (!message?.contactNumber || !message.createdAt) continue
    const at = new Date(message.createdAt)
    if (Number.isNaN(at.getTime())) continue
    const user = idOf(message.user)
    const received = message.type === SMSType.RECEIVED
    const key = `${user.toHexString()}:${message.contactNumber}`
    const device = idOf(message.device)
    const current = byContact.get(key)

    if (!current || isNewer(at, message._id, current)) {
      byContact.set(key, {
        user,
        contactNumber: message.contactNumber,
        lastMessageId: message._id,
        lastMessageAt: at,
        lastDirection: received ? 'received' : 'sent',
        lastDeviceId: device,
        lastReceivedAt: current?.lastReceivedAt,
        deviceIds: current?.deviceIds ?? [],
      })
    }
    const change = byContact.get(key)!
    if (device && !change.deviceIds.some((id) => id.equals(device))) {
      change.deviceIds.push(device)
    }
    if (
      received &&
      (!change.lastReceivedAt || at.getTime() > change.lastReceivedAt.getTime())
    ) {
      change.lastReceivedAt = at
    }
  }
  return [...byContact.values()]
}

// Every summary write moves rev on, so the device repair can tell that a
// row changed after it read it
const nextRev = { $add: [{ $ifNull: ['$rev', 0] }, 1] }

/**
 * Upsert for one change, safe in any order and when repeated: the last
 * message fields move only to a newer message (time, then id), and
 * lastReceivedAt only forward. deviceIds collects every device that sent or
 * received a message with the contact. A message received after the last read makes
 * the conversation unread. Backfill rows never become unread, so threads
 * from before the feature stay read.
 */
export function conversationUpsert(
  change: ConversationChange,
  options: { backfill?: boolean } = {},
) {
  const at = change.lastMessageAt
  const id = change.lastMessageId
  // A missing field compares lower than any date or id
  const newer = {
    $or: [
      { $gt: [at, '$lastMessageAt'] },
      {
        $and: [
          { $eq: [at, '$lastMessageAt'] },
          { $gt: [id, '$lastMessageId'] },
        ],
      },
    ],
  }
  const pick = (value: unknown, field: string) => ({
    $cond: [newer, value, `$${field}`],
  })
  const received = change.lastReceivedAt

  const set: Record<string, unknown> = {
    lastMessageId: pick(id, 'lastMessageId'),
    lastMessageAt: pick(at, 'lastMessageAt'),
    lastDirection: pick(change.lastDirection, 'lastDirection'),
    lastDeviceId: pick(change.lastDeviceId, 'lastDeviceId'),
    // $addToSet for a pipeline update
    deviceIds: {
      $setUnion: [{ $ifNull: ['$deviceIds', []] }, change.deviceIds],
    },
    unread:
      received && !options.backfill
        ? {
            $cond: [
              { $gt: [received, '$lastReadAt'] },
              true,
              { $ifNull: ['$unread', false] },
            ],
          }
        : { $ifNull: ['$unread', false] },
    createdAt: { $ifNull: ['$createdAt', '$$NOW'] },
    updatedAt: '$$NOW',
    rev: nextRev,
  }
  if (received) set.lastReceivedAt = { $max: ['$lastReceivedAt', received] }

  return {
    updateOne: {
      filter: { user: change.user, contactNumber: change.contactNumber },
      update: [{ $set: set }],
      upsert: true,
    },
  }
}

/**
 * Pipeline for a read up to readAt. lastReadAt never moves back, and the
 * row stays unread when a message came in after the read time.
 */
export function markReadUpdate(readAt: Date) {
  return [
    { $set: { lastReadAt: { $max: ['$lastReadAt', readAt] } } },
    {
      $set: {
        // A missing lastReceivedAt compares lower than any date
        unread: {
          $cond: [
            { $lte: ['$lastReceivedAt', '$lastReadAt'] },
            false,
            { $ifNull: ['$unread', false] },
          ],
        },
        updatedAt: '$$NOW',
        rev: nextRev,
      },
    },
  ]
}
