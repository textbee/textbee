import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'
import { Document, Schema as MongooseSchema, SchemaTypes, Types } from 'mongoose'
import { Device } from './device.schema'
import { SMSBatch } from './sms-batch.schema'
import { User } from '../../users/schemas/user.schema'
import { SimUsed } from '../sim-report'
import { ErrorHistoryEntry } from '../error-history'

export type SMSDocument = SMS & Document

const ErrorHistoryEntrySchema = new MongooseSchema(
  {
    code: String,
    message: String,
    at: Date,
    source: String,
    backfilled: Boolean,
    deliveryReport: Boolean,
  },
  { _id: false },
)

@Schema({ timestamps: true })
export class SMS {
  _id?: Types.ObjectId

  // No single-field index: user is the prefix of two compound indexes below
  @Prop({ type: SchemaTypes.ObjectId, ref: User.name, required: true })
  user: User | Types.ObjectId

  @Prop({ type: SchemaTypes.ObjectId, ref: Device.name, required: true })
  device: Device | Types.ObjectId

  @Prop({ type: SchemaTypes.ObjectId, ref: SMSBatch.name })
  smsBatch: SMSBatch | Types.ObjectId

  @Prop({ type: String })
  message: string

  @Prop({ type: Boolean, default: false })
  encrypted: boolean

  @Prop({ type: String })
  encryptedMessage: string

  @Prop({ type: String, required: true })
  type: string

  // fields for incoming messages
  @Prop({ type: String })
  sender: string

  @Prop({ type: Date })
  receivedAt: Date

  // fields for outgoing messages
  @Prop({ type: String })
  recipient: string

  @Prop({ type: Date })
  requestedAt: Date

  // The other party's number in standard form (recipient for sent, sender
  // for received). See contact-number.ts. Absent on rows stored before it.
  @Prop({ type: String })
  contactNumber?: string

  // When the queue is due to hand this message to the push service; set for
  // queued messages that wait server-side first (paced waves, scheduled sends)
  @Prop({ type: Date })
  dispatchDueAt?: Date

  @Prop({ type: Date })
  dispatchedAt: Date

  // How many times the message has been handed to the push service
  @Prop({ type: Number })
  dispatchAttempts?: number

  // Reported by the phone: when it got the push, and when it called the radio
  @Prop({ type: Date })
  pushReceivedAt?: Date

  @Prop({ type: Date })
  sendAttemptedAt?: Date

  @Prop({ type: Date })
  sentAt: Date

  @Prop({ type: Date })
  deliveredAt: Date

  @Prop({ type: Date })
  failedAt: Date

  // Set when a cancelled bulk job stopped the message before it went to the phone
  @Prop({ type: Date })
  cancelledAt?: Date
  
  @Prop({ type: String, required: false })
  errorCode: string

  @Prop({ type: String, required: false })
  errorMessage: string

  // Every failure the message had, oldest first, kept after it recovers
  @Prop({ type: [ErrorHistoryEntrySchema], default: undefined })
  issueHistory?: ErrorHistoryEntry[]

  // @Prop({ type: String })
  // failureReason: string

  @Prop({ type: String, default: 'pending' })
  status:
    | 'pending'
    | 'dispatched'
    | 'sent'
    | 'delivered'
    | 'failed'
    | 'unknown'
    | 'received'
    | 'cancelled'

  // The SIM requested by the caller, not necessarily the one used
  @Prop({ type: Number, required: false })
  simSubscriptionId?: number

  // The SIM slot requested by the caller. The subscription id it was mapped to
  // for older apps is metadata.simMappedSubscriptionId.
  @Prop({ type: Number, required: false })
  simSlotIndex?: number

  // The SIM the phone reports it used; absent from builds that do not report it
  @Prop({
    type: {
      subscriptionId: Number,
      slotIndex: Number,
      carrierName: String,
      displayName: String,
      countryIso: String,
      mcc: String,
      mnc: String,
    },
    _id: false,
  })
  simUsed?: SimUsed

  // misc metadata for debugging, not part of the public message shape
  @Prop({ type: Object, select: false })
  metadata: Record<string, any>

  // received while the account was over its plan limit
  @Prop({ type: Boolean })
  overLimit?: boolean

  // upload time, kept when createdAt is moved back to receivedAt
  @Prop({ type: Date })
  originalCreatedAt?: Date

  // set by { timestamps: true }; declared here for typing only, no @Prop
  createdAt?: Date
  updatedAt?: Date
}

export const SMSSchema = SchemaFactory.createForClass(SMS)


SMSSchema.index({ device: 1, type: 1, receivedAt: -1 })
SMSSchema.index({ user: 1, createdAt: -1, type: 1 })
// Serves account-level keyset pagination: the sort is (createdAt, _id) and no
// other index can supply it. Build on Atlas before deploying; autoIndex would
// otherwise build it at boot.
SMSSchema.index({ user: 1, createdAt: -1, _id: -1 })
// Serves the per-device recovery poll and its count on every heartbeat.
// Build on Atlas before deploying.
SMSSchema.index({ device: 1, status: 1, requestedAt: -1 })
// Serves the sweep for messages no phone collected. Only rows that carry a
// claim time are in it. Build on Atlas before deploying.
SMSSchema.index(
  { status: 1, 'metadata.claimableAt': 1 },
  { partialFilterExpression: { 'metadata.claimableAt': { $exists: true } } },
)
// Serves the resume of a paused bulk job: its parked messages in id order.
// Only parked rows are in it. Build on Atlas before deploying.
SMSSchema.index(
  { smsBatch: 1, _id: 1 },
  {
    name: 'smsBatch_1__id_1_bulkParked',
    partialFilterExpression: { 'metadata.bulkParked': true },
  },
)
// Serves the count of cancelled messages that the plan quota leaves out.
// Only cancelled rows are in it. Build on Atlas before deploying.
SMSSchema.index(
  { user: 1, createdAt: -1 },
  {
    name: 'user_1_createdAt_-1_cancelled',
    partialFilterExpression: { status: 'cancelled' },
  },
)
// Serves the contact filter on the account message list. Only rows that
// carry contactNumber are in it. Build on Atlas before deploying.
SMSSchema.index(
  { user: 1, contactNumber: 1, createdAt: -1 },
  { partialFilterExpression: { contactNumber: { $exists: true } } },
)
