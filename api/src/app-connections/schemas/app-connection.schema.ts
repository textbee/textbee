import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'
import { Document, SchemaTypes, Types } from 'mongoose'
import { User } from '../../users/schemas/user.schema'

export type AppConnectionDocument = AppConnection & Document

// completed: a cancelled request whose cancel reached the MCP server
export const APP_CONNECTION_STATUSES = [
  'pending',
  'approved',
  'denied',
  'collecting',
  'collected',
  'completed',
  'expired',
] as const
export type AppConnectionStatus = (typeof APP_CONNECTION_STATUSES)[number]

// known: textbee knows the app. web: an https app textbee does not know.
// local: an address on the user's computer. app: a desktop app scheme.
export const APP_CONNECTION_KINDS = ['known', 'web', 'local', 'app'] as const
export type AppConnectionKind = (typeof APP_CONNECTION_KINDS)[number]

// One AI app's request to connect to an account, from start to key collection.
// A collected request stays as the record of the connection.
@Schema({ timestamps: true, collection: 'appconnections' })
export class AppConnection {
  _id?: Types.ObjectId

  // The random id in URLs; never the database id
  @Prop({ type: String, required: true })
  publicId: string

  // SHA-256 of the collect token that only the MCP server holds
  @Prop({ type: String, required: true })
  collectTokenSha256: string

  // SHA-256 of the latest approval secret; a repeat click replaces it
  @Prop({ type: String })
  approvalSecretSha256?: string

  @Prop({ type: String, enum: APP_CONNECTION_STATUSES, required: true })
  status: AppConnectionStatus

  // How the MCP server named the app
  @Prop({ type: String, required: true })
  appName: string

  @Prop({ type: Boolean, required: true })
  nameConfirmed: boolean

  // The name the app gave itself, when textbee cannot confirm it
  @Prop({ type: String })
  claimedName?: string

  @Prop({ type: String, enum: APP_CONNECTION_KINDS, required: true })
  kind: AppConnectionKind

  // The host of a published app identity that textbee does not know
  @Prop({ type: String })
  identityHost?: string

  // The host or scheme the user returns to, as the page shows it
  @Prop({ type: String, required: true })
  returnHost: string

  // The MCP server's hash of the app's client id, for counts per app
  @Prop({ type: String, required: true })
  clientKey: string

  // The MCP page the browser goes to after a decision
  @Prop({ type: String, required: true })
  returnUrl: string

  // The account that allowed or cancelled
  @Prop({ type: SchemaTypes.ObjectId, ref: User.name })
  user?: Types.ObjectId

  @Prop({ type: Date })
  decidedAt?: Date

  @Prop({ type: Date })
  collectedAt?: Date

  // The key the collect made
  @Prop({ type: SchemaTypes.ObjectId, ref: 'ApiKey' })
  apiKey?: Types.ObjectId

  // Country of the browser that allowed, from the edge header
  @Prop({ type: String })
  approvedFromCountry?: string

  @Prop({ type: Date, required: true })
  expiresAt: Date

  // The TTL index removes a request that was never collected at this time
  @Prop({ type: Date })
  deleteAt?: Date

  createdAt?: Date
  updatedAt?: Date
}

export const AppConnectionSchema = SchemaFactory.createForClass(AppConnection)

AppConnectionSchema.index({ publicId: 1 }, { unique: true })
AppConnectionSchema.index({ user: 1, createdAt: -1 })
AppConnectionSchema.index({ deleteAt: 1 }, { expireAfterSeconds: 0 })
