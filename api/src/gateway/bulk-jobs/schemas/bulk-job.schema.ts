import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'
import { Document, SchemaTypes, Types } from 'mongoose'
import { User } from '../../../users/schemas/user.schema'
import { Device } from '../../schemas/device.schema'
import { SMSBatch } from '../../schemas/sms-batch.schema'
import { ApiKey } from '../../../auth/schemas/api-key.schema'
import { BULK_JOB_STATUSES, BulkJobStatus } from '../bulk-job-state'

export type BulkJobDocument = BulkJob & Document

// A bulk send built from uploaded rows. The rows wait in bulkjobrows until a
// queue worker turns them into messages on one SMS batch.
@Schema({ timestamps: true })
export class BulkJob {
  _id?: Types.ObjectId

  @Prop({ type: SchemaTypes.ObjectId, ref: User.name, required: true })
  user: Types.ObjectId

  @Prop({ type: SchemaTypes.ObjectId, ref: Device.name, required: true })
  device: Types.ObjectId

  @Prop({ type: Number })
  simSlotIndex?: number

  @Prop({ type: Number })
  simSubscriptionId?: number

  @Prop({ type: String, required: true })
  messageTemplate: string

  @Prop({ type: Date })
  scheduledAt?: Date

  @Prop({ type: String, enum: BULK_JOB_STATUSES, default: 'draft' })
  status: BulkJobStatus

  // Every row sent to the rows endpoint, then how each one ended
  @Prop({ type: Number, default: 0 })
  totalRows: number

  @Prop({ type: Number, default: 0 })
  validRows: number

  @Prop({ type: Number, default: 0 })
  duplicateRows: number

  @Prop({ type: Number, default: 0 })
  invalidRows: number

  // Template variables that at least one stored row provides
  @Prop({ type: [String], default: [] })
  variables: string[]

  // Template variables that no stored row provides, kept up to date by
  // each rows call
  @Prop({ type: [String], default: [] })
  unknownVariables: string[]

  // A row with no value for a variable without a default is invalid
  @Prop({ type: Boolean })
  strictVariables?: boolean

  // One id per rows call that was counted. Rows of any other call (one that
  // lost a race with start) are never sent.
  @Prop({ type: [SchemaTypes.ObjectId], default: [] })
  rowCalls: Types.ObjectId[]

  // The rows call that runs now; its id holds its start time
  @Prop({ type: SchemaTypes.ObjectId })
  rowsLock?: Types.ObjectId

  @Prop({ type: SchemaTypes.ObjectId, ref: SMSBatch.name })
  smsBatch?: Types.ObjectId

  // The last row turned into a message, and how many were
  @Prop({ type: SchemaTypes.ObjectId })
  cursor?: Types.ObjectId

  @Prop({ type: Number, default: 0 })
  queuedRows: number

  // Raised by each resume. Only chunks of the current chain run, so a resume
  // racing a running chunk never starts a second chain.
  @Prop({ type: Number, default: 0 })
  chain: number

  // Set while messages may wait with no wave: parked by a pause, or unsent
  // rows of a cancelled or failed job. The sweep reads it instead of the
  // messages.
  @Prop({ type: Boolean })
  hasParked?: boolean

  // Set when every row is a message
  @Prop({ type: Date })
  materializedAt?: Date

  @Prop({ type: Date })
  startedAt?: Date

  @Prop({ type: Date })
  pausedAt?: Date

  // The status a resume returns to
  @Prop({ type: String })
  statusBeforePause?: BulkJobStatus

  @Prop({ type: Date })
  completedAt?: Date

  @Prop({ type: Date })
  cancelledAt?: Date

  @Prop({ type: String })
  error?: string

  // A draft not started by then is deleted
  @Prop({ type: Date })
  expireAt?: Date

  @Prop({ type: String, select: false })
  source?: string

  @Prop({ type: String, select: false })
  client?: string

  @Prop({ type: String, select: false })
  clientVersion?: string

  @Prop({ type: SchemaTypes.ObjectId, ref: ApiKey.name, select: false })
  apiKey?: Types.ObjectId

  createdAt?: Date
  updatedAt?: Date
}

export const BulkJobSchema = SchemaFactory.createForClass(BulkJob)

BulkJobSchema.index({ user: 1, createdAt: -1 })
// Serves the sweep that marks finished jobs completed
BulkJobSchema.index({ status: 1 })
BulkJobSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 })
