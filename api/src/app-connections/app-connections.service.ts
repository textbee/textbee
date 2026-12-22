import {
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  OnModuleInit,
} from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { Model, Types } from 'mongoose'
import { AuthService } from '../auth/auth.service'
import {
  APP_CONNECTION_KEY_SOURCE,
  ApiKey,
  ApiKeyDocument,
} from '../auth/schemas/api-key.schema'
import {
  SERVICE_SECRET_MIN_LENGTH,
  serviceSecretTooShort,
} from '../auth/service-secret'
import { resolveClientAddress } from '../common/client-address'
import { Device, DeviceDocument } from '../gateway/schemas/device.schema'
import { appPublicUrl } from '../mail/email-links'
import { MailService } from '../mail/mail.service'
import { UsersService } from '../users/users.service'
import {
  WebhookSubscription,
  WebhookSubscriptionDocument,
} from '../webhook/schemas/webhook-subscription.schema'
import {
  connectionKeyName,
  connectionRef,
  emailKeyName,
  idleDays,
  isPublicId,
  newPublicId,
  newSecret,
  parseCollectBody,
  parseCreateBody,
  secretMatches,
  sha256,
} from './app-connection-input'
import {
  AppConnection,
  AppConnectionDocument,
  AppConnectionStatus,
} from './schemas/app-connection.schema'
import { appScopeOf } from './sheets-app'

const MINUTE_MS = 60 * 1000
const DAY_MS = 24 * 60 * MINUTE_MS

// Time to sign in, allow and collect
export const CONNECT_WINDOW_MS = 30 * MINUTE_MS
// A request that was never collected is removed after this
export const UNCOLLECTED_KEEP_MS = DAY_MS
export const CLEANUP_BATCH_SIZE = 500
// A key this old without a collected request was never handed out
export const ORPHAN_KEY_AGE_MS = DAY_MS
// Stops one run of the clean-up job from going on without end
const CLEANUP_MAX_BATCHES = 200
export const EMAIL_TEMPLATE_KEY = 'T5'
// What the email says the key can do, as in key-scope.ts
export const APP_ABILITIES =
  'It can send SMS, read messages and conversations, see your devices, account totals and plan usage, see, pause and cancel bulk sends, and manage message templates and webhooks.'
export const SHEETS_ABILITIES =
  'It can send bulk SMS, see, pause, resume and cancel bulk sends, read your messages, and see your devices, message templates and plan usage.'

// Statuses after the key was handed out or the cancel reached the MCP server
const USED_STATUSES: AppConnectionStatus[] = [
  'collecting',
  'collected',
  'completed',
]
// Statuses a user can still change with a click
const OPEN_STATUSES: AppConnectionStatus[] = ['pending', 'approved', 'denied']

type AccountUser = {
  _id: Types.ObjectId
  email?: string
  emailVerifiedAt?: Date
  isBanned?: boolean
  accountDeletionRequestedAt?: Date
}

type IdleKey = {
  _id: Types.ObjectId
  user: Types.ObjectId
  appConnection?: Types.ObjectId
}

type RequestLike = { ip?: string; headers?: Record<string, any> }

type Decision = 'approved' | 'denied'

const fail = (status: HttpStatus, body: Record<string, string>) =>
  new HttpException(body, status)
const notFound = () => fail(HttpStatus.NOT_FOUND, { error: 'not_found' })
const used = () => fail(HttpStatus.GONE, { error: 'used' })
const expired = () => fail(HttpStatus.GONE, { error: 'expired' })
const otherAccount = () => fail(HttpStatus.CONFLICT, { error: 'other_account' })

const isDuplicateId = (error: any) =>
  error?.code === 11000 &&
  !!(error?.keyPattern?.publicId ?? /publicId_1/.test(String(error?.message)))

const dateTimeFormat = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'UTC',
})

// Connect an AI app by sign-in: the hosted MCP server starts a request, a
// logged-in user allows or cancels it in the browser, and the MCP server
// collects a key that works only for the app routes.
@Injectable()
export class AppConnectionsService implements OnModuleInit {
  private readonly logger = new Logger(AppConnectionsService.name)

  constructor(
    @InjectModel(AppConnection.name)
    private readonly appConnectionModel: Model<AppConnectionDocument>,
    @InjectModel(Device.name)
    private readonly deviceModel: Model<DeviceDocument>,
    @InjectModel(ApiKey.name)
    private readonly apiKeyModel: Model<ApiKeyDocument>,
    private readonly authService: AuthService,
    private readonly mailService: MailService,
    private readonly usersService: UsersService,
    @InjectModel(WebhookSubscription.name)
    private readonly webhookSubscriptionModel: Model<WebhookSubscriptionDocument>,
  ) {}

  onModuleInit() {
    if (serviceSecretTooShort()) {
      this.logger.warn(
        `APP_CONNECTIONS_SERVICE_SECRET is shorter than ${SERVICE_SECRET_MIN_LENGTH} characters, so app connections stay off`,
      )
    }
  }

  async create(body: unknown) {
    const parsed = parseCreateBody(body)
    if (parsed.ok === false) {
      throw fail(HttpStatus.BAD_REQUEST, {
        error: 'invalid_request',
        field: parsed.field,
      })
    }
    const now = new Date()
    const expiresAt = new Date(now.getTime() + CONNECT_WINDOW_MS)
    const collectToken = newSecret()
    // A clash of two random 128-bit ids is not expected; one retry covers it
    for (let attempt = 0; ; attempt++) {
      const publicId = newPublicId()
      try {
        await this.appConnectionModel.create({
          ...parsed.value,
          publicId,
          collectTokenSha256: sha256(collectToken),
          status: 'pending',
          expiresAt,
          deleteAt: new Date(now.getTime() + UNCOLLECTED_KEEP_MS),
        })
      } catch (error) {
        if (attempt === 0 && isDuplicateId(error)) continue
        throw error
      }
      return {
        id: publicId,
        collectToken,
        approveUrl: `${appPublicUrl()}/connect-app?id=${publicId}&ref=${connectionRef(parsed.value)}`,
        expiresAt: expiresAt.toISOString(),
        appScope: appScopeOf(parsed.value) ?? null,
      }
    }
  }

  private async find(id: unknown): Promise<AppConnection> {
    if (!isPublicId(id)) throw notFound()
    const connection = await this.appConnectionModel
      .findOne({ publicId: id })
      .lean()
    if (!connection) throw notFound()
    return connection as AppConnection
  }

  // A collect that lost its claim: expired if the deadline passed, else used
  private async lostClaim(connection: AppConnection): Promise<never> {
    const current = (await this.appConnectionModel
      .findOne({ _id: connection._id })
      .lean()) as AppConnection | null
    if (
      current &&
      !['collected', 'completed'].includes(current.status) &&
      current.expiresAt.getTime() <= Date.now()
    ) {
      await this.markExpired(current)
      throw expired()
    }
    throw used()
  }

  // Only a request a click can still change becomes expired
  private async markExpired(connection: AppConnection): Promise<void> {
    await this.appConnectionModel.updateOne(
      {
        _id: connection._id,
        status: { $nin: ['collected', 'completed', 'expired'] },
      },
      { $set: { status: 'expired' } },
    )
  }

  // The checks of the page routes, in order: used, expired, another account
  private async assertOpenFor(
    user: AccountUser,
    connection: AppConnection,
    now: Date,
  ) {
    if (USED_STATUSES.includes(connection.status)) throw used()
    if (
      connection.status === 'expired' ||
      connection.expiresAt.getTime() <= now.getTime()
    ) {
      await this.markExpired(connection)
      throw expired()
    }
    if (connection.user && String(connection.user) !== String(user._id))
      throw otherAccount()
  }

  async view(user: AccountUser, id: unknown) {
    const connection = await this.find(id)
    await this.assertOpenFor(user, connection, new Date())
    const deviceCount = await this.deviceModel.countDocuments({
      user: user._id,
    })
    return {
      status: connection.status,
      appName: connection.appName,
      nameConfirmed: connection.nameConfirmed,
      claimedName: connection.claimedName ?? null,
      kind: connection.kind,
      identityHost: connection.identityHost ?? null,
      returnHost: connection.returnHost,
      appScope: appScopeOf(connection) ?? null,
      expiresAt: connection.expiresAt.toISOString(),
      account: {
        email: user.email ?? '',
        emailVerified: !!user.emailVerifiedAt,
        deviceCount,
      },
    }
  }

  /**
   * Allow or Cancel. A repeat click by the same user gives a new approval
   * secret, and the earlier one stops working.
   */
  async decide(
    user: AccountUser,
    id: unknown,
    decision: Decision,
    req?: RequestLike,
  ) {
    if (
      decision === 'approved' &&
      (user.isBanned || user.accountDeletionRequestedAt)
    ) {
      throw fail(HttpStatus.FORBIDDEN, { error: 'account_blocked' })
    }
    const connection = await this.find(id)
    const now = new Date()
    await this.assertOpenFor(user, connection, now)

    const approvalSecret = newSecret()
    // Built before the write, so a bad URL cannot fail after the decision
    const returnUrl = new URL(connection.returnUrl)
    returnUrl.searchParams.set('id', connection.publicId)
    returnUrl.searchParams.set('approval', approvalSecret)
    const country =
      decision === 'approved' ? resolveClientAddress(req).country : undefined
    const $set: Record<string, unknown> = {
      status: decision,
      user: user._id,
      decidedAt: now,
      approvalSecretSha256: sha256(approvalSecret),
      ...(country && { approvedFromCountry: country }),
    }
    const updated = await this.appConnectionModel.findOneAndUpdate(
      {
        _id: connection._id,
        status: { $in: OPEN_STATUSES },
        expiresAt: { $gt: now },
        // null also matches a request nobody decided yet
        $or: [{ user: null }, { user: user._id }],
      },
      country ? { $set } : { $set, $unset: { approvedFromCountry: 1 } },
    )
    if (!updated) {
      // Changed since the read: answer for its state now
      await this.assertOpenFor(user, await this.find(id), new Date())
      throw used()
    }

    return { status: decision, returnUrl: returnUrl.toString() }
  }

  /** The MCP server collects the key, or the cancel, once. Rules in order. */
  async collect(id: unknown, body: unknown) {
    const secrets = parseCollectBody(body)
    if (!secrets) throw notFound()
    const connection = await this.find(id)
    // Before any decision there is no approval secret to compare, and the
    // answer is only "pending"
    if (
      !secretMatches(secrets.collectToken, connection.collectTokenSha256) ||
      (connection.approvalSecretSha256 !== undefined &&
        !secretMatches(secrets.approvalSecret, connection.approvalSecretSha256))
    ) {
      throw notFound()
    }

    const now = new Date()
    if (
      !['collected', 'completed'].includes(connection.status) &&
      (connection.status === 'expired' ||
        connection.expiresAt.getTime() <= now.getTime())
    ) {
      await this.markExpired(connection)
      throw expired()
    }
    if (connection.status === 'pending') {
      throw fail(HttpStatus.CONFLICT, { error: 'pending' })
    }
    if (connection.status === 'denied') {
      const done = await this.appConnectionModel.updateOne(
        {
          _id: connection._id,
          status: 'denied',
          approvalSecretSha256: connection.approvalSecretSha256,
          expiresAt: { $gt: new Date() },
        },
        { $set: { status: 'completed' } },
      )
      if (done.matchedCount === 0) return this.lostClaim(connection)
      return { status: 'denied' as const }
    }
    if (connection.status !== 'approved') throw used()

    // The account may have been removed or blocked since it allowed the app
    const user = (await this.usersService.findOne({
      _id: connection.user,
    })) as AccountUser | null
    if (!user || user.isBanned || user.accountDeletionRequestedAt) throw used()

    // One collect wins; the secret in the filter refuses a secret replaced meanwhile
    const claimed = await this.appConnectionModel.findOneAndUpdate(
      {
        _id: connection._id,
        status: 'approved',
        approvalSecretSha256: connection.approvalSecretSha256,
        // The deadline at the time of the claim, not of the first read
        expiresAt: { $gt: new Date() },
      },
      { $set: { status: 'collecting' } },
    )
    if (!claimed) return this.lostClaim(connection)

    const keyName = connectionKeyName(connection)
    let key: { apiKey: string; id: Types.ObjectId }
    try {
      key = await this.authService.createAppConnectionKey(
        connection.user as Types.ObjectId,
        connection._id,
        keyName,
        appScopeOf(connection),
      )
    } catch (error) {
      // The insert may have been stored before the error. Revoke any key of
      // this request first, and reopen it only when that worked.
      try {
        await this.apiKeyModel.updateMany(
          { appConnection: connection._id, revokedAt: null },
          { $set: { revokedAt: new Date() } },
        )
        await this.appConnectionModel.updateOne(
          { _id: connection._id, status: 'collecting' },
          { $set: { status: 'approved' } },
        )
      } catch {
        // Left as collecting: the app starts a new connect
      }
      throw error
    }

    let stored: { matchedCount: number }
    try {
      stored = await this.appConnectionModel.updateOne(
        { _id: connection._id, status: 'collecting' },
        {
          $set: {
            status: 'collected',
            collectedAt: new Date(),
            apiKey: key.id,
          },
          $unset: { deleteAt: 1 },
        },
      )
    } catch (error) {
      // The key is never handed out, whether or not the write was stored
      await this.authService.revokeApiKeyIfLive(key.id).catch(() => undefined)
      throw error
    }
    if (stored.matchedCount === 0) {
      // The request expired meanwhile; this key is never handed out
      await this.authService.revokeApiKeyIfLive(key.id)
      throw used()
    }

    this.sendEmail(connection, now).catch((error) =>
      this.logger.error(
        `app connection email failed: ${error?.message ?? error}`,
      ),
    )
    return {
      status: 'approved' as const,
      apiKey: key.apiKey,
      keyId: String(key.id),
      account: { id: String(user._id), email: user.email },
    }
  }

  /**
   * Revokes the keys that earlier connects of the same app made on this
   * account. Our service that holds the new key calls this once it has stored
   * it. An app that runs in several places keeps its keys: nobody calls it.
   */
  async revokeOlder(user: AccountUser, apiKey?: ApiKey) {
    if (apiKey?.source !== APP_CONNECTION_KEY_SOURCE || !apiKey.appConnection) {
      throw fail(HttpStatus.FORBIDDEN, { error: 'app_key_required' })
    }
    const own = await this.appConnectionModel
      .findOne({ _id: apiKey.appConnection, user: user._id }, 'clientKey')
      .lean()
    if (!own?.clientKey) return { revoked: 0 }
    const connections = await this.appConnectionModel
      .find({ user: user._id, clientKey: own.clientKey }, '_id')
      .lean()
    const revoked = await this.authService.revokeOlderAppConnectionKeys(
      user._id,
      connections.map((connection) => connection._id as Types.ObjectId),
      apiKey._id,
    )
    return { revoked }
  }

  private async sendEmail(connection: AppConnection, now: Date) {
    const base = appPublicUrl()
    await this.mailService.sendTemplated({
      key: EMAIL_TEMPLATE_KEY,
      userId: connection.user as Types.ObjectId,
      vars: {
        keyName: emailKeyName(connection),
        abilities: appScopeOf(connection) ? SHEETS_ABILITIES : APP_ABILITIES,
        connectedAt: `${dateTimeFormat.format(now)} UTC`,
        apiKeysUrl: `${base}/dashboard`,
        changePasswordUrl: `${base}/dashboard/account/change-password`,
      },
      meta: { appConnectionId: String(connection._id) },
    })
  }

  /**
   * Revokes the live app connection keys not used for the idle limit, except
   * those of an app with a live webhook on the account: such an app can work
   * without ever calling the API. Keys made in the dashboard are never touched.
   */
  async revokeIdleKeys(now = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - idleDays() * DAY_MS)
    const idle: Record<string, unknown> = {
      source: APP_CONNECTION_KEY_SOURCE,
      revokedAt: null,
      $or: [
        { lastUsedAt: { $lt: cutoff } },
        { lastUsedAt: null, createdAt: { $lt: cutoff } },
      ],
    }
    let revoked = 0
    let after: Types.ObjectId | undefined
    for (let batch = 0; batch < CLEANUP_MAX_BATCHES; batch++) {
      const keys = await this.apiKeyModel
        .find(
          { ...idle, ...(after && { _id: { $gt: after } }) },
          '_id user appConnection',
          { sort: { _id: 1 }, limit: CLEANUP_BATCH_SIZE },
        )
        .lean()
      if (keys.length === 0) break
      after = keys[keys.length - 1]._id as Types.ObjectId
      const kept = await this.keysWithLiveWebhook(keys as IdleKey[])
      const ids = keys
        .map((key) => key._id)
        .filter((id) => !kept.has(String(id)))
      if (ids.length > 0) {
        // The same filter again: a key used meanwhile stays live
        const result = await this.apiKeyModel.updateMany(
          { ...idle, _id: { $in: ids } },
          { $set: { revokedAt: now } },
        )
        revoked += result.modifiedCount ?? 0
      }
      if (keys.length < CLEANUP_BATCH_SIZE) break
    }
    return revoked
  }

  // The ids among these keys whose app has a webhook that is on. The same app
  // means the same clientKey on the same account. A webhook without a stored
  // clientKey gets it from the key that created it, while that key exists.
  private async keysWithLiveWebhook(keys: IdleKey[]): Promise<Set<string>> {
    const webhooks = await this.webhookSubscriptionModel
      .find(
        {
          user: { $in: keys.map((key) => key.user) } as any,
          isActive: true,
          deletedAt: null,
          createdByApiKey: { $ne: null },
        },
        'user createdByApiKey createdByClientKey',
      )
      .lean()
    if (webhooks.length === 0) return new Set()

    const olderWebhooks = webhooks.filter((row) => !row.createdByClientKey)
    const creators = olderWebhooks.length
      ? await this.apiKeyModel
          .find(
            {
              _id: { $in: olderWebhooks.map((row) => row.createdByApiKey) },
              source: APP_CONNECTION_KEY_SOURCE,
            },
            '_id appConnection',
          )
          .lean()
      : []
    const connections = await this.appConnectionModel
      .find(
        {
          _id: {
            $in: [...keys, ...creators]
              .map((key) => key.appConnection)
              .filter((id): id is Types.ObjectId => !!id),
          },
        },
        '_id clientKey',
      )
      .lean()
    const clientKeys = new Map(
      connections.map((row) => [String(row._id), row.clientKey]),
    )
    const creatorClientKeys = new Map(
      creators.map((key) => [
        String(key._id),
        clientKeys.get(String(key.appConnection)),
      ]),
    )

    const creatorIds = new Set<string>()
    const liveApps = new Set<string>()
    for (const row of webhooks) {
      const creatorId = String(row.createdByApiKey)
      creatorIds.add(creatorId)
      const clientKey =
        row.createdByClientKey || creatorClientKeys.get(creatorId)
      if (clientKey) liveApps.add(`${row.user} ${clientKey}`)
    }
    return new Set(
      keys
        .filter(
          (key) =>
            creatorIds.has(String(key._id)) ||
            liveApps.has(
              `${key.user} ${clientKeys.get(String(key.appConnection))}`,
            ),
        )
        .map((key) => String(key._id)),
    )
  }

  /**
   * Revokes live app connection keys older than a day whose request is
   * missing, was never stored as collected, or was collected with another
   * key. Collect stores the request with its key right after it makes the
   * key, so such a key was never handed out.
   */
  async revokeOrphanKeys(now = new Date()): Promise<number> {
    const live: Record<string, unknown> = {
      source: APP_CONNECTION_KEY_SOURCE,
      revokedAt: null,
      createdAt: { $lt: new Date(now.getTime() - ORPHAN_KEY_AGE_MS) },
    }
    let revoked = 0
    let after: Types.ObjectId | undefined
    for (let batch = 0; batch < CLEANUP_MAX_BATCHES; batch++) {
      const keys = await this.apiKeyModel
        .find(
          { ...live, ...(after && { _id: { $gt: after } }) },
          '_id appConnection',
          {
            sort: { _id: 1 },
            limit: CLEANUP_BATCH_SIZE,
          },
        )
        .lean()
      if (keys.length === 0) break
      after = keys[keys.length - 1]._id as Types.ObjectId
      const connectionIds = keys
        .map((key) => key.appConnection)
        .filter((id): id is Types.ObjectId => !!id)
      // Request id to the key it was collected with
      const handedOut = new Map(
        (
          await this.appConnectionModel
            .find(
              { _id: { $in: connectionIds }, status: 'collected' },
              '_id apiKey',
            )
            .lean()
        ).map((row) => [String(row._id), String(row.apiKey)]),
      )
      const orphans = keys
        .filter(
          (key) =>
            !key.appConnection ||
            handedOut.get(String(key.appConnection)) !== String(key._id),
        )
        .map((key) => key._id)
      if (orphans.length > 0) {
        const result = await this.apiKeyModel.updateMany(
          { _id: { $in: orphans }, revokedAt: null },
          { $set: { revokedAt: now } },
        )
        revoked += result.modifiedCount ?? 0
      }
      if (keys.length < CLEANUP_BATCH_SIZE) break
    }
    return revoked
  }
}
