import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'
import { Document, SchemaTypes, Types } from 'mongoose'
import { User } from '../../users/schemas/user.schema'
import { Device } from '../../gateway/schemas/device.schema'
import { WebhookEvent } from '../webhook-event.enum'

export type WebhookSubscriptionDocument = WebhookSubscription & Document

@Schema({ timestamps: true })
export class WebhookSubscription {
  _id?: Types.ObjectId

  @Prop({ type: SchemaTypes.ObjectId, ref: User.name, required: true })
  user: User

  @Prop({ type: String, maxlength: 64, trim: true })
  name?: string

  @Prop({ type: Boolean, default: true })
  isActive: boolean

  @Prop({ type: [String], default: [WebhookEvent.MESSAGE_RECEIVED] })
  events: string[]

  // Only messages handled by these devices are delivered. Empty or missing
  // means every device on the account.
  @Prop({
    type: [{ type: SchemaTypes.ObjectId, ref: Device.name }],
    default: [],
  })
  deviceIds: Types.ObjectId[]

  @Prop({ type: String, required: true })
  deliveryUrl: string

  @Prop({ type: String, required: true })
  signingSecret: string

  @Prop({ type: Number, default: 0 })
  successfulDeliveryCount: number

  @Prop({ type: Number, default: 0 })
  deliveryFailureCount: number
  @Prop({ type: Number, default: 0 })
  deliveryAttemptCount: number

  @Prop({ type: Date })
  lastDeliveryAttemptAt: Date

  @Prop({ type: Date })
  lastDeliverySuccessAt: Date

  @Prop({ type: Date })
  lastDeliveryFailureAt: Date

  // Set when a user re-enables a previously disabled webhook. Used to prevent
  // the auto-disable cron from immediately disabling again due to historical
  // failures still within the lookback window.
  @Prop({ type: Date })
  lastEnabledAt?: Date

  @Prop({
    type: [{ at: { type: Date }, text: { type: String } }],
    default: [],
  })
  notes: { at: Date; text: string }[]

  @Prop({ type: Date })
  deletedAt?: Date

  // The API key that created it, when one did. Absent on webhooks made in a
  // dashboard session and on webhooks made before this field existed.
  @Prop({ type: SchemaTypes.ObjectId })
  createdByApiKey?: Types.ObjectId

  // The clientKey of the connected app that created it. It stays the same
  // when the app connects again and when its old key is deleted. Absent on
  // webhooks that no app created or that were made before this field existed.
  @Prop({ type: String })
  createdByClientKey?: string

  // True while the address comes from anyone but the app that created the
  // webhook, so that a 410 from it does not delete the webhook.
  @Prop({ type: Boolean })
  addressChangedByOther?: boolean
}

export const WebhookSubscriptionSchema =
  SchemaFactory.createForClass(WebhookSubscription)

// Replaces the legacy `{ user, events }` unique index. Multiple subscriptions
// per user are allowed; this compound index keeps the per-event fan-out query
// in `deliverNotification` fast.
WebhookSubscriptionSchema.index({ user: 1, isActive: 1, events: 1 })
