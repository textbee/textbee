import { Types } from 'mongoose'
import {
  ChannelSwitch,
  DeviceAlertSettings,
} from '../rules/device-alert-settings'

// One way to tell an owner about a device. A new channel is one class with
// this shape, listed in DeviceAlertsModule, plus its switch in textbee-admin.
// Its switches live under settings.channels[key].

export const DEVICE_ALERT_CHANNELS = Symbol('DEVICE_ALERT_CHANNELS')

export interface AlertDevice {
  _id: Types.ObjectId
  user: Types.ObjectId
  name?: string
  brand?: string
  model?: string
  lastHeartbeat?: Date | null
}

export interface AlertAccount {
  _id: Types.ObjectId
  email?: string
  emailPreferences?: { productEmails?: boolean }
  notificationPreferences?: { deviceOfflineEmail?: boolean }
}

export interface DeviceAlertEvent {
  account: AlertAccount
  device: AlertDevice
  /** The last heartbeat before the device went quiet. */
  offlineSince: Date
  /** When the device went offline (offline check) or came back (heartbeat). */
  occurredAt: Date
  settings: DeviceAlertSettings
}

/** What a channel did. A channel that returns nothing sent its message. */
export type ChannelSendResult = 'sent' | 'skipped'

export interface DeviceAlertChannel {
  readonly key: string
  /** The switches when the settings document has none. */
  readonly defaults: ChannelSwitch
  /** Throws when the message could not go out. */
  offline(event: DeviceAlertEvent): Promise<ChannelSendResult | void>
  /** Absent: the channel has no back-online message. */
  online?(event: DeviceAlertEvent): Promise<ChannelSendResult | void>
}
