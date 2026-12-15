import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'
import { Document, SchemaTypes, Types } from 'mongoose'
import { User } from '../../users/schemas/user.schema'

export type MessageTemplateDocument = MessageTemplate & Document

// A saved message text. {{ name }} variables use the bulk job renderer.
@Schema({ timestamps: true })
export class MessageTemplate {
  _id?: Types.ObjectId

  @Prop({ type: SchemaTypes.ObjectId, ref: User.name, required: true })
  user: Types.ObjectId

  @Prop({ type: String, required: true })
  name: string

  @Prop({ type: String, required: true })
  body: string

  @Prop({ type: Date })
  lastUsedAt?: Date

  @Prop({ type: Number, default: 0 })
  useCount: number

  createdAt?: Date
  updatedAt?: Date
}

export const MessageTemplateSchema =
  SchemaFactory.createForClass(MessageTemplate)

MessageTemplateSchema.index({ user: 1, name: 1 }, { unique: true })
