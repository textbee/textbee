import { Types } from 'mongoose'
import { WebhookEvent } from './webhook-event.enum'

/**
 * Body of DEVICE_OFFLINE and DEVICE_ONLINE. `event` repeats `webhookEvent`
 * under the name the device events document. deviceId stays an ObjectId in the
 * stored notification, so the delivery history filters by device.
 */
export function deviceEventPayload(input: {
  event: WebhookEvent.DEVICE_OFFLINE | WebhookEvent.DEVICE_ONLINE
  deviceId: Types.ObjectId
  deviceName: string
  lastHeartbeat: Date | null
  offlineSince: Date
  occurredAt: Date
  webhookSubscriptionId: Types.ObjectId | unknown
  idempotencyKey: string
}): Record<string, unknown> {
  return {
    webhookEvent: input.event,
    event: input.event,
    deviceId: input.deviceId,
    deviceName: input.deviceName,
    lastHeartbeat: input.lastHeartbeat,
    offlineSince: input.offlineSince,
    occurredAt: input.occurredAt,
    webhookSubscriptionId: input.webhookSubscriptionId,
    idempotencyKey: input.idempotencyKey,
  }
}
