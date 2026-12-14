import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'
import { Document, Types } from 'mongoose'
import { MAX_TILES } from '../rules/page-limits'

export type NotificationSettingsDocument = NotificationSettings & Document

@Schema({ _id: false })
export class NotificationRollout {
  /** Share of accounts on the new system, 0 to 100. See rules/rollout.ts. */
  @Prop({ type: Number, min: 0, max: 100 })
  percent?: number

  /** Start of the comparison between the two groups. */
  @Prop({ type: Date })
  startedAt?: Date
}

const NotificationRolloutSchema =
  SchemaFactory.createForClass(NotificationRollout)

// A single document. Two of these flags are easy to confuse and must not be:
//
//   engineEnabled  chooses WHICH implementation renders. False means the
//                  dashboard keeps showing the original hardcoded banners, for
//                  everybody but the listed accounts and the rollout share. It is
//                  the shipped default.
//   globalEnabled  decides whether ANY message shows once the engine is live.
//                  False silences even past-due and verification warnings, so it
//                  is a kill switch, not a rollback.
// Explicit: pluralising the class name would give 'notificationsettings', which
// is not the collection the engine flag is written to.
@Schema({ timestamps: true, collection: 'dashboardnotificationsettings' })
export class NotificationSettings {
  _id?: Types.ObjectId

  /** Only one settings document exists; this pins it. */
  @Prop({ type: String, required: true, unique: true, default: 'default' })
  scope: string

  @Prop({ type: Boolean, default: false })
  engineEnabled: boolean

  // Forces the engine on for named accounts while everyone else stays on the
  // legacy path, so it can be proven against production data with an audience
  // of one. Checked only while engineEnabled is false.
  @Prop({ type: [String], default: [] })
  engineEnabledForUserIds: string[]

  /** Absent means 0 percent. Checked only while engineEnabled is false. */
  @Prop({ type: NotificationRolloutSchema })
  rollout?: NotificationRollout

  @Prop({ type: Boolean, default: true })
  globalEnabled: boolean

  /** On one page. As many as the default notifications can need. */
  @Prop({ type: Number, default: 7, min: 1, max: MAX_TILES })
  maxTilesAtOnce: number

  @Prop({ type: Number, default: 1 })
  maxModalsPerLoad: number

  /** Operational alerts are exempt from the tile cap, but still take a slot. */
  @Prop({ type: Boolean, default: true })
  systemBypassesCap: boolean

  // Moved here from a build-time constant in the dashboard, so the outdated-app
  // prompt follows a release without a redeploy.
  @Prop({ type: Number, default: 20 })
  latestAppVersionCode: number

  /**
   * When they were all stored, or not needed. Once set, they are never stored
   * again, also after an operator deletes every notification.
   */
  @Prop({ type: Date })
  defaultNoticesAt?: Date

  /**
   * The version of the default notices this install has seen. Notices added in
   * a later version are stored once, and only on an install that stored the
   * defaults. Absent on an install from before versions: 1.
   */
  @Prop({ type: Number })
  defaultNoticesVersion?: number

  /** Shown with the code, as "2.9.0 (build 20)". */
  @Prop({ type: String })
  latestAppVersionName?: string
}

export const NotificationSettingsSchema =
  SchemaFactory.createForClass(NotificationSettings)
