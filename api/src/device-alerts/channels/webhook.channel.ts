import { Injectable } from '@nestjs/common'
import { WebhookService } from '../../webhook/webhook.service'
import { WebhookEvent } from '../../webhook/webhook-event.enum'
import { deviceName } from '../../notifications/rules/notice-values'
import {
  ChannelSendResult,
  DeviceAlertChannel,
  DeviceAlertEvent,
} from './device-alert-channel'

// DEVICE_OFFLINE and DEVICE_ONLINE, for accounts with a webhook that
// subscribes to them.
@Injectable()
export class WebhookAlertChannel implements DeviceAlertChannel {
  readonly key = 'webhook'
  readonly defaults = { enabled: true, backOnline: true }

  constructor(private readonly webhookService: WebhookService) {}

  offline(event: DeviceAlertEvent): Promise<ChannelSendResult> {
    return this.deliver(WebhookEvent.DEVICE_OFFLINE, event)
  }

  online(event: DeviceAlertEvent): Promise<ChannelSendResult> {
    return this.deliver(WebhookEvent.DEVICE_ONLINE, event)
  }

  // Skipped when no webhook of the account subscribes to the event, or none
  // could be stored (the webhook service logs that; no retry, as a store
  // can succeed before its queueing fails)
  private async deliver(
    event: WebhookEvent.DEVICE_OFFLINE | WebhookEvent.DEVICE_ONLINE,
    alert: DeviceAlertEvent,
  ): Promise<ChannelSendResult> {
    const queued = await this.webhookService.deliverDeviceEvent({
      userId: alert.account._id,
      event,
      deviceId: alert.device._id,
      deviceName: deviceName(alert.device),
      lastHeartbeat: alert.device.lastHeartbeat ?? null,
      offlineSince: alert.offlineSince,
      occurredAt: alert.occurredAt,
    })
    return queued ? 'sent' : 'skipped'
  }
}
