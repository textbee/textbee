import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'
import { Document, SchemaTypes, Types } from 'mongoose'

export type BulkJobRowDocument = BulkJobRow & Document

// One recipient of a bulk job, kept until 7 days after the job ends
@Schema({ timestamps: false })
export class BulkJobRow {
  _id?: Types.ObjectId

  @Prop({ type: SchemaTypes.ObjectId, required: true })
  job: Types.ObjectId

  // The rows call that added it; see BulkJob.rowCalls
  @Prop({ type: SchemaTypes.ObjectId, required: true })
  call: Types.ObjectId

  // Digits with a leading plus when one was typed
  @Prop({ type: String, required: true })
  phone: string

  // Same form as the message contactNumber; one row per number and job
  @Prop({ type: String, required: true })
  contactNumber: string

  // Only the template's variables
  @Prop({ type: Object })
  vars?: Record<string, string>

  // The message id, assigned once so a repeated worker run inserts nothing twice
  @Prop({ type: SchemaTypes.ObjectId })
  smsId?: Types.ObjectId

  @Prop({ type: Date })
  expireAt?: Date
}

export const BulkJobRowSchema = SchemaFactory.createForClass(BulkJobRow)

BulkJobRowSchema.index({ job: 1, contactNumber: 1 }, { unique: true })
BulkJobRowSchema.index({ job: 1, _id: 1 })
BulkJobRowSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 })
