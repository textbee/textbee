import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'
import { Document, SchemaTypes, Types } from 'mongoose'

export type NotificationDailyStatsDocument = NotificationDailyStats & Document

// One document per UTC day of engine counters. The feed request path never
// writes here: notification-metrics.service.ts keeps counters in process and
// flushes them on a timer.
//
// Per-record maps are keyed by the record's _id hex, never by its key. Keys are
// operator-authored, and a dot or a dollar in one would rewrite the wrong path.

@Schema({ _id: false })
export class NotificationLatencyBuckets {
  @Prop({ type: Number, default: 0 })
  lt50: number

  @Prop({ type: Number, default: 0 })
  lt150: number

  @Prop({ type: Number, default: 0 })
  lt500: number

  @Prop({ type: Number, default: 0 })
  lt1500: number

  @Prop({ type: Number, default: 0 })
  gte1500: number
}

const NotificationLatencyBucketsSchema = SchemaFactory.createForClass(
  NotificationLatencyBuckets,
)

@Schema({ _id: false })
export class NotificationCoverage {
  @Prop({ type: Number })
  accounts?: number

  @Prop({ type: Number })
  rollupComputed?: number

  @Prop({ type: Number })
  milestoneFirstSms?: number

  @Prop({ type: Number })
  stateRows?: number

  @Prop({ type: Date })
  at?: Date
}

const NotificationCoverageSchema =
  SchemaFactory.createForClass(NotificationCoverage)

// Named explicitly: this collection is also read outside this service.
@Schema({ timestamps: true, collection: 'dashboardnotificationdailystats' })
export class NotificationDailyStats {
  _id?: Types.ObjectId

  /** UTC day, as 2026-10-26. The flush upserts on it. */
  @Prop({ type: String, required: true, unique: true })
  day: string

  /** Every feed request, including the errored ones. */
  @Prop({ type: Number, default: 0 })
  feeds: number

  @Prop({ type: Number, default: 0 })
  feedsEngineOff: number

  @Prop({ type: Number, default: 0 })
  feedsGlobalOff: number

  @Prop({ type: Number, default: 0 })
  feedsNoCandidates: number

  /** Engine on and candidates existed, but nothing passed the rules. */
  @Prop({ type: Number, default: 0 })
  feedsZeroServed: number

  @Prop({ type: Number, default: 0 })
  feedsErrored: number

  // Recorded only for feeds where the engine evaluated candidates. For the
  // mean, divide by the sum of the latencyBuckets counts, not by feeds. A zero
  // sum means there are no samples for the day.
  @Prop({ type: Number, default: 0 })
  latencyMsTotal: number

  @Prop({ type: NotificationLatencyBucketsSchema, default: () => ({}) })
  latencyBuckets?: NotificationLatencyBuckets

  @Prop({ type: Number, default: 0 })
  candidateCacheHits: number

  @Prop({ type: Number, default: 0 })
  candidateCacheMisses: number

  /**
   * Feeds that held the notification. A page can still hide it: it may be for
   * other pages, or over the limit of tiles. impressionsById counts real views.
   */
  @Prop({ type: SchemaTypes.Mixed, default: () => ({}) })
  servedById?: Record<string, number>

  /** Keyed `${idHex}:${reason}`. */
  @Prop({ type: SchemaTypes.Mixed, default: () => ({}) })
  filteredByIdReason?: Record<string, number>

  @Prop({ type: SchemaTypes.Mixed, default: () => ({}) })
  filteredByReason?: Record<string, number>

  /**
   * Feeds in which one lookup failed, by its name. The feed was still served,
   * without the notifications that need it.
   */
  @Prop({ type: SchemaTypes.Mixed, default: () => ({}) })
  failedLookups?: Record<string, number>

  /** Attribute keys with dots replaced by underscores, so they are writable. */
  @Prop({ type: SchemaTypes.Mixed, default: () => ({}) })
  unknownAttrs?: Record<string, number>

  @Prop({ type: SchemaTypes.Mixed, default: () => ({}) })
  impressionsById?: Record<string, number>

  @Prop({ type: SchemaTypes.Mixed, default: () => ({}) })
  clicksById?: Record<string, number>

  @Prop({ type: SchemaTypes.Mixed, default: () => ({}) })
  dismissesById?: Record<string, number>

  @Prop({ type: SchemaTypes.Mixed, default: () => ({}) })
  migratedDismissesById?: Record<string, number>

  @Prop({ type: NotificationCoverageSchema, default: () => ({}) })
  coverage?: NotificationCoverage
}

export const NotificationDailyStatsSchema = SchemaFactory.createForClass(
  NotificationDailyStats,
)
