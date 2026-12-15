import { Injectable } from '@nestjs/common'
import { WebhookService } from '../../webhook/webhook.service'
import { WebhookEvent } from '../../webhook/webhook-event.enum'
import { deviceName } from '../../notifications/rules/notice-values'
import { DeviceAlertChannel, DeviceAlertEvent } from './device-alert-channel'

// DEVICE_OFFLINE and DEVICE_ONLINE, for accounts with a webhook that
// subscribes to them.
@Injectable()
export class WebhookAlertChannel implements DeviceAlertChannel {
  readonly key = 'webhook'
  readonly defaults = { enabled: true, backOnline: true }

  constructor(private readonly webhookService: WebhookService) {}

  offline(event: DeviceAlertEvent): Promise<void> {
    return this.deliver(WebhookEvent.DEVICE_OFFLINE, event)
  }

  online(event: DeviceAlertEvent): Promise<void> {
    return this.deliver(WebhookEvent.DEVICE_ONLINE, event)
  }

  private deliver(
    event: WebhookEvent.DEVICE_OFFLINE | WebhookEvent.DEVICE_ONLINE,
    alert: DeviceAlertEvent,
  ) {
    return this.webhookService.deliverDeviceEvent({
      userId: alert.account._id,
      event,
      deviceId: alert.device._id,
      deviceName: deviceName(alert.device),
      lastHeartbeat: alert.device.lastHeartbeat ?? null,
      offlineSince: alert.offlineSince,
      occurredAt: alert.occurredAt,
    })
  }
}
