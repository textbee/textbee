import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common'
import { ModuleRef } from '@nestjs/core'
import { InjectModel } from '@nestjs/mongoose'
import { Cron, CronExpression } from '@nestjs/schedule'
import { InjectThrottlerStorage, ThrottlerStorage } from '@nestjs/throttler'
import { Model, Types } from 'mongoose'
import { AuthService } from '../auth/auth.service'
import {
  ApiKey,
  ApiKeyDocument,
  DEVICE_LINK_KEY_SOURCE,
} from '../auth/schemas/api-key.schema'
import { BillingService } from '../billing/billing.service'
import { canonicalAddress, resolveClientAddress } from '../common/client-address'
import { resolveSetting } from '../gateway/app-settings'
import { GatewayService } from '../gateway/gateway.service'
import { installSourceFor } from '../gateway/install-source'
import { normalizeOsFields } from '../gateway/os-version'
import { deviceVersionCode } from '../gateway/push-ownership'
import {
  DISCONNECT_RECORD_UNSET,
  Device,
  DeviceDocument,
  turnedOffByAccount,
} from '../gateway/schemas/device.schema'
import { SMS } from '../gateway/schemas/sms.schema'
import { SMSType } from '../gateway/sms-type.enum'
import { appPublicUrl, hasAppPublicUrl } from '../mail/email-links'
import { MailService } from '../mail/mail.service'
import { UserRollupService } from '../users/user-rollup.service'
import { UsersService } from '../users/users.service'
import { WebhookSubscription } from '../webhook/schemas/webhook-subscription.schema'
import {
  BrowserDevice,
  ChoiceDevice,
  Choices,
  DeviceUpgrade,
  NetworkFacts,
  checkChoice,
  limitBlocks,
  m2Text,
  phoneLimitText,
  networkFacts,
  networkMatch,
  emailDeviceNames,
  knownPlace,
  placeLabel,
  sameModel,
  buildChoices,
} from './device-link-choices'
import {
  ApproveInput,
  cleanObjectId,
  displayCode,
  newCode,
  newPollToken,
  normalizeCode,
  parseApproveBody,
  parseBrowserDevice,
  parseCreateBody,
  parseLinkHeaders,
  parsePollToken,
  parseTesters,
  linkHashSecret,
  serverHash,
  sha256,
} from './device-link-input'
import {
  DeviceLink,
  DeviceLinkDocument,
  DeviceLinkStatus,
  MAX_SEEN_NETWORKS,
  NetworkMatch,
} from './schemas/device-link.schema'

const MINUTE_MS = 60 * 1000
const HOUR_MS = 60 * MINUTE_MS
const DAY_MS = 24 * HOUR_MS
// A reconnected device that received SMS this recently should keep receiving
export const RECEIVE_SMS_LOOKBACK_MS = 30 * DAY_MS
export const RECEIVE_SMS_LOOKUP_MAX_MS = 2000

export const APPROVE_WINDOW_MS = 10 * MINUTE_MS
export const COLLECT_WINDOW_MS = 30 * MINUTE_MS
export const DELIVERING_STALE_MS = 30 * 1000
// A delivery that started in time may finish this long after its start, also
// past COLLECT_WINDOW_MS: it may have turned a device off already
export const FINISH_WINDOW_MS = 15 * MINUTE_MS
export const REPEAT_WINDOW_MS = 2 * MINUTE_MS
export const MAX_REPEATS = 3
export const POLL_MIN_GAP_MS = 1500
export const POLL_INTERVAL_SECONDS = 3
// A last safety net; the cap per network keeps the count well below it
export const MAX_PENDING = 50000
export const CREATE_LIMIT_PER_HOUR = 60
// Unexpired pending requests per network: the IPv4 address, or the first 64
// bits of an IPv6 address. A new start ends the older requests of its install.
export const MAX_PENDING_PER_NETWORK = 5
// Per user and hour: calls that name a code, and wrong codes among them
export const CODE_ATTEMPTS_PER_HOUR = 120
export const WRONG_CODES_PER_HOUR = 20
// Users the wrong-code count keeps at most; the oldest entries go first
const WRONG_CODE_USERS_MAX = 10_000
const CODE_TRIES = 5
// A request that was never approved is removed this long after it expires;
// an approved request has no removal date
const NEVER_APPROVED_KEEP_MS = 7 * DAY_MS
// The first app build with sign-in
export const SIGN_IN_MIN_VERSION_CODE = 23
const RECENT_DEVICE_MS = 30 * DAY_MS
const THROTTLER_NAME = 'device-link'
// The limit notice waits this long after a code expires, so a second try that
// works sends none
export const LIMIT_NOTICE_WAIT_MS = 5 * MINUTE_MS
// Older requests are left alone, for example after a long stop of the server
export const LIMIT_NOTICE_MAX_AGE_MS = DAY_MS
const LIMIT_NOTICE_BATCH = 200
// The page and the phone never wait longer for the plan to offer
export const UPGRADE_LOOKUP_MAX_MS = 2000
export const EMAIL_TEMPLATE_KEY = 'T4'

export const ERRORS = {
  invalidPhone: 'Invalid phone details.',
  tooManyRequests: 'Too many sign-in requests. Try again later.',
  off: 'Sign-in is not available right now. Use an API key instead.',
  pollNotFound: 'This sign-in request was not found. Start again.',
  // The link page keeps the code field open, so the user can type the code again
  codeNotFound: 'This code is not valid or has expired. Check the code in the app.',
  choice: 'This choice is not available. Reload the page.',
  codeMismatch: 'The code does not match the code on the phone.',
  cannotConnect: 'This account cannot connect a device. Contact support.',
  tooManyCodes: 'Too many wrong codes. Try again later.',
  appOnly: 'Start the sign-in in the textbee app.',
}

// Browsers send at least one of these on every request a page makes; the
// app sends none of them
const BROWSER_HEADERS = ['origin', 'sec-fetch-mode', 'sec-fetch-site']

export const POLL_TEXTS = {
  denied: 'The request was cancelled.',
  limit:
    'This phone was not connected. Your plan has no room for another active device. Start again and turn off a device you do not use.',
  expired: 'The code expired. Tap "Sign in with textbee" to try again.',
}

const APPROVED_STATES: DeviceLinkStatus[] = ['approved', 'delivering', 'delivered', 'completed']

// A device of the account as the choices read it
type LinkDevice = {
  _id: Types.ObjectId
  name?: string
  brand?: string
  model?: string
  lastHeartbeat?: Date
  isDefault?: boolean
}

type AccountUser = {
  _id: Types.ObjectId
  email?: string
  emailVerifiedAt?: Date
  isBanned?: boolean
  accountDeletionRequestedAt?: Date
}

type RequestLike = {
  ip?: string
  headers?: Record<string, any>
}

type PollAnswer = Record<string, unknown> & { status: string }

const fail = (status: HttpStatus, body: Record<string, string>) =>
  new HttpException(body, status)

// The network the hourly create limit counts by: the IPv4 address, or the
// first 48 bits of an IPv6 address
function networkBucket(ip: string | undefined): string {
  const network = canonicalAddress(ip)
  return network?.includes(':')
    ? `${network.split(':').slice(0, 3).join(':')}::/48`
    : (network ?? 'unknown')
}

const isDuplicateCode = (error: any) =>
  error?.code === 11000 && !!(error?.keyPattern?.code ?? /code_1/.test(String(error?.message)))

const dateTimeFormat = new Intl.DateTimeFormat('en-GB', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'UTC',
})

@Injectable()
export class DeviceLinksService {
  private readonly logger = new Logger(DeviceLinksService.name)
  // Wrong codes per user in the current hour, in this process
  private readonly wrongCodes = new Map<string, { count: number; resetAt: number }>()

  constructor(
    @InjectModel(DeviceLink.name)
    private readonly deviceLinkModel: Model<DeviceLinkDocument>,
    @InjectModel(Device.name) private readonly deviceModel: Model<DeviceDocument>,
    @InjectModel(ApiKey.name) private readonly apiKeyModel: Model<ApiKeyDocument>,
    @InjectModel(SMS.name) private readonly smsModel: Model<SMS>,
    @InjectThrottlerStorage() private readonly throttlerStorage: ThrottlerStorage,
    private readonly authService: AuthService,
    private readonly billingService: BillingService,
    private readonly usersService: UsersService,
    private readonly userRollup: UserRollupService,
    private readonly mailService: MailService,
    @InjectModel(WebhookSubscription.name)
    private readonly webhookModel: Model<WebhookSubscription>,
    private readonly moduleRef: ModuleRef,
  ) {}

  // Never on without a secret for the server hashes, or without an address for
  // the link: it would open the hosted dashboard from someone else's server.
  private canRun(): boolean {
    return !!linkHashSecret() && hasAppPublicUrl()
  }

  // On for the whole platform, or for the accounts in the tester list.
  private signInOnFor(userId: Types.ObjectId | string): boolean {
    if (!this.canRun()) return false
    if (resolveSetting('deviceLinksEnabled') === true) return true
    return parseTesters(resolveSetting('deviceLinksTesters')).has(String(userId).toLowerCase())
  }

  private assertOn(user: AccountUser): void {
    if (!this.signInOnFor(user._id)) {
      throw fail(HttpStatus.SERVICE_UNAVAILABLE, { error: ERRORS.off, code: 'DEVICE_LINKS_OFF' })
    }
  }

  // Create and poll are for the app only, never for a page in a browser
  private assertFromApp(req: RequestLike): void {
    const headers = req?.headers ?? {}
    if (BROWSER_HEADERS.some((name) => headers[name] !== undefined)) {
      this.logger.warn('device link refused: request from a browser')
      throw fail(HttpStatus.FORBIDDEN, { error: ERRORS.appOnly, code: 'DEVICE_LINKS_APP_ONLY' })
    }
  }

  async create(body: unknown, req: RequestLike) {
    this.assertFromApp(req)
    const testers = parseTesters(resolveSetting('deviceLinksTesters'))
    if (
      !this.canRun() ||
      (resolveSetting('deviceLinksEnabled') !== true && testers.size === 0)
    ) {
      throw fail(HttpStatus.SERVICE_UNAVAILABLE, { error: ERRORS.off, code: 'DEVICE_LINKS_OFF' })
    }

    const address = resolveClientAddress(req)
    const bucket = networkBucket(address.ip ?? req.ip)
    await this.limitCreate(bucket)

    const input = parseCreateBody(body)
    if (!input) throw fail(HttpStatus.BAD_REQUEST, { error: ERRORS.invalidPhone })
    if (input.appVersionCode < (resolveSetting('deviceLinksMinVersionCode') as number)) {
      throw fail(HttpStatus.SERVICE_UNAVAILABLE, { error: ERRORS.off, code: 'DEVICE_LINKS_OFF' })
    }

    const now = new Date()
    const headers = parseLinkHeaders(req.headers)
    const network = networkFacts(address.ip, address.asn, address.country)
    // The app polls only its newest request, so a new start ends the older
    // ones of the same install, also after Cancel or Try again in the app
    if (headers.installId) {
      await this.deviceLinkModel.updateMany(
        { installId: headers.installId, status: 'pending', expiresAt: { $gt: now } },
        { $set: { status: 'expired' } },
      )
    }
    if (network.netHash) {
      const pendingHere = await this.deviceLinkModel.countDocuments({
        netHash: network.netHash,
        status: 'pending',
        expiresAt: { $gt: now },
      })
      if (pendingHere >= MAX_PENDING_PER_NETWORK) {
        this.logger.warn('device link refused: too many pending requests on one network')
        throw fail(HttpStatus.TOO_MANY_REQUESTS, { error: ERRORS.tooManyRequests })
      }
    }
    const pending = await this.deviceLinkModel.countDocuments({
      status: 'pending',
      expiresAt: { $gt: now },
    })
    if (pending > MAX_PENDING) {
      throw fail(HttpStatus.SERVICE_UNAVAILABLE, { error: ERRORS.off, code: 'DEVICE_LINKS_BUSY' })
    }

    const pollToken = newPollToken()
    const expiresAt = new Date(now.getTime() + APPROVE_WINDOW_MS)
    const { deviceId, ...facts } = input
    const record: Partial<DeviceLink> = {
      ...facts,
      pollTokenHash: sha256(pollToken),
      status: 'pending',
      ...(deviceId && { requestDeviceId: new Types.ObjectId(deviceId) }),
      ...(headers.installId && { installId: headers.installId }),
      ...(headers.phoneId && { phoneId: serverHash('phone', headers.phoneId) }),
      ...(headers.phoneSigner && { phoneSigner: headers.phoneSigner }),
      ...network,
      ...(network.netKind &&
        network.netHash && {
          seenNetworks: [{ netKind: network.netKind, netHash: network.netHash }],
        }),
      repeatCount: 0,
      expiresAt,
      deleteAt: new Date(expiresAt.getTime() + NEVER_APPROVED_KEEP_MS),
    }

    let code: string | undefined
    for (let attempt = 0; attempt < CODE_TRIES && !code; attempt++) {
      const candidate = newCode()
      try {
        // The schema's `model` field collides with Mongoose's own typing; the cast is types only
        await this.deviceLinkModel.create({ ...record, code: candidate } as any)
        code = candidate
      } catch (error) {
        if (!isDuplicateCode(error)) throw error
      }
    }
    if (!code) {
      throw fail(HttpStatus.SERVICE_UNAVAILABLE, { error: ERRORS.off, code: 'DEVICE_LINKS_BUSY' })
    }

    const base = appPublicUrl()
    return {
      displayCode: displayCode(code),
      linkUrl: `${base}/link-device?code=${displayCode(code)}`,
      manualUrl: `${base.replace(/^https?:\/\//, '')}/link-device`,
      pollToken,
      expiresAt: expiresAt.toISOString(),
      // Counted on the server, so a wrong phone clock does not change the countdown
      secondsLeft: Math.max(0, Math.floor((expiresAt.getTime() - Date.now()) / 1000)),
      pollIntervalSeconds: POLL_INTERVAL_SECONDS,
      autoOpenBrowser: resolveSetting('deviceLinksAutoOpenBrowser') === true,
    }
  }

  // 60 a hour per network bucket
  private async limitCreate(bucket: string): Promise<void> {
    const { isBlocked } = await this.throttlerStorage.increment(
      `device-link-create:${bucket}`,
      HOUR_MS,
      CREATE_LIMIT_PER_HOUR,
      0,
      THROTTLER_NAME,
    )
    if (isBlocked) {
      throw fail(HttpStatus.TOO_MANY_REQUESTS, { error: ERRORS.tooManyRequests })
    }
  }

  async poll(body: unknown, req: RequestLike): Promise<PollAnswer> {
    this.assertFromApp(req)
    const token = parsePollToken(body)
    const link = token
      ? await this.deviceLinkModel.findOne({ pollTokenHash: sha256(token) }).lean()
      : null
    if (!link) throw fail(HttpStatus.NOT_FOUND, { error: ERRORS.pollNotFound })

    const now = new Date()
    const paced = await this.deviceLinkModel.updateOne(
      {
        _id: link._id,
        $or: [
          { lastPolledAt: { $exists: false } },
          { lastPolledAt: null },
          { lastPolledAt: { $lte: new Date(now.getTime() - POLL_MIN_GAP_MS) } },
        ],
      },
      { $set: { lastPolledAt: now } },
    )
    // Too soon after the last poll: no step runs, the phone just asks again
    if (paced.matchedCount === 0) return this.pendingAnswer()
    if (link.status === 'pending' && link.expiresAt.getTime() > now.getTime()) {
      await this.recordSeenNetwork(link, req)
    }
    return this.answerFor(link, now)
  }

  // Adds the network of a paced poll of a pending request, once per network
  private async recordSeenNetwork(link: DeviceLink, req: RequestLike): Promise<void> {
    const address = resolveClientAddress(req)
    const { netKind, netHash } = networkFacts(address.ip, address.asn, address.country)
    if (!netKind || !netHash) return
    if (link.seenNetworks?.some((seen) => seen.netHash === netHash)) return
    try {
      await this.deviceLinkModel.updateOne(
        { _id: link._id, status: 'pending', 'seenNetworks.netHash': { $ne: netHash } },
        {
          $push: {
            seenNetworks: { $each: [{ netKind, netHash }], $slice: -MAX_SEEN_NETWORKS },
          },
        },
      )
    } catch (error) {
      this.logger.error(`device link network record failed: ${error?.message ?? error}`)
    }
  }

  // The poll answer for the stored state of a request
  private async answerFor(link: DeviceLink, now: Date): Promise<PollAnswer> {
    switch (link.status) {
      case 'pending': {
        if (link.expiresAt.getTime() > now.getTime()) return this.pendingAnswer()
        const ended = await this.deviceLinkModel.updateOne(
          { _id: link._id, status: 'pending' },
          { $set: { status: 'expired' } },
        )
        if (ended.matchedCount > 0) return this.expired(link)
        // An approval or a cancel came first: answer from the state it left
        const fresh = await this.deviceLinkModel.findOne({ _id: link._id }).lean()
        return fresh && fresh.status !== 'pending' ? this.answerFor(fresh, now) : this.expired(link)
      }
      // Asked again after a lost answer: the same reason
      case 'expired':
        return this.expired(link)
      case 'denied':
        return this.deniedAnswer(link)
      case 'approved':
        if (now.getTime() - link.approvedAt.getTime() > COLLECT_WINDOW_MS) return this.expired()
        return this.deliver(link, now)
      case 'delivering':
        if (
          now.getTime() - link.approvedAt.getTime() > COLLECT_WINDOW_MS &&
          now.getTime() - (link.deliveryStartedAt ?? link.approvedAt).getTime() > FINISH_WINDOW_MS
        ) {
          return this.expired()
        }
        if (now.getTime() - link.deliveringAt.getTime() < DELIVERING_STALE_MS) {
          return this.pendingAnswer()
        }
        return this.deliver(link, now)
      case 'delivered':
        if (
          !link.completedAt &&
          now.getTime() - link.deliveredAt.getTime() <= REPEAT_WINDOW_MS &&
          (link.repeatCount ?? 0) < MAX_REPEATS
        ) {
          return this.repeat(link)
        }
        return this.expired()
      default:
        return this.expired()
    }
  }

  private async expired(link?: DeviceLink): Promise<PollAnswer> {
    const limit = link?.limitReachedBy ? await this.limitAnswer(link) : null
    return { status: 'expired', message: limit ?? POLL_TEXTS.expired }
  }

  // Why the device limit stopped this request, or null when the account has room now
  private async limitAnswer(link: DeviceLink): Promise<string | null> {
    const owner = link.limitReachedBy ?? link.user
    const limit = owner ? await this.deviceLimit(owner) : null
    if (limit === null) return null
    const active = await this.deviceModel.countDocuments({ user: owner, enabled: true })
    if (active < limit) return null
    return phoneLimitText(limit, !!(await this.deviceUpgrade(link, owner, active)), active)
  }

  private async deniedAnswer(link: DeviceLink): Promise<PollAnswer> {
    if (link.deniedReason === 'account') {
      return { status: 'denied', message: ERRORS.cannotConnect }
    }
    if (link.deniedReason === 'device-limit') {
      return { status: 'denied', message: (await this.limitAnswer(link)) ?? POLL_TEXTS.limit }
    }
    const limit = link.limitReachedBy ? await this.limitAnswer(link) : null
    return { status: 'denied', message: limit ?? POLL_TEXTS.denied }
  }

  private pendingAnswer(): PollAnswer {
    return { status: 'pending', pollIntervalSeconds: POLL_INTERVAL_SECONDS }
  }

  // The first poll to claim an approved request makes the device and the key
  private async deliver(link: DeviceLink, now: Date): Promise<PollAnswer> {
    const claimed = await this.deviceLinkModel
      .findOneAndUpdate(
        {
          _id: link._id,
          $or: [
            {
              status: 'approved',
              approvedAt: { $gte: new Date(now.getTime() - COLLECT_WINDOW_MS) },
            },
            {
              status: 'delivering',
              $or: [
                { approvedAt: { $gte: new Date(now.getTime() - COLLECT_WINDOW_MS) } },
                { deliveryStartedAt: { $gte: new Date(now.getTime() - FINISH_WINDOW_MS) } },
              ],
              deliveringAt: { $lte: new Date(now.getTime() - DELIVERING_STALE_MS) },
            },
          ],
        },
        { $set: { status: 'delivering', deliveringAt: now }, $min: { deliveryStartedAt: now } },
        { returnDocument: 'after' },
      )
      .lean()
    if (!claimed) return this.pendingAnswer()
    try {
      return await this.runDelivery(claimed, now)
    } catch (error) {
      // The request stays delivering; a poll after DELIVERING_STALE_MS repeats the steps
      this.logger.error(`device link delivery failed: ${error?.message ?? error}`)
      return this.pendingAnswer()
    }
  }

  private async runDelivery(link: DeviceLink, now: Date): Promise<PollAnswer> {
    const mine = { _id: link._id, status: 'delivering' as const, deliveringAt: link.deliveringAt }
    const user = (await this.usersService.findOne({ _id: link.user })) as AccountUser | null
    if (!user) {
      await this.deviceLinkModel.updateOne(mine, { $set: { status: 'denied' } })
      return { status: 'denied', message: POLL_TEXTS.denied }
    }
    if (user.isBanned || user.accountDeletionRequestedAt) {
      await this.deviceLinkModel.updateOne(mine, {
        $set: { status: 'denied', deniedReason: 'account' },
      })
      return { status: 'denied', message: ERRORS.cannotConnect }
    }

    let deviceId = link.deviceId
    let deviceName: string
    let replaced: string | undefined
    let turnedOff: string[] = []
    if (link.action === 'new') {
      // A retry that saved an id but never made the device checks the limit again
      const mustCheckLimit = !deviceId || !(await this.deviceModel.exists({ _id: deviceId }))
      if (mustCheckLimit) {
        const full = await this.deniedByLimit(link, mine, user._id)
        if (full) return full
      }
      turnedOff = await this.makeRoom(link, mine, user._id)
      if (!turnedOff) return this.pendingAnswer()
      if (!deviceId) {
        deviceId = new Types.ObjectId()
        const saved = await this.deviceLinkModel.updateOne(
          { ...mine, deviceId: { $exists: false } },
          { $set: { deviceId } },
        )
        if (saved.matchedCount === 0) return this.pendingAnswer()
      }
      deviceName = link.chosenName
      await this.ensureDevice(deviceId, user, link)
    } else {
      deviceId = link.chosenDeviceId
      const device = await this.deviceModel
        .findOne({ _id: deviceId, user: user._id }, 'name brand model')
        .lean()
      if (!device) {
        // The device was deleted after approval
        await this.deviceLinkModel.updateOne(mine, { $set: { status: 'denied' } })
        return { status: 'denied', message: POLL_TEXTS.denied }
      }
      deviceName = device.name || `${device.brand ?? ''} ${device.model ?? ''}`.trim()
      replaced = deviceName
      if (link.turnOff?.length) {
        const full = await this.deniedByLimit(link, mine, user._id, deviceId)
        if (full) return full
        turnedOff = await this.makeRoom(link, mine, user._id)
        if (!turnedOff) return this.pendingAnswer()
        // On now, not when the phone asks for it: the place it was given
        // cannot go to another device in between
        const on = await this.deviceModel.updateOne(
          { _id: deviceId, user: user._id },
          { $set: { enabled: true }, $unset: { ...DISCONNECT_RECORD_UNSET } },
        )
        if (on.matchedCount === 0) {
          // Deleted in this moment
          await this.deviceLinkModel.updateOne(mine, { $set: { status: 'denied' } })
          return { status: 'denied', message: POLL_TEXTS.denied }
        }
        this.userRollup.refreshQuietly(user._id)
      }
    }

    const keyName = `Device sign-in: ${deviceName}`
    const key = await this.authService.createSignInKey(user._id, deviceId, keyName, link._id)
    // The repeat window starts when the key is stored, not when the work began
    const done = await this.deviceLinkModel.updateOne(mine, {
      $set: { status: 'delivered', apiKeyId: key.id, deviceId, deliveredAt: new Date() },
    })
    if (done.matchedCount === 0) {
      // Another poll took the delivery over; this key is never handed out
      await this.authService.revokeApiKeyIfLive(key.id)
      return this.pendingAnswer()
    }

    this.sendEmail(user, link, deviceName, keyName, replaced, turnedOff, now).catch((error) =>
      this.logger.error(`device link email failed: ${error?.message ?? error}`),
    )
    // Looked up first, so the key check below comes after every wait
    const suggestReceiveSms = await this.receivedSmsRecently(
      link,
      deviceId,
      now,
    )
    if (!(await this.keepCurrentKey(link._id, key.id))) return this.pendingAnswer()
    return this.approvedAnswer(
      link,
      key.apiKey,
      deviceId,
      deviceName,
      user.email,
      suggestReceiveSms,
    )
  }

  // Ends the request when the plan has no room for its device, or null when
  // it has. The devices the user chose to turn off do not count, and neither
  // does the device itself. Nothing is turned off before this check.
  private async deniedByLimit(
    link: DeviceLink,
    mine: { _id: Types.ObjectId; status: 'delivering'; deliveringAt: Date },
    userId: Types.ObjectId,
    chosenDeviceId?: Types.ObjectId,
  ): Promise<PollAnswer | null> {
    const limit = await this.deviceLimit(userId)
    if (limit === null) return null
    const leaving = [...this.stillToTurnOff(link), ...(chosenDeviceId ? [chosenDeviceId] : [])]
    const active = await this.deviceModel.countDocuments({
      user: userId,
      enabled: true,
      ...(leaving.length > 0 && { _id: { $nin: leaving } }),
    })
    if (active < limit) return null
    await this.deviceLinkModel.updateOne(mine, {
      $set: { status: 'denied', deniedReason: 'device-limit', limitReachedBy: userId },
    })
    const now = leaving.length > 0
      ? await this.deviceModel.countDocuments({ user: userId, enabled: true })
      : active
    return {
      status: 'denied',
      message: phoneLimitText(limit, !!(await this.deviceUpgrade(link, userId, now)), Math.max(now, limit)),
    }
  }

  private stillToTurnOff(link: DeviceLink): Types.ObjectId[] {
    const done = new Set((link.turnedOff ?? []).map((entry) => String(entry.device)))
    return (link.turnOff ?? []).filter((id) => !done.has(String(id)))
  }

  // Turns off the devices the user chose at approval, and answers their
  // names. A repeated delivery finishes what a stopped one began. Null when
  // another poll took the delivery over.
  private async makeRoom(
    link: DeviceLink,
    mine: { _id: Types.ObjectId; status: 'delivering'; deliveringAt: Date },
    userId: Types.ObjectId,
  ): Promise<string[] | null> {
    const names = (link.turnedOff ?? []).flatMap((entry) => (entry.name ? [entry.name] : []))
    for (const device of this.stillToTurnOff(link)) {
      if (!(await this.deviceLinkModel.exists(mine))) return null
      const [name] = await this.moduleRef
        .get(GatewayService, { strict: false })
        .turnOffForLinkPage(userId, [device], link.approvedAt)
      const saved = await this.deviceLinkModel.updateOne(mine, {
        $push: { turnedOff: { device, ...(name && { name }) } },
      })
      if (saved.matchedCount === 0) return null
      if (name) names.push(name)
    }
    return names
  }

  private approvedAnswer(
    link: DeviceLink,
    apiKey: string,
    deviceId: Types.ObjectId,
    deviceName: string,
    email: string | undefined,
    suggestReceiveSms: boolean,
  ): PollAnswer {
    return {
      status: 'approved',
      apiKey,
      deviceId: deviceId.toString(),
      deviceName,
      // In full: the phone's key can read it from who-am-i anyway
      accountEmail: email ?? '',
      reconnected: link.action === 'reconnect',
      // Chosen at approval for a device that was off; otherwise the rule of the mode
      enable: link.turnOn ?? link.mode !== 'reconnect-only',
      // The app asks for the receive permission during setup when true
      suggestReceiveSms,
    }
  }

  // A reconnected device that received at least one SMS in the last 30
  // days. A new device has none. A failed or slow lookup suggests nothing.
  private async receivedSmsRecently(
    link: DeviceLink,
    deviceId: Types.ObjectId,
    now: Date,
  ): Promise<boolean> {
    if (link.action !== 'reconnect') return false
    try {
      const found = await this.smsModel
        .exists({
          device: deviceId,
          type: SMSType.RECEIVED,
          receivedAt: {
            $gte: new Date(now.getTime() - RECEIVE_SMS_LOOKBACK_MS),
            $lte: now,
          },
        })
        // Well under the app's poll timeout, so the answer never waits on it
        .maxTimeMS(RECEIVE_SMS_LOOKUP_MAX_MS)
      return found !== null
    } catch (error) {
      this.logger.error(`received SMS lookup failed: ${error?.message ?? error}`)
      return false
    }
  }

  // Creates the device with the saved id, or leaves the existing one alone.
  // Only the first device of an account becomes its default.
  private async ensureDevice(deviceId: Types.ObjectId, user: AccountUser, link: DeviceLink) {
    // As the register route: the first device of an account is its default,
    // and no other device is touched
    const existing = await this.deviceModel.countDocuments({ user: user._id })
    const fields: Record<string, unknown> = {
      user: user._id,
      enabled: true,
      isDefault: existing === 0,
      name: link.chosenName,
      brand: link.brand,
      model: link.model,
      appVersionCode: link.appVersionCode,
      ...(link.manufacturer && { manufacturer: link.manufacturer }),
      ...(link.appVersionName && { appVersionName: link.appVersionName }),
      ...normalizeOsFields({ osApiLevel: link.osApiLevel }),
    }
    const result = await this.deviceModel.updateOne(
      { _id: deviceId },
      { $setOnInsert: fields },
      { upsert: true },
    )
    if (result.upsertedCount) {
      this.usersService.markMilestone(user._id, 'firstDeviceAt').catch(() => undefined)
      this.userRollup.refreshQuietly(user._id)
    }
  }

  // A lost answer is repaired with a fresh key for the same device, a few times
  private async repeat(link: DeviceLink): Promise<PollAnswer> {
    const claimed = await this.deviceLinkModel
      .findOneAndUpdate(
        { _id: link._id, status: 'delivered', repeatCount: link.repeatCount ?? 0 },
        { $inc: { repeatCount: 1 } },
        { returnDocument: 'after' },
      )
      .lean()
    if (!claimed) return this.pendingAnswer()
    if (claimed.apiKeyId) await this.authService.revokeApiKeyIfLive(claimed.apiKeyId)

    const [user, device] = await Promise.all([
      this.usersService.findOne({ _id: claimed.user }) as Promise<AccountUser | null>,
      this.deviceModel
        .findOne(
          { _id: claimed.deviceId, user: claimed.user },
          'name enabled turnedOffBy turnedOffAt',
        )
        .lean(),
    ])
    if (!user || !device) return this.expired()
    // The account turned the device off since the approval, which ended its keys
    if (
      device.enabled !== true &&
      turnedOffByAccount(device) &&
      device.turnedOffAt > claimed.approvedAt
    ) {
      return this.expired()
    }
    if (user.isBanned || user.accountDeletionRequestedAt) {
      return { status: 'denied', message: ERRORS.cannotConnect }
    }

    const deviceName = device.name || claimed.chosenName || ''
    const key = await this.authService.createSignInKey(
      user._id,
      claimed.deviceId,
      `Device sign-in: ${deviceName}`,
      claimed._id,
    )
    const saved = await this.deviceLinkModel.updateOne(
      { _id: claimed._id, status: 'delivered', repeatCount: claimed.repeatCount },
      { $set: { apiKeyId: key.id } },
    )
    if (saved.matchedCount === 0) {
      await this.authService.revokeApiKeyIfLive(key.id)
      return this.pendingAnswer()
    }
    const suggestReceiveSms = await this.receivedSmsRecently(
      claimed,
      claimed.deviceId,
      new Date(),
    )
    if (!(await this.keepCurrentKey(claimed._id, key.id))) return this.pendingAnswer()
    return this.approvedAnswer(
      claimed,
      key.apiKey,
      claimed.deviceId,
      deviceName,
      user.email,
      suggestReceiveSms,
    )
  }

  /**
   * After a key is stored: revokes the keys of the request made before the
   * one the request names now. Answers whether this key may be handed out:
   * only when the request still names it and it is still live. A later
   * delivery or repeat may have replaced or revoked it. When the request
   * cannot be read, nothing is handed out. Only a failed cleanup for our own
   * current key is logged and ignored.
   */
  private async keepCurrentKey(linkId: Types.ObjectId, keyId: Types.ObjectId): Promise<boolean> {
    let currentId: Types.ObjectId
    try {
      const current = await this.deviceLinkModel.findOne({ _id: linkId }, 'apiKeyId').lean()
      currentId = current?.apiKeyId ?? keyId
    } catch (error) {
      this.logger.error(`device link key check failed: ${error?.message ?? error}`)
      return false
    }
    const ours = String(currentId) === String(keyId)
    try {
      await this.authService.revokeOtherLinkKeys(linkId, currentId)
    } catch (error) {
      this.logger.error(`device link key cleanup failed: ${error?.message ?? error}`)
    }
    if (!ours) return false
    try {
      return await this.authService.isKeyLive(keyId)
    } catch (error) {
      this.logger.error(`device link key check failed: ${error?.message ?? error}`)
      return false
    }
  }

  private async sendEmail(
    user: AccountUser,
    link: DeviceLink,
    deviceName: string,
    keyName: string,
    replaced: string | undefined,
    turnedOff: string[],
    now: Date,
  ) {
    const base = appPublicUrl()
    await this.mailService.sendTemplated({
      key: EMAIL_TEMPLATE_KEY,
      userId: user._id,
      vars: {
        // deviceName stays for copy that still uses it
        deviceName,
        ...emailDeviceNames(link.brand, link.model, deviceName),
        connectedAt: `${dateTimeFormat.format(now)} UTC`,
        // Empty leaves the Where line out of the email
        requestedFrom: knownPlace(link.country),
        action:
          (replaced ? `took the place of ${replaced}` : 'added as a new device') +
          (turnedOff.length > 0 ? `. Turned off: ${turnedOff.join(', ')}` : ''),
        keyName,
        apiKeysUrl: `${base}/dashboard`,
        changePasswordUrl: `${base}/dashboard/account/change-password`,
      },
      meta: { deviceLinkId: String(link._id) },
    })
  }

  // The plan's device limit, or null for no limit. A failed lookup means no limit, as elsewhere.
  private async deviceLimit(userId: Types.ObjectId): Promise<number | null> {
    try {
      const limits = await this.billingService.getUserLimits(String(userId))
      const limit = limits?.deviceLimit
      return typeof limit === 'number' && limit >= 0 ? limit : null
    } catch (error) {
      this.logger.error(`device link limit lookup failed: ${error?.message ?? error}`)
      return null
    }
  }

  // The plan the page may offer at the limit. None when the app came from a
  // store whose rules forbid a way to buy from inside the app, or may have.
  private async deviceUpgrade(
    link: DeviceLink,
    userId: Types.ObjectId,
    activeDevices: number,
  ): Promise<DeviceUpgrade | null> {
    const source = installSourceFor(link.installerPackage)
    if (source === 'play_store' || source === 'unknown') return null
    let timer: NodeJS.Timeout | undefined
    const late = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), UPGRADE_LOOKUP_MAX_MS)
    })
    try {
      return await Promise.race([
        this.billingService.deviceUpgradeFor(String(userId), activeDevices),
        late,
      ])
    } catch (error) {
      this.logger.error(`device upgrade lookup failed: ${error?.message ?? error}`)
      return null
    } finally {
      clearTimeout(timer)
    }
  }

  /**
   * Tells accounts the device limit kept a phone out, by the same notice and
   * email as the API key setup. It runs after the code expired, so a user who
   * replaced a device, made room or got in on a second try hears nothing.
   */
  @Cron(CronExpression.EVERY_5_MINUTES, { waitForCompletion: true })
  async runLimitNotices(): Promise<void> {
    await this.sendLimitNotices(new Date())
  }

  async sendLimitNotices(now: Date): Promise<void> {
    try {
      const links = await this.deviceLinkModel
        .find({
          status: { $in: ['pending', 'expired', 'denied'] },
          expiresAt: {
            $gt: new Date(now.getTime() - LIMIT_NOTICE_MAX_AGE_MS),
            $lte: new Date(now.getTime() - LIMIT_NOTICE_WAIT_MS),
          },
          limitReachedBy: { $exists: true },
          limitCheckedAt: { $exists: false },
          // A delivery can be refused long after the code expired
          updatedAt: { $lte: new Date(now.getTime() - LIMIT_NOTICE_WAIT_MS) },
        })
        .limit(LIMIT_NOTICE_BATCH)
        .lean()
      for (const link of links) {
        try {
          await this.sendLimitNotice(link, now)
        } catch (error) {
          this.logger.error(`device limit notice failed: ${error?.message ?? error}`)
        }
      }
    } catch (error) {
      this.logger.error(`device limit notices failed: ${error?.message ?? error}`)
    }
  }

  private async sendLimitNotice(link: DeviceLink, now: Date): Promise<void> {
    // A newer try is open or inside its own wait: decided on a later run
    const tryingAgain = await this.deviceLinkModel.exists({
      status: { $in: ['pending', 'expired', 'denied'] },
      expiresAt: { $gt: new Date(now.getTime() - LIMIT_NOTICE_WAIT_MS) },
      createdAt: { $gt: link.createdAt },
      $or: [
        { limitReachedBy: link.limitReachedBy },
        ...(link.installId ? [{ installId: link.installId }] : []),
      ],
    })
    if (tryingAgain) return
    // Claimed first, so two servers never both send
    const claimed = await this.deviceLinkModel.updateOne(
      { _id: link._id, limitCheckedAt: { $exists: false } },
      { $set: { limitCheckedAt: now } },
    )
    if (claimed.matchedCount === 0) return
    try {
      await this.notifyIfKeptOut(link)
    } catch (error) {
      // A later run tries again
      await this.deviceLinkModel.updateOne({ _id: link._id }, { $unset: { limitCheckedAt: 1 } })
      throw error
    }
  }

  private async notifyIfKeptOut(link: DeviceLink): Promise<void> {
    const userId = link.limitReachedBy
    const user = (await this.usersService.findOne({ _id: userId })) as AccountUser | null
    if (!user || user.isBanned || user.accountDeletionRequestedAt) return

    const limit = await this.deviceLimit(userId)
    if (limit === null) return
    const active = await this.deviceModel.countDocuments({ user: userId, enabled: true })
    if (active < limit) return
    const connectedSince =
      (await this.deviceLinkModel.exists({
        user: userId,
        createdAt: { $gte: link.createdAt },
        status: { $in: APPROVED_STATES },
      })) ||
      (await this.deviceModel.exists({ user: userId, createdAt: { $gte: link.createdAt } }))
    if (connectedSince) return
    await this.billingService.notifyDeviceLimitReached(userId, limit, active)
  }

  // Each lookup, approve and deny counts before the code is read, in one
  // increment, so a parallel burst cannot pass the cap. A user who reached
  // the wrong-code limit is refused before the code is read as well.
  private async countCodeAttempt(user: AccountUser): Promise<void> {
    const { isBlocked } = await this.throttlerStorage.increment(
      `device-link-code-attempt:${String(user._id)}`,
      HOUR_MS,
      CODE_ATTEMPTS_PER_HOUR,
      0,
      THROTTLER_NAME,
    )
    if (isBlocked || this.wrongCodeCount(user, Date.now()) >= WRONG_CODES_PER_HOUR) {
      throw fail(HttpStatus.TOO_MANY_REQUESTS, { error: ERRORS.tooManyCodes })
    }
  }

  private wrongCodeCount(user: AccountUser, now: number): number {
    const entry = this.wrongCodes.get(String(user._id))
    return entry && entry.resetAt > now ? entry.count : 0
  }

  // Counts the wrong code as soon as it is known and answers the 404
  private wrongCode(user: AccountUser): HttpException {
    const now = Date.now()
    const key = String(user._id)
    const entry = this.wrongCodes.get(key)
    if (entry && entry.resetAt > now) {
      entry.count += 1
    } else {
      this.wrongCodes.delete(key)
      this.wrongCodes.set(key, { count: 1, resetAt: now + HOUR_MS })
    }
    if (this.wrongCodes.size > WRONG_CODE_USERS_MAX) {
      for (const [other, value] of this.wrongCodes) {
        if (value.resetAt <= now) this.wrongCodes.delete(other)
      }
      for (const other of this.wrongCodes.keys()) {
        if (this.wrongCodes.size <= WRONG_CODE_USERS_MAX) break
        this.wrongCodes.delete(other)
      }
    }
    return fail(HttpStatus.NOT_FOUND, { error: ERRORS.codeNotFound })
  }

  private isMine(link: DeviceLink, user: AccountUser): boolean {
    return !!link.user && String(link.user) === String(user._id)
  }

  private deniedBy(link: DeviceLink, user: AccountUser): boolean {
    return !!link.deniedBy && String(link.deniedBy) === String(user._id)
  }

  // The request a code names, as this user may see it, or a 404
  private async findForUser(
    user: AccountUser,
    rawCode: unknown,
    now: Date,
  ): Promise<{ link: DeviceLink; view: 'pending' | 'approved' | 'denied' }> {
    const code = normalizeCode(rawCode)
    const link = code ? await this.deviceLinkModel.findOne({ code }).lean() : null
    if (link) {
      if (link.status === 'pending' && link.expiresAt.getTime() > now.getTime()) {
        return { link, view: 'pending' }
      }
      if (this.isMine(link, user) && APPROVED_STATES.includes(link.status)) {
        return { link, view: 'approved' }
      }
      if (link.status === 'denied' && (this.isMine(link, user) || this.deniedBy(link, user))) {
        return { link, view: 'denied' }
      }
    }
    throw this.wrongCode(user)
  }

  private async choicesFor(
    link: DeviceLink,
    user: AccountUser,
    req: RequestLike,
    now: Date,
    preferredDeviceId?: string,
    browserDevice?: BrowserDevice,
  ): Promise<{
    choices: Choices
    same: boolean
    strong: boolean
    match: NetworkMatch
    browser: NetworkFacts
    modelMatch: boolean
    defaultChoice: { currentDefaultName: string | null } | null
    active: LinkDevice[]
  }> {
    const devices = await this.deviceModel
      .find(
        { user: user._id },
        'name brand model enabled turnedOffBy turnedOffAt isDefault lastHeartbeat heartbeatIntervalMinutes +phoneId +phoneSigner +phoneIdSource',
      )
      .lean()
    const deviceIds = devices.map((device) => device._id)
    const keyed = deviceIds.length
      ? await this.apiKeyModel.distinct('linkedDevice', {
          user: user._id,
          source: DEVICE_LINK_KEY_SOURCE,
          linkedDevice: { $in: deviceIds },
          $or: [{ revokedAt: { $exists: false } }, { revokedAt: null }],
        })
      : []
    const withKeys = new Set(keyed.map((id) => String(id)))
    const choiceDevices: ChoiceDevice[] = devices.map((device) => ({
      ...device,
      _id: device._id,
      hasSignInKey: withKeys.has(String(device._id)),
    }))

    const requestDeviceId = link.requestDeviceId ? String(link.requestDeviceId) : undefined
    let otherAccountDevice: ChoiceDevice | null = null
    if (requestDeviceId && !devices.some((device) => String(device._id) === requestDeviceId)) {
      otherAccountDevice = await this.deviceModel
        .findOne(
          { _id: link.requestDeviceId, user: { $ne: user._id } },
          'brand model +phoneId +phoneSigner +phoneIdSource',
        )
        .lean()
    }

    const address = resolveClientAddress(req)
    const browser = networkFacts(address.ip, address.asn, address.country)
    const match = networkMatch(link, browser)
    const strong = match === 'exact' || match === 'seen'
    const same = match !== 'none'
    const limit = await this.deviceLimit(user._id)
    const activeCount = devices.filter((device) => device.enabled === true).length
    const choices = buildChoices({
      request: {
        brand: link.brand,
        model: link.model,
        phoneId: link.phoneId,
        phoneSigner: link.phoneSigner,
        requestDeviceId,
      },
      devices: choiceDevices,
      otherAccountDevice,
      limit,
      activeCount,
      upgrade:
        limit !== null && activeCount >= limit
          ? await this.deviceUpgrade(link, user._id, activeCount)
          : null,
      strongSameNetwork: strong,
      now,
      preferredDeviceId,
    })
    // The page offers to make a new device the default only when the account
    // has a device already; a first device becomes the default by itself
    let defaultChoice: { currentDefaultName: string | null } | null = null
    if (
      choices.mode === 'choose' &&
      devices.length > 0 &&
      choices.options.some((option) => option.type === 'new')
    ) {
      const current = devices.find((device) => device.isDefault === true && device.enabled === true)
      const name = current
        ? current.name || `${current.brand ?? ''} ${current.model ?? ''}`.trim()
        : ''
      defaultChoice = { currentDefaultName: name || null }
    }
    return {
      choices,
      same,
      strong,
      match,
      browser,
      modelMatch: sameModel(link.model, browserDevice),
      defaultChoice,
      active: devices.filter((device) => device.enabled === true),
    }
  }

  // The devices the page can turn off to make room, at the limit only. They
  // are no choices to connect to, so they are not part of the options.
  private async activeDevices(userId: Types.ObjectId, active: LinkDevice[]) {
    const named = active.length
      ? await this.webhookModel.distinct('deviceIds', {
          user: userId as never,
          isActive: true,
          deletedAt: null,
        })
      : []
    const withWebhook = new Set(named.map((id) => String(id)))
    return active.map((device) => ({
      deviceId: String(device._id),
      name: device.name ?? null,
      brand: device.brand ?? null,
      model: device.model ?? null,
      lastSeenAt: device.lastHeartbeat ? new Date(device.lastHeartbeat).toISOString() : null,
      isDefault: device.isDefault === true,
      // A webhook limited to this device gets nothing from a new one
      hasOwnWebhook: withWebhook.has(String(device._id)),
    }))
  }

  // preferredDevice: the device the dashboard's Reconnect named, if any.
  // browser: browserModel and browserPlatform as the page read them.
  async lookup(
    user: AccountUser,
    rawCode: unknown,
    req: RequestLike,
    preferredDevice?: unknown,
    browser?: unknown,
  ) {
    this.assertOn(user)
    await this.countCodeAttempt(user)
    const now = new Date()
    const { link, view } = await this.findForUser(user, rawCode, now)
    const { choices, same, strong, match, browser: browserNetwork, modelMatch, defaultChoice, active } =
      await this.choicesFor(
        link,
        user,
        req,
        now,
        cleanObjectId(preferredDevice),
        parseBrowserDevice(browser),
      )
    if (view === 'pending') {
      await this.recordLookup(
        link,
        match,
        browserNetwork,
        modelMatch,
        limitBlocks(choices) ? user._id : undefined,
      )
    }
    return {
      mode: choices.mode,
      status: view,
      phone: { name: link.deviceName, brand: link.brand, model: link.model },
      requestedFrom: placeLabel(link.country),
      browserFrom: placeLabel(browserNetwork.country),
      sameNetwork: same,
      strongSameNetwork: strong,
      mustTypeCode: !same,
      accountEmail: user.email,
      emailVerified: !!user.emailVerifiedAt,
      expiresAt: link.expiresAt.toISOString(),
      // Counted on the server, because a browser clock can be wrong
      secondsLeft: Math.max(0, Math.floor((link.expiresAt.getTime() - Date.now()) / 1000)),
      defaultName: choices.defaultName,
      deviceLimit: choices.deviceLimit,
      suggested: choices.suggested,
      message: choices.message,
      options: choices.options,
      activeDevices: choices.deviceLimit.reached ? await this.activeDevices(user._id, active) : [],
      defaultChoice,
    }
  }

  private async recordLookup(
    link: DeviceLink,
    match: NetworkMatch,
    browser: NetworkFacts,
    modelMatch: boolean,
    limitReachedBy: Types.ObjectId | undefined,
  ): Promise<void> {
    const fields: Record<string, unknown> = {
      browserMatch: match,
      browserModelMatch: modelMatch,
      browserNetKind: browser.netKind,
      browserAsn: browser.asn,
      browserCountry: browser.country,
      limitReachedBy,
    }
    const $set: Record<string, unknown> = {}
    const $unset: Record<string, ''> = {}
    for (const [key, value] of Object.entries(fields)) {
      if (value === undefined) $unset[key] = ''
      else $set[key] = value
    }
    try {
      // Only while pending, so a lookup that ends after an approval writes nothing
      await this.deviceLinkModel.updateOne(
        { _id: link._id, status: 'pending' },
        Object.keys($unset).length ? { $set, $unset } : { $set },
      )
    } catch (error) {
      this.logger.error(`device link lookup record failed: ${error?.message ?? error}`)
    }
  }

  // The account filled up after the page opened
  private async recordLimitReached(link: DeviceLink, userId: Types.ObjectId): Promise<void> {
    try {
      await this.deviceLinkModel.updateOne(
        { _id: link._id, status: 'pending' },
        { $set: { limitReachedBy: userId } },
      )
    } catch (error) {
      this.logger.error(`device link limit record failed: ${error?.message ?? error}`)
    }
  }

  async approve(user: AccountUser, rawCode: unknown, body: unknown, req: RequestLike) {
    this.assertOn(user)
    if (user.isBanned || user.accountDeletionRequestedAt) {
      throw fail(HttpStatus.FORBIDDEN, { error: ERRORS.cannotConnect })
    }
    await this.countCodeAttempt(user)
    const now = new Date()
    const { link, view } = await this.findForUser(user, rawCode, now)
    if (view !== 'pending') throw this.wrongCode(user)

    const input = parseApproveBody(body)
    if (!input) throw fail(HttpStatus.BAD_REQUEST, { error: ERRORS.choice })

    // The device the page was asked to suggest, so changedSuggestion compares
    // with the suggestion the page showed
    const preferred =
      body && typeof body === 'object' ? cleanObjectId((body as Record<string, unknown>).device) : undefined
    const { choices, same, match, active } = await this.choicesFor(
      link,
      user,
      req,
      now,
      preferred,
      parseBrowserDevice(body),
    )
    // On another network the page must send the code the user typed
    // TYPED_CODE tells the page to show the code field
    if (!same && input.typedCode === undefined) {
      throw fail(HttpStatus.BAD_REQUEST, { error: ERRORS.codeMismatch, code: 'TYPED_CODE' })
    }
    if (input.typedCode !== undefined && input.typedCode !== link.code) {
      throw fail(HttpStatus.BAD_REQUEST, { error: ERRORS.codeMismatch, code: 'TYPED_CODE' })
    }

    const turnOff = input.turnOff ?? []
    if (turnOff.length > 0 && !this.canTurnOff(turnOff, input, choices, active)) {
      throw fail(HttpStatus.BAD_REQUEST, { error: ERRORS.choice })
    }
    const limit = choices.deviceLimit.limit
    const staying = active.filter((device) => !turnOff.includes(String(device._id))).length
    // Not more devices than the choice needs, for example after an upgrade in
    // another tab
    if (turnOff.length > 0 && (limit === null || staying < limit - 1)) {
      throw fail(HttpStatus.BAD_REQUEST, { error: ERRORS.choice })
    }
    const chosen = checkChoice(
      choices,
      input,
      turnOff.length > 0 && staying < limit,
    )
    if (chosen.ok === false) {
      if (chosen.reason === 'limit' && choices.deviceLimit.limit !== null) {
        if (limitBlocks(choices)) await this.recordLimitReached(link, user._id)
        throw fail(HttpStatus.CONFLICT, {
          error: m2Text(
            choices.deviceLimit.limit,
            !!choices.deviceLimit.upgrade,
            Math.max(choices.deviceLimit.active, choices.deviceLimit.limit),
          ),
          code: 'DEVICE_LIMIT',
        })
      }
      throw fail(HttpStatus.BAD_REQUEST, { error: ERRORS.choice })
    }

    const picked = chosen.action === 'new' ? 'new' : chosen.option.deviceId
    // Taken after the reads, so slow reads cannot approve a code that expired meanwhile
    const decidedAt = new Date()
    const update: Partial<DeviceLink> = {
      status: 'approved',
      user: user._id,
      action: chosen.action,
      mode: choices.mode,
      changedSuggestion: choices.suggested !== null && choices.suggested !== picked,
      approveMatch: match,
      codeTyped: input.typedCode !== undefined,
      approvedAt: decidedAt,
    }
    if (chosen.action === 'new') {
      update.chosenName = input.action === 'new' && input.name ? input.name : choices.defaultName
    } else {
      update.chosenDeviceId = new Types.ObjectId(chosen.option.deviceId)
      if (chosen.turnOn !== undefined) update.turnOn = chosen.turnOn
    }
    if (input.makeDefault) update.makeDefault = true
    if (turnOff.length > 0) update.turnOff = turnOff.map((id) => new Types.ObjectId(id))
    const approved = await this.deviceLinkModel.findOneAndUpdate(
      { _id: link._id, status: 'pending', expiresAt: { $gt: decidedAt } },
      { $set: update, $unset: { deleteAt: 1 } },
    )
    if (!approved) throw fail(HttpStatus.NOT_FOUND, { error: ERRORS.codeNotFound })
    return { status: 'approved' }
  }

  // Only active devices of this account, and never the chosen one. Every refusal reads the same, so it tells
  // nothing about a device of another account.
  private canTurnOff(
    turnOff: string[],
    input: ApproveInput,
    choices: Choices,
    active: LinkDevice[],
  ): boolean {
    const activeIds = new Set(active.map((device) => String(device._id)))
    if (!turnOff.every((id) => activeIds.has(id))) return false
    if (input.action === 'new') return true
    if (turnOff.includes(input.deviceId) || input.turnOn !== true) return false
    return choices.options.some(
      (option) =>
        option.type === 'reconnect' && option.deviceId === input.deviceId && option.turnOn !== null,
    )
  }

  async deny(user: AccountUser, rawCode: unknown) {
    this.assertOn(user)
    await this.countCodeAttempt(user)
    const now = new Date()
    const code = normalizeCode(rawCode)
    const denied = code
      ? await this.deviceLinkModel.findOneAndUpdate(
          { code, status: 'pending', expiresAt: { $gt: now } },
          // A pending request has no owner; the cancel does not make one
          { $set: { status: 'denied', deniedBy: user._id } },
        )
      : null
    if (denied) return { status: 'denied' }
    throw this.wrongCode(user)
  }

  async settings(user: AccountUser) {
    const tester = parseTesters(resolveSetting('deviceLinksTesters')).has(
      String(user._id).toLowerCase(),
    )
    // Off when sign-in cannot run here, like lookup and approve
    const enabled =
      this.canRun() &&
      (tester ||
        (resolveSetting('deviceLinksEnabled') === true &&
          resolveSetting('deviceLinksInDashboard') === true))
    return { enabled, defaultTab: await this.defaultTab(user._id, new Date()) }
  }

  // Which tab of the add-device dialog opens first; the first match wins
  async defaultTab(userId: Types.ObjectId, now: Date): Promise<'code' | 'key'> {
    const devices = await this.deviceModel
      .find({ user: userId }, 'lastHeartbeat appVersionCode appVersionInfo')
      .lean()
    if (devices.length === 0) return 'code'
    if (await this.apiKeyModel.exists({ user: userId, source: DEVICE_LINK_KEY_SOURCE })) {
      return 'code'
    }
    const since = now.getTime() - RECENT_DEVICE_MS
    const recentNewApp = devices.some(
      (device) =>
        device.lastHeartbeat &&
        new Date(device.lastHeartbeat).getTime() > since &&
        deviceVersionCode(device) >= SIGN_IN_MIN_VERSION_CODE,
    )
    return recentNewApp ? 'code' : 'key'
  }
}
