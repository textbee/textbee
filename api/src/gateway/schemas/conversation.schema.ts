import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'
import { Document, SchemaTypes, Types } from 'mongoose'
import { User } from '../../users/schemas/user.schema'
import { Device } from './device.schema'

export type ConversationDocument = Conversation & Document

// One row per account and contact: the newest message and the read state.
// Written next to every SMS insert (see conversation-summary.ts), so the
// list never scans messages.
@Schema({ timestamps: true, collection: 'conversations' })
export class Conversation {
  _id?: Types.ObjectId

  @Prop({ type: SchemaTypes.ObjectId, ref: User.name, required: true })
  user: User | Types.ObjectId

  // Same form as SMS.contactNumber
  @Prop({ type: String, required: true })
  contactNumber: string

  @Prop({ type: SchemaTypes.ObjectId })
  lastMessageId?: Types.ObjectId

  @Prop({ type: Date })
  lastMessageAt?: Date

  @Prop({ type: String })
  lastDirection?: 'sent' | 'received'

  @Prop({ type: SchemaTypes.ObjectId, ref: Device.name })
  lastDeviceId?: Device | Types.ObjectId

  // Every device with a message in this conversation. The list and the
  // device filter read it. A device delete pulls its id.
  @Prop({
    type: [{ type: SchemaTypes.ObjectId, ref: Device.name }],
    default: undefined,
  })
  deviceIds?: Types.ObjectId[]

  @Prop({ type: Date })
  lastReceivedAt?: Date

  @Prop({ type: Date })
  lastReadAt?: Date

  @Prop({ type: Boolean, default: false })
  unread: boolean

  // Moves on with every write; the device repair writes only when unchanged
  @Prop({ type: Number })
  rev?: number

  createdAt?: Date
  updatedAt?: Date
}

export const ConversationSchema = SchemaFactory.createForClass(Conversation)

ConversationSchema.index({ user: 1, contactNumber: 1 }, { unique: true })
// Serves the list: newest first, keyset on (lastMessageAt, _id)
ConversationSchema.index({ user: 1, lastMessageAt: -1, _id: -1 })
// Finds the rows of a deleted device
ConversationSchema.index({ user: 1, deviceIds: 1 })
// Serves the unread count. Only unread rows are in it.
ConversationSchema.index(
  { user: 1, unread: 1 },
  { partialFilterExpression: { unread: true } },
)
