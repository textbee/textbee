import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'
import { Document, Types } from 'mongoose'

export type DeviceAlertLogDocument = DeviceAlertLog & Document

export const DEVICE_ALERT_LOG_TTL_SECONDS = 90 * 24 * 60 * 60

export type DeviceAlertLogEvent = 'offline' | 'online' | 'skipped'

/** 'retry': failed, and one more try is planned. */
export type ChannelResult = 'sent' | 'skipped' | 'failed' | 'retry'

export interface ChannelOutcome {
  channel: string
  result: ChannelResult
}

// One entry per decision of the offline alerts. Entries are only added.
@Schema({ collection: 'devicealertlogs', versionKey: false })
export class DeviceAlertLog {
  @Prop({ type: Types.ObjectId, required: true })
  user: Types.ObjectId

  @Prop({ type: Types.ObjectId, required: true })
  device: Types.ObjectId

  @Prop({ type: String, required: true })
  event: DeviceAlertLogEvent

  /** The start of the offline episode. */
  @Prop({ type: Date })
  since?: Date

  @Prop({ type: Date, required: true })
  at: Date

  @Prop({
    type: [{ channel: String, result: String, _id: false }],
    default: undefined,
  })
  channels?: ChannelOutcome[]

  /** Why no alert went out. Only on 'skipped'. */
  @Prop({ type: String })
  reason?: string

  /** The second try of the channels that failed. */
  @Prop({ type: Boolean })
  retry?: boolean

  /** How long the device was offline. Only on 'online'. */
  @Prop({ type: Number })
  durationMs?: number
}

export const DeviceAlertLogSchema = SchemaFactory.createForClass(DeviceAlertLog)

DeviceAlertLogSchema.index(
  { at: -1 },
  { expireAfterSeconds: DEVICE_ALERT_LOG_TTL_SECONDS },
)
// _id breaks ties of one run, so list pages sort on the index alone
DeviceAlertLogSchema.index({ event: 1, at: -1, _id: -1 })
DeviceAlertLogSchema.index({ device: 1, at: -1 })
DeviceAlertLogSchema.index({ user: 1, at: -1 })
