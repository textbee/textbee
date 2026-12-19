import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'
import { Document, SchemaTypes } from 'mongoose'

export type DeviceAlertSettingDocument = DeviceAlertSetting & Document

export const DEVICE_ALERT_SETTINGS_KEY = 'default'

// One document, keyed 'default'. The admin app writes it and this API only
// reads it, through resolveDeviceAlertSettings. The collection name is shared,
// so it is set explicitly.
@Schema({ collection: 'devicealertsettings', strict: false })
export class DeviceAlertSetting {
  @Prop({ type: String, required: true })
  key: string

  @Prop({ type: Boolean })
  enabled?: boolean

  @Prop({ type: Number })
  offlineAfterMinutes?: number

  @Prop({ type: Number })
  repeatAfterMinutes?: number

  @Prop({ type: Number })
  minVersionCode?: number

  @Prop({ type: Number })
  watchWindowDays?: number

  @Prop({ type: Number })
  maxAlertsPerAccountPerDay?: number

  @Prop({ type: [String], default: undefined })
  plans?: string[]

  // { email: { enabled, backOnline }, inApp: { enabled }, ... }
  @Prop({ type: SchemaTypes.Mixed })
  channels?: Record<string, { enabled?: boolean; backOnline?: boolean }>

  // Only devices that reported at or after this get alerts. Set by the first
  // run, so devices already offline at launch never alert.
  @Prop({ type: Date })
  alertsSince?: Date

  // Start of the last run of the check. Written by this API. A longer gap than
  // RUN_GAP_MS moves alertsSince to the next run.
  @Prop({ type: Date })
  lastRunAt?: Date

  @Prop({ type: Date })
  updatedAt?: Date

  @Prop({ type: String })
  updatedBy?: string
}

export const DeviceAlertSettingSchema =
  SchemaFactory.createForClass(DeviceAlertSetting)
