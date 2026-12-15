import { Types } from 'mongoose'
import { WebhookEvent } from '../../webhook/webhook-event.enum'
import { resolveDeviceAlertSettings } from '../rules/device-alert-settings'
import { WebhookAlertChannel } from './webhook.channel'

describe('WebhookAlertChannel', () => {
  const userId = new Types.ObjectId()
  const event = {
    account: { _id: userId },
    device: { _id: new Types.ObjectId(), user: userId, name: 'Office' },
    offlineSince: new Date('2026-12-14T09:30:00Z'),
    occurredAt: new Date('2026-12-14T12:00:00Z'),
    settings: resolveDeviceAlertSettings(null, {}),
  }

  it.each([
    [2, 'sent'],
    [0, 'skipped'],
  ])(
    'with %s matching webhooks the result is %s',
    async (matched, expected) => {
      const webhookService = {
        deliverDeviceEvent: jest.fn().mockResolvedValue(matched),
      }
      const channel = new WebhookAlertChannel(webhookService as any)

      await expect(channel.offline(event)).resolves.toBe(expected)
      await expect(channel.online(event)).resolves.toBe(expected)
      expect(webhookService.deliverDeviceEvent).toHaveBeenCalledWith(
        expect.objectContaining({ event: WebhookEvent.DEVICE_ONLINE }),
      )
    },
  )
})
