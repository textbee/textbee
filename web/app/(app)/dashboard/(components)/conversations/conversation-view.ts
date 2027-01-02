import type { Device } from '@/lib/api'
import { hasLetters, isPlausiblePhone } from '@/lib/sms'
import { formatDeviceName } from '@/lib/utils'
import { messageDirection, type MessageDay } from '../message-history/group'
import type { SmsMessage } from '../message-history/types'

export const CONVERSATIONS_PATH = '/dashboard/messaging/conversations'
export const MAX_REPLY_LENGTH = 1600

/** Tab badge text: nothing at zero, the count up to 99, then 99+. */
export function unreadBadge(count: number | undefined): string | undefined {
  if (!count || count < 1) return undefined
  return count > 99 ? '99+' : String(count)
}

/** Link to one conversation, as the History details dialog opens it. */
export function conversationHref(contact: string): string {
  return `${CONVERSATIONS_PATH}?contact=${encodeURIComponent(contact)}`
}

/**
 * Thread pages arrive newest first, each page newest first. The thread reads
 * oldest at the top, so flatten, drop repeats a refetch can cause, and reverse.
 */
export function threadMessages(
  pages: Array<{ data: unknown[] }> | undefined
): SmsMessage[] {
  const seen = new Set<string>()
  const newestFirst: SmsMessage[] = []
  for (const page of pages ?? []) {
    for (const message of (page?.data ?? []) as SmsMessage[]) {
      if (!message?._id || seen.has(message._id)) continue
      seen.add(message._id)
      newestFirst.push(message)
    }
  }
  return newestFirst.reverse()
}

export type DeviceLabel = {
  // The custom name, or brand and model when there is none
  text: string
  // Name with brand and model, for the tooltip
  full: string
}

/**
 * Device labels of a thread, by the id of the message each one goes above: the
 * first message of a day, and each message that used another device than the
 * one before it. Empty for an account with one device.
 */
export function threadDeviceLabels(
  days: MessageDay[],
  devices: Device[]
): Map<string, DeviceLabel> {
  const labels = new Map<string, DeviceLabel>()
  if (devices.length < 2) return labels
  const byId = new Map(devices.map((device) => [device._id, device]))
  for (const day of days) {
    let current: string | undefined
    for (const message of day.messages) {
      // A removed device is only on the message
      const device = byId.get(message.device?._id ?? '') ?? message.device
      const full = device ? formatDeviceName(device) : ''
      if (!device || !full || device._id === current) continue
      current = device._id
      labels.set(message._id, { text: device.name?.trim() || full, full })
    }
  }
  return labels
}

/** The number a reply goes to, or null for a sender name that cannot receive SMS. */
export function replyAddress(contact: string): string | null {
  return !hasLetters(contact) && isPlausiblePhone(contact) ? contact : null
}

export type ReplyChoice = { deviceId?: string; simSlotIndex?: number }

/**
 * Reply from the device and SIM that last talked to this contact. A device
 * that is off or gone falls back to the default device, then the first one on.
 */
export function replyDefaults(
  messages: SmsMessage[],
  devices: Device[] | undefined
): ReplyChoice {
  const usable = (devices ?? []).filter((device) => device.enabled)
  const usableIds = new Set(usable.map((device) => device._id))
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i]
    const deviceId = message.device?._id
    if (!deviceId || !usableIds.has(deviceId)) continue
    const slot = message.simUsed?.slotIndex ?? message.simSlotIndex
    return {
      deviceId,
      simSlotIndex:
        typeof slot === 'number' && Number.isInteger(slot) && slot >= 0
          ? slot
          : undefined,
    }
  }
  const fallback = usable.find((device) => device.isDefault) ?? usable[0]
  return { deviceId: fallback?._id }
}

// The newest server time in the thread: the read time sent with a mark
// read. Server times, since the unread rule compares them with the time a
// message was stored, not the time the device reported.
export function newestCreatedAt(messages: SmsMessage[]): string | undefined {
  let newest: number | undefined
  for (const message of messages) {
    const time = message.createdAt ? new Date(message.createdAt).getTime() : NaN
    if (!Number.isNaN(time) && (newest === undefined || time > newest)) newest = time
  }
  return newest === undefined ? undefined : new Date(newest).toISOString()
}
