import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'
import { Document, SchemaTypes, Types } from 'mongoose'
import { User } from '../../users/schemas/user.schema'

export type MessageTemplateDocument = MessageTemplate & Document

export const TEMPLATE_NAME_COLLATION = { locale: 'en', strength: 2 } as const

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
// The list order: last used first, never used last, then name. The list
// query uses the same collation, so names sort without regard to case.
MessageTemplateSchema.index(
  { user: 1, lastUsedAt: -1, name: 1, _id: 1 },
  { collation: TEMPLATE_NAME_COLLATION },
)
