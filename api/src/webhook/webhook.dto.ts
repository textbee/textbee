import { ApiProperty, getSchemaPath } from '@nestjs/swagger'
import { PaginationMetaDTO, SimUsedDTO } from '../gateway/gateway.dto'
import { WebhookEvent } from './webhook-event.enum'

export class CreateWebhookDto {
  @ApiProperty({
    type: String,
    required: false,
    description: 'Label shown in the dashboard. Up to 64 characters.',
    example: 'Order notifications',
  })
  name?: string

  @ApiProperty({
    type: String,
    required: true,
    description:
      'URL textbee POSTs events to. Must be http or https and publicly reachable. Private and loopback hosts, and the address of the textbee API itself, are rejected.',
    example: 'https://example.com/textbee/webhook',
  })
  deliveryUrl: string

  @ApiProperty({
    type: String,
    required: true,
    description:
      'Shared secret, at least 20 characters. textbee signs every delivery with it so your endpoint can verify the request came from textbee. `X-Textbee-Signature` carries `t=<timestamp>,v1=<signature>`, where the signature is the hex HMAC-SHA256 of `<timestamp>.<raw body>`. Verify v1, then reject the request if the signed t is more than 300 seconds from your current time. `X-Textbee-Timestamp` repeats t in unix seconds. `X-Signature` (hex HMAC-SHA256 of the raw body) is still sent for older receivers.',
  })
  signingSecret?: string

  @ApiProperty({
    required: true,
    isArray: true,
    enum: WebhookEvent,
    description:
      'Events to deliver. At least one is required. DEVICE_OFFLINE and DEVICE_ONLINE report a device that stopped or started sending heartbeats again; their body is DeviceEventPayloadDTO. The body of the other events is MessageEventPayloadDTO. DEVICE_ONLINE does not follow in every case: not when the offline alerts of the device are turned off, when the device is turned off or deleted, or when device alerts or their back-online message are off. Read lastHeartbeat in the device list to see whether a device reports again.',
    example: [WebhookEvent.MESSAGE_RECEIVED],
  })
  events: WebhookEvent[]

  @ApiProperty({
    type: [String],
    required: false,
    maxItems: 50,
    description:
      'Ids of the devices whose messages this webhook receives. Empty or omitted means every device.',
    example: ['664a9b8cd0e1f2a3b4c5d6e8', '664a9b8cd0e1f2a3b4c5d6e9'],
  })
  deviceIds?: string[]
}

export class UpdateWebhookDto {
  @ApiProperty({
    type: String,
    required: false,
    description: 'Label shown in the dashboard. Up to 64 characters.',
    example: 'Order notifications',
  })
  name?: string

  @ApiProperty({
    type: Boolean,
    required: false,
    description:
      'Whether deliveries are attempted. Set it to true to re-enable a subscription textbee paused after repeated failures.',
  })
  isActive: boolean

  @ApiProperty({
    type: String,
    required: false,
    description:
      'New delivery URL. Same rules as on create: http or https, no private or loopback hosts, not the textbee API itself.',
    example: 'https://example.com/textbee/webhook',
  })
  deliveryUrl: string

  @ApiProperty({
    type: String,
    required: false,
    description: 'New signing secret, at least 20 characters.',
  })
  signingSecret: string

  @ApiProperty({
    required: false,
    isArray: true,
    enum: WebhookEvent,
    description:
      'Replacement event list. Cannot be empty. See CreateWebhookDto for the device events.',
    example: [WebhookEvent.MESSAGE_RECEIVED, WebhookEvent.MESSAGE_DELIVERED],
  })
  events: WebhookEvent[]

  @ApiProperty({
    type: [String],
    required: false,
    maxItems: 50,
    description:
      'Ids of the devices whose messages this webhook receives. Replaces the current list. Empty means every device. Omit it to keep the current list.',
    example: ['664a9b8cd0e1f2a3b4c5d6e8', '664a9b8cd0e1f2a3b4c5d6e9'],
  })
  deviceIds?: string[] | null
}

export class WebhookNoteDTO {
  @ApiProperty({ type: Date, description: 'When the note was added.' })
  at: Date

  @ApiProperty({
    type: String,
    description:
      'What textbee recorded, for example why the subscription was paused.',
  })
  text: string
}

export class WebhookCreatorDTO {
  @ApiProperty({
    type: String,
    enum: ['app'],
    description: 'Who created the subscription. app is an app you connected.',
  })
  kind: 'app'

  @ApiProperty({
    type: String,
    description: 'Name of the connected app, as shown under API Keys, Connected apps.',
    example: 'Claude',
  })
  name: string
}

export class WebhookSubscriptionDTO {
  @ApiProperty({ type: String, description: 'Subscription id.' })
  _id: string

  @ApiProperty({ type: String, description: 'Owner account id.' })
  user: string

  @ApiProperty({
    type: String,
    required: false,
    description: 'Label shown in the dashboard.',
  })
  name?: string

  @ApiProperty({
    type: Boolean,
    description:
      'Whether deliveries are attempted. textbee pauses subscriptions that keep failing.',
  })
  isActive: boolean

  @ApiProperty({
    isArray: true,
    enum: WebhookEvent,
    description: 'Events this subscription receives.',
  })
  events: string[]

  @ApiProperty({
    type: [String],
    required: false,
    description:
      'Ids of the devices this subscription is limited to. Empty or absent when events from every device are delivered.',
  })
  deviceIds?: string[]

  @ApiProperty({
    type: String,
    description:
      'URL events are POSTed to. A connected app gets only the origin (scheme, host and port) of a webhook it did not add, with deliveryUrlHidden set.',
  })
  deliveryUrl: string

  @ApiProperty({
    type: Boolean,
    required: false,
    description:
      'True when deliveryUrl shows only the origin, because the caller is a connected app and did not add this webhook. Absent otherwise.',
  })
  deliveryUrlHidden?: boolean

  @ApiProperty({
    type: String,
    required: false,
    description:
      'Secret used to sign deliveries. Not returned to keys of connected apps: such an app keeps the secret it sent when it created the webhook.',
  })
  signingSecret?: string

  @ApiProperty({
    type: WebhookCreatorDTO,
    required: false,
    description:
      'Present when a connected app created the subscription. Absent for subscriptions made in the dashboard or with your own API keys.',
  })
  createdBy?: WebhookCreatorDTO

  @ApiProperty({
    type: Boolean,
    required: false,
    description:
      "True when textbee's app for Zapier added the subscription and set its address. Once it is off, turning it on again does not restart the Zap: turn on the Zap in Zapier. Absent otherwise.",
  })
  isZapier?: boolean

  @ApiProperty({
    type: Boolean,
    required: false,
    description:
      "True when textbee's app for Zapier added the subscription and someone else changed its address since. It keeps running after Zapier is disconnected. Absent otherwise.",
  })
  zapierAddressChanged?: boolean

  @ApiProperty({ type: Number, description: 'Deliveries that succeeded.' })
  successfulDeliveryCount: number

  @ApiProperty({ type: Number, description: 'Deliveries that failed.' })
  deliveryFailureCount: number

  @ApiProperty({
    type: Number,
    description: 'Delivery attempts made, retries included.',
  })
  deliveryAttemptCount: number

  @ApiProperty({
    type: Date,
    required: false,
    description: 'Last time a delivery was attempted.',
  })
  lastDeliveryAttemptAt?: Date

  @ApiProperty({
    type: Date,
    required: false,
    description: 'Last time a delivery succeeded.',
  })
  lastDeliverySuccessAt?: Date

  @ApiProperty({
    type: Date,
    required: false,
    description: 'Last time a delivery failed.',
  })
  lastDeliveryFailureAt?: Date

  @ApiProperty({
    type: [WebhookNoteDTO],
    required: false,
    description: 'Notes textbee added, such as an auto-pause reason.',
  })
  notes?: WebhookNoteDTO[]

  @ApiProperty({
    type: Number,
    example: 2,
    description:
      'Signature scheme of deliveries. 2 means each delivery carries `X-Textbee-Timestamp` and `X-Textbee-Signature` (`t=<timestamp>,v1=<signature>`) as well as `X-Signature`.',
  })
  signatureVersion: number

  @ApiProperty({ type: Date, description: 'When the subscription was created.' })
  createdAt: Date

  @ApiProperty({ type: Date, description: 'When it was last updated.' })
  updatedAt: Date
}

export class WebhookListResponseDTO {
  @ApiProperty({
    type: [WebhookSubscriptionDTO],
    description: 'Your webhook subscriptions. Deleted ones are not returned.',
  })
  data: WebhookSubscriptionDTO[]
}

export class WebhookResponseDTO {
  @ApiProperty({
    type: WebhookSubscriptionDTO,
    description: 'The subscription.',
  })
  data: WebhookSubscriptionDTO
}

export class WebhookDeletedResultDTO {
  @ApiProperty({ type: Boolean, description: 'Whether the delete succeeded.' })
  success: boolean
}

export class WebhookDeletedResponseDTO {
  @ApiProperty({
    type: WebhookDeletedResultDTO,
    description: 'Outcome of the delete.',
  })
  data: WebhookDeletedResultDTO
}

export class WebhookNotificationDTO {
  @ApiProperty({ type: String, description: 'Delivery record id.' })
  _id: string

  @ApiProperty({ type: String, description: 'Subscription this belongs to.' })
  webhookSubscription: string

  @ApiProperty({ enum: WebhookEvent, description: 'Event that was delivered.' })
  event: string

  @ApiProperty({
    // By name: the class is declared further down
    anyOf: [
      { $ref: getSchemaPath('MessageEventPayloadDTO') },
      { $ref: getSchemaPath('DeviceEventPayloadDTO') },
    ],
    description:
      'Exact JSON body textbee POSTed to your endpoint. For DEVICE_OFFLINE and DEVICE_ONLINE it has the shape of DeviceEventPayloadDTO, for every other event that of MessageEventPayloadDTO.',
  })
  payload: object

  @ApiProperty({
    type: String,
    enum: ['pending', 'retrying', 'delivered', 'failed'],
    description:
      'Delivery state. Retrying means textbee will try again. Failed means it gave up: after 3 attempts for a 3xx or a 4xx other than 429, after 7 for a 429, or at once when the subscription ended. After a 5xx, a timeout or a network error the 9th attempt is the last, and the state changes to failed about 30 days after it.',
  })
  computedStatus: string

  @ApiProperty({
    type: String,
    required: false,
    description: 'URL the delivery was sent to when it was attempted.',
  })
  deliveryUrl?: string

  @ApiProperty({
    type: Number,
    description: 'Attempts made for this event.',
  })
  deliveryAttemptCount: number

  @ApiProperty({
    type: Date,
    required: false,
    description: 'When your endpoint accepted the delivery.',
  })
  deliveredAt?: Date

  @ApiProperty({
    type: Date,
    required: false,
    description: 'When the last attempt was made.',
  })
  lastDeliveryAttemptAt?: Date

  @ApiProperty({
    type: Date,
    required: false,
    description: 'When the next retry is due.',
  })
  nextDeliveryAttemptAt?: Date

  @ApiProperty({
    type: Date,
    required: false,
    description: 'When textbee stopped retrying.',
  })
  deliveryAttemptAbortedAt?: Date

  @ApiProperty({
    type: String,
    required: false,
    enum: ['retryable', 'non-retryable'],
    description:
      'Whether the failure is worth retrying. Network errors, timeouts, 429 and 5xx are retryable.',
  })
  errorType?: string

  @ApiProperty({
    type: Number,
    required: false,
    description: 'Status code your endpoint returned on the last attempt.',
  })
  httpStatusCode?: number

  @ApiProperty({
    type: String,
    required: false,
    description: 'First 1000 characters of your endpoint response.',
  })
  responseBody?: string

  @ApiProperty({
    type: String,
    required: false,
    description: 'Idempotency key sent with the delivery.',
  })
  idempotencyKey?: string

  @ApiProperty({ type: Date, description: 'When the event was recorded.' })
  createdAt: Date
}

export class WebhookNotificationPageDTO {
  @ApiProperty({
    type: [WebhookNotificationDTO],
    description: 'Delivery records, newest first.',
  })
  data: WebhookNotificationDTO[]

  @ApiProperty({ type: PaginationMetaDTO, description: 'Pagination info.' })
  meta: PaginationMetaDTO
}

export class WebhookNotificationListResponseDTO {
  @ApiProperty({
    type: WebhookNotificationPageDTO,
    description: 'Delivery records with pagination.',
  })
  data: WebhookNotificationPageDTO
}

export class MessageEventPayloadDTO {
  @ApiProperty({ type: String, description: 'Id of the message.' })
  smsId: string

  @ApiProperty({ type: String, description: 'Text of the message.' })
  message: string

  @ApiProperty({
    type: String,
    description: 'Id of the device that received or sent the message.',
  })
  deviceId: string

  @ApiProperty({
    type: String,
    description: 'Subscription this delivery is for.',
  })
  webhookSubscriptionId: string

  @ApiProperty({
    enum: [
      'MESSAGE_RECEIVED',
      'MESSAGE_SENT',
      'MESSAGE_DELIVERED',
      'MESSAGE_FAILED',
      'UNKNOWN_STATE',
    ],
    description: 'The event.',
  })
  webhookEvent: string

  @ApiProperty({
    type: String,
    description: 'Unique per delivery. A retry of the same delivery keeps it.',
  })
  idempotencyKey: string

  @ApiProperty({
    type: String,
    required: false,
    description:
      'The other party in one standard form: the sender of a received message, the recipient of a sent one. A phone number in E.164 (+15555550123) when it can be read with the SIM country, a short code as digits (8080), a sender name in lower case (mybank), else the digits only. Absent on messages stored before this field existed.',
    example: '+15555550123',
  })
  contactNumber?: string

  @ApiProperty({
    type: String,
    required: false,
    description: 'Sender as the device reported it. MESSAGE_RECEIVED only.',
  })
  sender?: string

  @ApiProperty({
    type: String,
    format: 'date-time',
    required: false,
    description: 'When the message was received. MESSAGE_RECEIVED only.',
  })
  receivedAt?: string

  @ApiProperty({
    type: String,
    required: false,
    description:
      'Recipient as given in the send request. Absent on MESSAGE_RECEIVED.',
  })
  recipient?: string

  @ApiProperty({
    type: String,
    required: false,
    description:
      'Id of the batch the message was sent in. Absent on MESSAGE_RECEIVED.',
  })
  smsBatchId?: string

  @ApiProperty({
    type: String,
    required: false,
    description:
      'Status of the message when the event was created. Absent on MESSAGE_RECEIVED.',
    example: 'sent',
  })
  status?: string

  @ApiProperty({
    type: String,
    format: 'date-time',
    required: false,
    description:
      'When the message was sent. MESSAGE_SENT and MESSAGE_DELIVERED only.',
  })
  sentAt?: string

  @ApiProperty({
    type: String,
    format: 'date-time',
    required: false,
    description: 'When the message was delivered. MESSAGE_DELIVERED only.',
  })
  deliveredAt?: string

  @ApiProperty({
    type: String,
    format: 'date-time',
    required: false,
    description: 'When the message failed. MESSAGE_FAILED only.',
  })
  failedAt?: string

  @ApiProperty({
    type: String,
    required: false,
    description: 'Error code of the failure. MESSAGE_FAILED only.',
  })
  errorCode?: string

  @ApiProperty({
    type: String,
    required: false,
    description:
      'Stable name of errorCode, when textbee knows the code. MESSAGE_FAILED only.',
    example: 'PERMISSION_DENIED',
  })
  errorName?: string

  @ApiProperty({
    type: String,
    required: false,
    description: 'What happened and how to fix it. MESSAGE_FAILED only.',
  })
  errorMessage?: string

  @ApiProperty({
    type: String,
    required: false,
    description:
      'The text the device reported, when it differs from errorMessage. MESSAGE_FAILED only.',
  })
  deviceMessage?: string

  @ApiProperty({
    type: String,
    required: false,
    description:
      'Link to the docs section that explains errorCode. MESSAGE_FAILED only.',
  })
  docsUrl?: string

  @ApiProperty({
    type: SimUsedDTO,
    required: false,
    description:
      'SIM that received or sent the message. Absent until the device reports it.',
  })
  simUsed?: SimUsedDTO
}

export class DeviceEventPayloadDTO {
  @ApiProperty({
    enum: ['DEVICE_OFFLINE', 'DEVICE_ONLINE'],
    description: 'The event, as in every other webhook body.',
  })
  webhookEvent: string

  @ApiProperty({
    enum: ['DEVICE_OFFLINE', 'DEVICE_ONLINE'],
    description: 'The same value as webhookEvent.',
  })
  event: string

  @ApiProperty({ type: String, description: 'Id of the device.' })
  deviceId: string

  @ApiProperty({
    type: String,
    description:
      'Name of the device as the dashboard shows it: your name for it, then brand and model in brackets.',
    example: 'Office device (samsung SM-A346E)',
  })
  deviceName: string

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description:
      'Last heartbeat of the device. For DEVICE_ONLINE this is the heartbeat that ended the offline time.',
  })
  lastHeartbeat: string | null

  @ApiProperty({
    type: String,
    format: 'date-time',
    description: 'Last heartbeat before the device went offline.',
  })
  offlineSince: string

  @ApiProperty({
    type: String,
    format: 'date-time',
    description:
      'When textbee found the device offline (DEVICE_OFFLINE), or when its heartbeat came back (DEVICE_ONLINE).',
  })
  occurredAt: string

  @ApiProperty({
    type: String,
    description: 'Subscription this delivery is for.',
  })
  webhookSubscriptionId: string

  @ApiProperty({
    type: String,
    description: 'Unique per delivery. A retry of the same delivery keeps it.',
  })
  idempotencyKey: string
}
