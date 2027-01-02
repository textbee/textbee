import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'
import { Document, SchemaTypes, Types } from 'mongoose'
import { Device } from './device.schema'
import { User } from '../../users/schemas/user.schema'
import { ApiKey } from '../../auth/schemas/api-key.schema'

export type SMSBatchDocument = SMSBatch & Document

@Schema({ timestamps: true })
export class SMSBatch {
  _id?: Types.ObjectId

  @Prop({ type: SchemaTypes.ObjectId, ref: User.name, required: true, index: true })
  user: User | Types.ObjectId

  @Prop({ type: SchemaTypes.ObjectId, ref: Device.name })
  device: Device

  @Prop({ type: String })
  message: string

  @Prop({ type: Boolean, default: false })
  encrypted: boolean

  @Prop({ type: String })
  encryptedMessage: string

  @Prop({ type: Number })
  recipientCount: number

  @Prop({ type: String })
  recipientPreview: string

  // Counters are recalculated from the batch's messages
  @Prop({ type: Number, default: 0 })
  successCount: number

  @Prop({ type: Number, default: 0 })
  failureCount: number

  @Prop({ type: Number })
  pendingCount: number

  @Prop({ type: Number })
  dispatchedCount: number

  @Prop({ type: Number })
  sentCount: number

  @Prop({ type: Number })
  deliveredCount: number

  @Prop({ type: Number })
  unknownCount: number

  // Messages of a cancelled bulk job that never went to the phone
  @Prop({ type: Number })
  cancelledCount: number

  @Prop({ type: String, default: 'pending' })
  status:
    | 'pending'
    | 'processing'
    | 'completed'
    | 'partial_success'
    | 'failed'
    | 'unknown'
    | 'cancelled'

  @Prop({ type: String })
  error: string

  @Prop({ type: Date })
  completedAt: Date

  @Prop({ type: Date })
  statusCheckedAt: Date

  // misc metadata for debugging
  @Prop({ type: Object })
  metadata: Record<string, any>

  @Prop({ type: String, select: false })
  source?: string

  @Prop({ type: String, select: false })
  client?: string

  @Prop({ type: String, select: false })
  clientVersion?: string

  @Prop({ type: SchemaTypes.ObjectId, ref: ApiKey.name, select: false })
  apiKey?: Types.ObjectId
}

export const SMSBatchSchema = SchemaFactory.createForClass(SMSBatch)

SMSBatchSchema.index({ user: 1, createdAt: -1 })
