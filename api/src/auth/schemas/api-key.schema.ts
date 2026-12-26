import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'
import { Document, SchemaTypes, Types } from 'mongoose'
import { User } from '../../users/schemas/user.schema'

export type ApiKeyDocument = ApiKey & Document

// A key the server made for one phone when the phone signed in
export const DEVICE_LINK_KEY_SOURCE = 'device-link'
// A key the server made for one AI app that the user allowed
export const APP_CONNECTION_KEY_SOURCE = 'app-connection'
export const API_KEY_SOURCES = [DEVICE_LINK_KEY_SOURCE, APP_CONNECTION_KEY_SOURCE] as const
export type ApiKeySource = (typeof API_KEY_SOURCES)[number]
// An app connection key with its own route list in key-scope.ts
export const SHEETS_APP_SCOPE = 'sheets'
export const APP_SCOPES = [SHEETS_APP_SCOPE] as const
export type AppScope = (typeof APP_SCOPES)[number]
// Keys the server made, not keys for the user's own code. They do not count
// as the account's API keys.
export const SERVER_MADE_KEY_SOURCES: readonly string[] = API_KEY_SOURCES
// A sign-in key revoked because another install took its device over
export const REPLACED_INSTALL_REVOKE = 'replaced-install'

@Schema({ timestamps: true })
export class ApiKey {
  _id?: Types.ObjectId

  @Prop({ type: String })
  apiKey: string // save first few chars only [ abc123****** ]

  // Last 4 characters of the key, shown after the stored start.
  // Missing on an older key until its first use after this field shipped.
  @Prop({ type: String })
  keyTail?: string

  @Prop({ type: String, default: 'API Key' })
  name: string
  
  @Prop({ type: String })
  hashedApiKey: string

  // Deterministic hash, so a presented key resolves in one indexed lookup.
  @Prop({ type: String })
  hashedApiKeySha256?: string

  @Prop({ type: SchemaTypes.ObjectId, ref: User.name })
  user: User | Types.ObjectId

  @Prop({ type: Number, default: 0 })
  usageCount: number

  @Prop({ type: Date })
  lastUsedAt: Date

  @Prop({ type: Date })
  revokedAt?: Date

  // Set only with revokedAt, when another install took the key's device over.
  // The key then still serves its device as a replaced install.
  @Prop({ type: String, enum: [REPLACED_INSTALL_REVOKE] })
  revokedFor?: typeof REPLACED_INSTALL_REVOKE

  // Missing for a key made in the dashboard
  @Prop({ type: String, enum: API_KEY_SOURCES })
  source?: ApiKeySource

  // The one device a phone sign-in key works for
  @Prop({ type: SchemaTypes.ObjectId, ref: 'Device' })
  linkedDevice?: Types.ObjectId

  // The sign-in request that made this key
  @Prop({ type: SchemaTypes.ObjectId })
  deviceLink?: Types.ObjectId

  // The app connection that made this key
  @Prop({ type: SchemaTypes.ObjectId })
  appConnection?: Types.ObjectId

  // Set by the server when it makes an app connection key, never from a
  // request. Missing means the usual app connection routes.
  @Prop({ type: String, enum: APP_SCOPES })
  appScope?: AppScope

  // set by { timestamps: true }; declared here for typing only, no @Prop
  createdAt?: Date
  updatedAt?: Date
}

export const ApiKeySchema = SchemaFactory.createForClass(ApiKey)

ApiKeySchema.index({ apiKey: 1 })
ApiKeySchema.index({ linkedDevice: 1 }, { sparse: true })
ApiKeySchema.index({ deviceLink: 1 }, { sparse: true })
ApiKeySchema.index({ appConnection: 1 }, { sparse: true })
// Sparse: keys issued before the sha256 migration have no value here yet.
// Unique so a bad bulk backfill fails loudly at write time, not at auth time.
ApiKeySchema.index({ hashedApiKeySha256: 1 }, { unique: true, sparse: true })
