import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'
import { Document, SchemaTypes, Types } from 'mongoose'
import { User } from '../../users/schemas/user.schema'

export type ConversationRepairDocument = ConversationRepair & Document

// A device whose conversation repair has not finished. Written before the
// first job is queued and deleted after the last batch, so a lost or failed
// job is queued again by ConversationRepairTask.
@Schema({ timestamps: true, collection: 'conversationrepairs' })
export class ConversationRepair {
  _id?: Types.ObjectId

  @Prop({ type: SchemaTypes.ObjectId, ref: User.name, required: true })
  user: User | Types.ObjectId

  // The deleted device; not a ref, since the device is gone
  @Prop({ type: SchemaTypes.ObjectId, required: true })
  deviceId: Types.ObjectId

  // The next batch to run
  @Prop({ type: Number, default: 0 })
  step: number

  createdAt?: Date
  updatedAt?: Date
}

export const ConversationRepairSchema =
  SchemaFactory.createForClass(ConversationRepair)

ConversationRepairSchema.index({ deviceId: 1 }, { unique: true })
// Finds repairs that made no progress for a while
ConversationRepairSchema.index({ updatedAt: 1 })
