import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'
import { Document, SchemaTypes, Types } from 'mongoose'
import { User } from '../../users/schemas/user.schema'

export type IdempotencyKeyDocument = IdempotencyKey & Document

export const IDEMPOTENCY_KEY_TTL_SECONDS = 24 * 60 * 60

export const IDEMPOTENCY_STATES = ['in_progress', 'completed'] as const
export type IdempotencyState = (typeof IDEMPOTENCY_STATES)[number]

// One send request made with an Idempotency-Key, kept so a retry of it can be
// answered without sending again.
// minimize off so a stored response keeps its empty objects.
@Schema({ collection: 'idempotencykeys', timestamps: false, minimize: false })
export class IdempotencyKey {
  _id?: Types.ObjectId

  @Prop({ type: SchemaTypes.ObjectId, ref: User.name, required: true })
  user: User | Types.ObjectId

  @Prop({ type: String, required: true })
  key: string

  // sha256 of the route and the body, so a key reused for another request is
  // refused instead of replayed.
  @Prop({ type: String, required: true })
  requestHash: string

  @Prop({ type: String, enum: IDEMPOTENCY_STATES, required: true })
  state: IdempotencyState

  @Prop({ type: Number })
  responseStatus?: number

  @Prop({ type: SchemaTypes.Mixed })
  responseBody?: unknown

  @Prop({ type: Date, required: true })
  createdAt: Date

  // Refreshed while the request runs, so a slow request is not taken for one
  // that died.
  @Prop({ type: Date })
  heartbeatAt?: Date
}

export const IdempotencyKeySchema = SchemaFactory.createForClass(IdempotencyKey)

// A key is claimed by an insert, so the unique index is what makes two
// concurrent requests with one key impossible.
IdempotencyKeySchema.index({ user: 1, key: 1 }, { unique: true })
IdempotencyKeySchema.index(
  { createdAt: 1 },
  { expireAfterSeconds: IDEMPOTENCY_KEY_TTL_SECONDS },
)
