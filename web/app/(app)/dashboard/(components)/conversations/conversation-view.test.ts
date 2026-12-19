import { describe, expect, it } from 'vitest'
import type { Device } from '@/lib/api'
import { groupMessagesByDay } from '../message-history/group'
import type { SmsMessage } from '../message-history/types'
import {
  conversationHref,
  newestCreatedAt,
  replyAddress,
  replyDefaults,
  threadDeviceLabels,
  threadMessages,
  unreadBadge,
} from './conversation-view'

const message = (id: string, over: Partial<SmsMessage> = {}): SmsMessage => ({
  _id: id,
  type: 'SENT',
  ...over,
})

describe('unreadBadge', () => {
  it('shows nothing at zero and caps at 99+', () => {
    expect(unreadBadge(undefined)).toBeUndefined()
    expect(unreadBadge(0)).toBeUndefined()
    expect(unreadBadge(1)).toBe('1')
    expect(unreadBadge(99)).toBe('99')
    expect(unreadBadge(100)).toBe('99+')
  })
})

describe('conversationHref', () => {
  it('encodes the plus of an E.164 number', () => {
    expect(conversationHref('+15555550123')).toBe(
      '/dashboard/messaging/conversations?contact=%2B15555550123'
    )
  })
})

describe('threadMessages', () => {
  it('reads oldest first across pages and drops repeats', () => {
    const pages = [
      { data: [message('m5'), message('m4'), message('m3')] },
      { data: [message('m3'), message('m2'), message('m1')] },
    ]
    expect(threadMessages(pages).map((m) => m._id)).toEqual(['m1', 'm2', 'm3', 'm4', 'm5'])
  })

  it('is empty before the first page', () => {
    expect(threadMessages(undefined)).toEqual([])
  })
})

describe('replyAddress', () => {
  it('replies to numbers and short codes', () => {
    expect(replyAddress('+15555550123')).toBe('+15555550123')
    expect(replyAddress('12345')).toBe('12345')
  })

  it('cannot reply to a sender name', () => {
    expect(replyAddress('mybank')).toBeNull()
  })
})

describe('replyDefaults', () => {
  const devices: Device[] = [
    { _id: 'd1', enabled: true },
    { _id: 'd2', enabled: true, isDefault: true },
    { _id: 'd3', enabled: false },
  ]

  it('uses the device and SIM of the newest message', () => {
    const messages = [
      message('m1', { device: { _id: 'd2' }, simUsed: { slotIndex: 0 } }),
      message('m2', { type: 'RECEIVED', device: { _id: 'd1' }, simUsed: { slotIndex: 1 } }),
    ]
    expect(replyDefaults(messages, devices)).toEqual({ deviceId: 'd1', simSlotIndex: 1 })
  })

  it('falls back to the requested slot when the SIM used is unknown', () => {
    const messages = [message('m1', { device: { _id: 'd1' }, simSlotIndex: 0 })]
    expect(replyDefaults(messages, devices)).toEqual({ deviceId: 'd1', simSlotIndex: 0 })
  })

  it('skips a device that is off and uses an earlier one', () => {
    const messages = [
      message('m1', { device: { _id: 'd1' } }),
      message('m2', { device: { _id: 'd3' }, simUsed: { slotIndex: 1 } }),
    ]
    expect(replyDefaults(messages, devices)).toEqual({ deviceId: 'd1', simSlotIndex: undefined })
  })

  it('uses the default device when no message has a usable one', () => {
    expect(replyDefaults([message('m1', { device: { _id: 'gone' } })], devices)).toEqual({
      deviceId: 'd2',
    })
    expect(replyDefaults([], [{ _id: 'd1', enabled: true }])).toEqual({ deviceId: 'd1' })
    expect(replyDefaults([], [{ _id: 'd3', enabled: false }])).toEqual({ deviceId: undefined })
  })
})

describe('newestCreatedAt', () => {
  it('finds the newest stored time, not the device time', () => {
    expect(
      newestCreatedAt([
        message('m1', { createdAt: '2026-12-14T10:00:00.000Z' }),
        message('m2', {
          type: 'RECEIVED',
          createdAt: '2026-12-14T10:05:00.000Z',
          receivedAt: '2026-12-14T09:00:00.000Z',
        }),
        message('m3', { createdAt: '2026-12-14T10:01:00.000Z' }),
      ])
    ).toBe('2026-12-14T10:05:00.000Z')
    expect(newestCreatedAt([message('m1')])).toBeUndefined()
  })
})

describe('threadDeviceLabels', () => {
  const office = { _id: 'a', name: 'Office phone', brand: 'samsung', model: 'SM-A515F' } as Device
  const desk = { _id: 'b', brand: 'google', model: 'Pixel 8' } as Device
  const at = (id: string, day: number, device?: Device) =>
    message(id, { createdAt: new Date(2026, 8, day, 12).toISOString(), device })
  const labels = (messages: SmsMessage[], devices: Device[]) =>
    [...threadDeviceLabels(groupMessagesByDay(messages), devices)].map(([id, label]) => [
      id,
      label.text,
    ])

  it('labels the first message of a day and each change of device', () => {
    const messages = [
      at('m1', 1, office),
      at('m2', 1, office),
      at('m3', 1, desk),
      at('m4', 1, desk),
      at('m5', 1, office),
      at('m6', 2, office),
    ]
    expect(labels(messages, [office, desk])).toEqual([
      ['m1', 'Office phone'],
      ['m3', 'google Pixel 8'],
      ['m5', 'Office phone'],
      ['m6', 'Office phone'],
    ])
  })

  it('is empty with one device', () => {
    expect(labels([at('m1', 1, office)], [office])).toEqual([])
  })

  it('uses the name in the device list, with brand and model in the full label', () => {
    // Older API builds populate the message device without the custom name
    const bare = { _id: 'a', brand: 'samsung', model: 'SM-A515F' } as Device
    const found = threadDeviceLabels(groupMessagesByDay([at('m1', 1, bare)]), [office, desk])
    expect(found.get('m1')).toEqual({
      text: 'Office phone',
      full: 'Office phone (samsung SM-A515F)',
    })
  })

  it('falls back to the device on the message when it left the list', () => {
    const removed = { _id: 'c', name: 'Old phone' } as Device
    expect(labels([at('m1', 1, removed)], [office, desk])).toEqual([['m1', 'Old phone']])
  })

  it('skips messages without a device name', () => {
    const nameless = { _id: 'd' } as Device
    const messages = [
      at('m1', 1),
      at('m2', 1, office),
      at('m3', 1, nameless),
      at('m4', 1, office),
    ]
    expect(labels(messages, [office, desk])).toEqual([['m2', 'Office phone']])
  })
})
