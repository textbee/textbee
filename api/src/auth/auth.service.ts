import { HttpException, HttpStatus, Injectable } from '@nestjs/common'
import { USER_EMAIL_EXISTS_ERROR, UsersService } from '../users/users.service'
import { UserRollupService } from '../users/user-rollup.service'
import { sanitizeAttribution } from '../users/attribution'
import { AnalyticsService } from '../analytics/analytics.service'
import { JwtService } from '@nestjs/jwt'
import * as bcrypt from 'bcryptjs'
import { createHash, randomInt, randomUUID } from 'crypto'
import { InjectModel } from '@nestjs/mongoose'
import {
  ApiKey,
  ApiKeyDocument,
  APP_CONNECTION_KEY_SOURCE,
  AppScope,
  DEVICE_LINK_KEY_SOURCE,
  REPLACED_INSTALL_REVOKE,
} from './schemas/api-key.schema'
import {
  AppConnection,
  AppConnectionDocument,
} from '../app-connections/schemas/app-connection.schema'
import { ZAPIER_CLIENT_KEY } from '../app-connections/zapier-app'
import {
  ApiKeyTombstone,
  ApiKeyTombstoneDocument,
} from './schemas/api-key-tombstone.schema'
import { Model, Types } from 'mongoose'
import { User, UserDocument } from '../users/schemas/user.schema'
import { Device, DeviceDocument } from '../gateway/schemas/device.schema'
import { API_KEY_DEVICE_WINDOW_MS } from '../gateway/api-key-usage'
import { resolveSetting } from '../gateway/app-settings'
import axios from 'axios'
import {
  PasswordReset,
  PasswordResetDocument,
} from './schemas/password-reset.schema'
import { MailService } from '../mail/mail.service'
import { appPublicUrl } from '../mail/email-links'
import { TurnstileService } from '../common/turnstile.service'
import { escapeRegExp } from '../common/escape-regexp'
import { pickLocation } from '../common/client-address'
import { RequestContext } from '../common/request-context'
import { RequestResetPasswordInputDTO, ResetPasswordInputDTO } from './auth.dto'
import { AccessFootprintService } from './access-footprint.service'
import {
  EmailVerification,
  EmailVerificationDocument,
} from './schemas/email-verification.schema'
import {
  EmailHistory,
  EmailHistoryDocument,
} from './schemas/email-history.schema'
import { TemplatedResult } from '../mail/mail.service'

// Failed OTP submissions allowed against a single password reset record.
const MAX_PASSWORD_RESET_ATTEMPTS = 5
const DAY_MS = 24 * 60 * 60 * 1000

// Minutes to wait after the 1st, 2nd, 3rd... verification email to one address
// in a day. The last value repeats.
const VERIFICATION_RESEND_WAITS = [1, 3, 5, 30, 60]
// Verification emails per account in a day, across all its addresses.
const MAX_VERIFICATION_EMAILS_PER_DAY = 10
const VERIFICATION_LINK_LIFETIME_MS = DAY_MS
// Wait after an email that could not be sent.
const VERIFICATION_FAILED_SEND_WAIT_MS = 60 * 1000

// A verification code starts with the id of its row.
const VERIFICATION_ROW_ID = /^([0-9a-f]{24})\./

const waitText = (seconds: number): string => {
  const [count, unit] =
    seconds < 60
      ? [seconds, 'second']
      : seconds < 3600
        ? [Math.ceil(seconds / 60), 'minute']
        : [Math.ceil(seconds / 3600), 'hour']
  return `${count} ${unit}${count === 1 ? '' : 's'}`
}

// The app an app connection key was made for, as GET /auth/api-keys shows it
export type ConnectionKeyApp = {
  name: string
  confirmed: boolean
  kind: string
  returnHost: string
  isZapier: boolean
}

export const API_KEY_PREFIX = 'txb_'
const API_KEY_BODY_LENGTH = 32
const API_KEY_BODY_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'

// The legacy lookup goes by the first 17 characters of a key. Every key it
// can find starts like a UUID or like a key in the current format.
const LEGACY_LOOKUP_KEY_START =
  /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{3}|txb_[A-Za-z0-9]{13})/

// The last 4 characters of a current-format key, stored so the dashboard
// can show them. Never for an older UUID key: its stored start already shows
// much of it, and the tail would leave too few unknown bits beside its hash.
export function keyTailOf(apiKey: string): string | undefined {
  return apiKey.startsWith(API_KEY_PREFIX) ? apiKey.slice(-4) : undefined
}

export function canUseLegacyKeyLookup(apiKeyString: string): boolean {
  return LEGACY_LOOKUP_KEY_START.test(apiKeyString)
}

// For register and login, which hold the hash in memory before responding.
export const withoutPassword = (user: UserDocument) => {
  const { password, ...safe } = user.toObject()
  return safe
}

const googleAccountConflict = () =>
  new HttpException(
    {
      error:
        'This email is linked to another Google account. Sign in with your password or reset it.',
    },
    HttpStatus.CONFLICT,
  )

@Injectable()
export class AuthService {
  constructor(
    private usersService: UsersService,
    private readonly userRollup: UserRollupService,
    private jwtService: JwtService,
    @InjectModel(ApiKey.name) private apiKeyModel: Model<ApiKeyDocument>,
    @InjectModel(ApiKeyTombstone.name)
    private apiKeyTombstoneModel: Model<ApiKeyTombstoneDocument>,
    @InjectModel(PasswordReset.name)
    private passwordResetModel: Model<PasswordResetDocument>,
    private accessFootprintService: AccessFootprintService,
    @InjectModel(EmailVerification.name)
    private emailVerificationModel: Model<EmailVerificationDocument>,
    private readonly mailService: MailService,
    private readonly turnstileService: TurnstileService,
    private readonly analyticsService: AnalyticsService,
    @InjectModel(EmailHistory.name)
    private emailHistoryModel: Model<EmailHistoryDocument>,
    @InjectModel(Device.name) private deviceModel: Model<DeviceDocument>,
    @InjectModel(AppConnection.name)
    private appConnectionModel: Model<AppConnectionDocument>,
  ) {}

  async login(userData: any, requestContext?: RequestContext) {
    await this.turnstileService.verify(userData.turnstileToken)

    if (typeof userData.email !== 'string') {
      throw new HttpException(
        { error: 'Invalid credentials' },
        HttpStatus.UNAUTHORIZED,
      )
    }

    const user = await this.usersService.findOneWithPassword({
      email: userData.email.trim(),
    })
    if (!user) {
      throw new HttpException(
        { error: 'Invalid credentials' },
        HttpStatus.UNAUTHORIZED,
      )
    }

    // Accounts created with Google have no stored password.
    if (
      !userData.password ||
      !user.password ||
      !(await bcrypt.compare(userData.password, user.password))
    ) {
      throw new HttpException(
        { error: 'Invalid credentials' },
        HttpStatus.UNAUTHORIZED,
      )
    }

    user.lastLoginAt = new Date()
    this.usersService.touchClient(user, requestContext?.userAgent)
    await user.save()

    const payload = { email: user.email, sub: user._id }
    return {
      accessToken: this.jwtService.sign(payload),
      user: withoutPassword(user),
    }
  }

  // tokeninfo only proves Google signed the token, not that it was issued for
  // this app, so the audience and the verified-email flag are checked here.
  private assertGoogleTokenIsForThisApp(tokenInfo: {
    aud?: string
    email_verified?: boolean | string
  }) {
    const allowedAudiences = (process.env.GOOGLE_CLIENT_ID ?? '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean)

    if (!allowedAudiences.length) {
      // Unset in this environment: log rather than reject, so a missing config
      // value cannot take Google sign-in down. Set GOOGLE_CLIENT_ID to enable.
      console.error(
        'loginWithGoogle: GOOGLE_CLIENT_ID is not set, skipping audience check',
      )
    } else if (!allowedAudiences.includes(tokenInfo.aud)) {
      throw new HttpException(
        { error: 'Unauthorized' },
        HttpStatus.UNAUTHORIZED,
      )
    }

    if (
      tokenInfo.email_verified !== true &&
      tokenInfo.email_verified !== 'true'
    ) {
      throw new HttpException(
        { error: 'Google account email is not verified' },
        HttpStatus.UNAUTHORIZED,
      )
    }
  }

  async loginWithGoogle(
    idToken: string,
    signupContext?: RequestContext & { attribution?: unknown },
  ) {
    const response = await axios.get(
      `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(
        idToken,
      )}`,
    )

    this.assertGoogleTokenIsForThisApp(response.data)

    const { sub: googleId, name, email, picture } = response.data
    if (
      typeof googleId !== 'string' ||
      !googleId ||
      typeof email !== 'string' ||
      !email.trim()
    ) {
      throw new HttpException(
        { error: 'Unauthorized' },
        HttpStatus.UNAUTHORIZED,
      )
    }
    const profile = {
      googleId,
      email: email.trim().toLowerCase(),
      name,
      picture,
    }

    let result: { user: UserDocument; isNewUser: boolean } | null
    try {
      result = await this.findOrCreateGoogleUser(profile, signupContext)
    } catch (e) {
      // A concurrent first sign-in created or linked the account first.
      const isDuplicate =
        e?.code === 11000 ||
        (e instanceof HttpException &&
          e.getStatus() === HttpStatus.BAD_REQUEST &&
          (e.getResponse() as { error?: unknown })?.error ===
            USER_EMAIL_EXISTS_ERROR)
      if (!isDuplicate) throw e
      result = null
    }
    // No result: the account changed after it was read, so look it up once more.
    if (!result) {
      result = await this.findOrCreateGoogleUser(profile, signupContext)
    }
    if (!result) throw googleAccountConflict()
    const { user, isNewUser } = result

    if (isNewUser) {
      this.analyticsService.userRegistered(user as any, signupContext)
    }

    const payload = { email: user.email, sub: user._id }
    return {
      accessToken: this.jwtService.sign(payload),
      user: withoutPassword(user),
      isNewUser,
    }
  }

  private async findOrCreateGoogleUser(
    profile: { googleId: string; email: string; name: string; picture: string },
    signupContext?: RequestContext & { attribution?: unknown },
  ): Promise<{ user: UserDocument; isNewUser: boolean } | null> {
    const { googleId, email, name, picture } = profile
    let isNewUser = false
    const linked = await this.usersService.find(
      { googleId, 'meta.mergedInto': { $exists: false } },
      { sort: { lastLoginAt: -1 }, limit: 5 },
    )
    let user =
      linked.find((candidate) => candidate.email?.toLowerCase() === email) ??
      linked[0] ??
      null

    if (user) {
      if (!user.emailVerifiedAt && user.email?.toLowerCase() === email) {
        user.emailVerifiedAt = new Date()
      }
    } else {
      user = await this.usersService.findOne({ email })

      if (!user) {
        // Attribution is sent on every sign-in, applied only to a new account.
        user = await this.usersService.create({
          name,
          email,
          googleId,
          emailVerifiedAt: new Date(),
          attribution: sanitizeAttribution(signupContext?.attribution),
          userAgent: signupContext?.userAgent,
          country: signupContext?.country,
          location: pickLocation(signupContext),
        })
        isNewUser = true
      } else if (user.googleId && user.googleId !== googleId) {
        throw googleAccountConflict()
      } else if (!user.googleId) {
        const now = new Date()
        const unverified = !user.emailVerifiedAt
        // An unproven address loses its password and open links, unless waived.
        const clearCredentials =
          unverified &&
          !(await this.usersService.findOne({
            _id: user._id,
            emailVerificationWaivedAt: { $ne: null },
          }))
        const isLinked = await this.usersService.linkGoogleAccount(
          user._id,
          email,
          googleId,
          {
            verifiedAt: unverified ? now : undefined,
            removePassword: clearCredentials,
          },
        )
        if (!isLinked) return null

        if (clearCredentials) {
          await Promise.all([
            this.passwordResetModel.updateMany(
              { user: user._id, expiresAt: { $gt: now } },
              { $set: { expiresAt: now } },
            ),
            this.emailVerificationModel.updateMany(
              { user: user._id, expiresAt: { $gt: now } },
              { $set: { expiresAt: now } },
            ),
          ])
        }

        // Already written by the link, so the save below does not send them.
        user.googleId = googleId
        user.unmarkModified('googleId')
        if (unverified) {
          user.emailVerifiedAt = now
          user.unmarkModified('emailVerifiedAt')
        }
      }
    }

    if (user.name !== name) {
      user.name = name
    }

    if (user.avatar !== picture) {
      user.avatar = picture
    }

    user.lastLoginAt = new Date()
    if (!isNewUser) {
      this.usersService.touchClient(user, signupContext?.userAgent)
    }
    await user.save()

    return { user, isNewUser }
  }

  async register(userData: any, requestContext?: RequestContext) {
    await this.turnstileService.verify(userData.turnstileToken)

    if (typeof userData.email !== 'string') {
      throw new HttpException({ error: 'Invalid email' }, HttpStatus.BAD_REQUEST)
    }
    const email = userData.email.trim()

    const existingUser = await this.usersService.findOne({ email })
    if (existingUser) {
      throw new HttpException(
        { error: 'User already exists, please login instead' },
        HttpStatus.BAD_REQUEST,
      )
    }

    await this.validateEmail(email)
    await this.validatePassword(userData.password)

    const hashedPassword = await bcrypt.hash(userData.password, 10)
    // Named explicitly rather than spread: the request body is attacker
    // controlled and there is no global ValidationPipe, so spreading it would
    // let any field reach the document.
    const user = await this.usersService.create({
      name: userData.name,
      email,
      phone: userData.phone,
      password: hashedPassword,
      marketingOptIn: userData.marketingOptIn === true,
      attribution: sanitizeAttribution(userData.attribution),
      userAgent: requestContext?.userAgent,
      country: requestContext?.country,
      location: pickLocation(requestContext),
    })

    user.lastLoginAt = new Date()
    await user.save()

    this.analyticsService.userRegistered(user as any, requestContext)

    this.sendEmailVerificationEmail(user).catch((e) => {
      console.log('Failed to send email verification email')
      console.log(e)
    })

    const payload = { email: user.email, sub: user._id }

    return {
      accessToken: this.jwtService.sign(payload),
      user: withoutPassword(user),
    }
  }

  async requestResetPassword({
    email,
    turnstileToken,
  }: RequestResetPasswordInputDTO) {
    await this.turnstileService.verify(turnstileToken)

    // Both branches below return this, so the response says nothing about
    // whether the address is registered.
    const acceptedResponse = {
      message: 'If email is found you will receive a password reset email',
    }

    // Guards against a non-string reaching the query as a Mongo operator.
    if (typeof email !== 'string') {
      return acceptedResponse
    }

    const user = await this.usersService.findOne({ email })
    if (!user) {
      return acceptedResponse
    }

    // Check if user has requested password reset more than 5 times in the last 24 hours
    const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000)
    const resetCount = await this.passwordResetModel.countDocuments({
      user: user._id,
      createdAt: { $gte: twentyFourHoursAgo },
    })

    if (resetCount >= 5) {
      throw new HttpException(
        { error: 'Too many password reset requests. Please try again later.' },
        HttpStatus.TOO_MANY_REQUESTS,
      )
    }

    const otp = randomInt(100000, 1000000).toString()
    const expiresAt = new Date(Date.now() + 20 * 60 * 1000)

    const hashedOtp = await bcrypt.hash(otp, 10)
    const passwordReset = new this.passwordResetModel({
      user: user._id,
      email: user.email,
      otp: hashedOtp,
      expiresAt,
    })
    await passwordReset.save()

    const resetUrl = `${appPublicUrl()}/reset-password?email=${encodeURIComponent(user.email)}&otp=${otp}`

    await this.mailService.sendTemplated({
      key: 'T2',
      userId: user._id,
      to: user.email,
      vars: { resetUrl, otp, linkTtl: '20 minutes' },
      redactVars: ['resetUrl', 'otp'],
    })

    return acceptedResponse
  }

  async resetPassword({ email, otp, newPassword }: ResetPasswordInputDTO) {
    // Matches the other failure paths below so an unknown address is not
    // distinguishable from a bad code.
    const invalidOtp = new HttpException(
      { error: 'Invalid OTP' },
      HttpStatus.BAD_REQUEST,
    )

    if (typeof email !== 'string') {
      throw invalidOtp
    }

    const user = await this.usersService.findOne({ email })
    if (!user) {
      throw invalidOtp
    }
    const latestReset =
      await this.passwordResetModel.findOne<PasswordResetDocument>(
        {
          user: user._id,
          expiresAt: { $gt: new Date() },
        },
        null,
        { sort: { createdAt: -1 } },
      )

    if (!latestReset) {
      throw new HttpException({ error: 'Invalid OTP' }, HttpStatus.BAD_REQUEST)
    }

    // Older rows carry no address: they hold only if the email has not changed since.
    const isStale = latestReset.email
      ? latestReset.email !== user.email
      : !!(await this.emailHistoryModel.exists({
          user: user._id,
          changedAt: { $gt: latestReset.createdAt ?? new Date(0) },
        }))
    if (isStale) {
      throw invalidOtp
    }

    // Claim an attempt atomically so concurrent guesses cannot all read the
    // same count and slip past the cap. A null result means the record is
    // already locked out and a fresh reset request is required.
    const passwordReset = await this.passwordResetModel.findOneAndUpdate(
      {
        _id: latestReset._id,
        expiresAt: { $gt: new Date() },
        // Records predating this counter have no attempts field at all.
        $or: [
          { attempts: { $lt: MAX_PASSWORD_RESET_ATTEMPTS } },
          { attempts: { $exists: false } },
        ],
      },
      { $inc: { attempts: 1 } },
      { returnDocument: 'after' },
    )

    if (!passwordReset || !(await bcrypt.compare(otp, passwordReset.otp))) {
      throw new HttpException({ error: 'Invalid OTP' }, HttpStatus.BAD_REQUEST)
    }

    const hashedPassword = await bcrypt.hash(newPassword, 10)
    user.password = hashedPassword
    await user.save()

    passwordReset.expiresAt = new Date(Date.now())
    await passwordReset.save()

    this.mailService
      .sendTemplated({ key: 'T3', userId: user._id, to: user.email })
      .catch((e) => {
        console.log('Failed to send password changed email', e?.message)
      })

    return { message: 'Password reset successfully' }
  }

  async updateProfile(
    input: { name: string; phone: string },
    user: UserDocument,
  ) {
    return this.usersService.updateProfile(input, user)
  }

  async changePassword(
    input: { oldPassword: string; newPassword: string },
    user: UserDocument,
  ) {
    const userToUpdate = await this.usersService.findOneWithPassword({
      _id: user._id,
    })
    if (!userToUpdate) {
      throw new HttpException({ error: 'User not found' }, HttpStatus.NOT_FOUND)
    }
    if (
      !input.oldPassword ||
      !userToUpdate.password ||
      !(await bcrypt.compare(input.oldPassword, userToUpdate.password))
    ) {
      throw new HttpException(
        { error: 'Invalid old password' },
        HttpStatus.BAD_REQUEST,
      )
    }

    await this.validatePassword(input.newPassword)

    const hashedPassword = await bcrypt.hash(input.newPassword, 10)
    userToUpdate.password = hashedPassword
    await userToUpdate.save()
  }

  async sendEmailVerificationEmail(user: UserDocument) {
    if ((await this.sendVerificationLink(user, user.email)) !== 'sent') {
      throw new HttpException(
        {
          error:
            'We could not send the email. Check your address or contact support.',
        },
        HttpStatus.UNPROCESSABLE_ENTITY,
      )
    }
    return { message: 'Email verification email sent' }
  }

  /** How many links went to `email` in the last day, and when the next one can. */
  async verificationResendStatus(
    user: Pick<UserDocument, '_id' | 'email'>,
    email: string = user.email,
  ): Promise<{ sentCount: number; retryAfterSeconds: number }> {
    const now = Date.now()
    const recent = await this.emailVerificationModel
      .find({
        user: user._id,
        createdAt: { $gte: new Date(now - DAY_MS) },
        source: { $ne: 'reminder' },
      })
      .sort({ createdAt: -1 })
      .select('email createdAt sendFailed')
      .lean()
    const rows = recent.filter((row) => !row.sendFailed)
    // Older rows carry no address and count for the current one.
    const forAddress = rows.filter((row) => (row.email ?? user.email) === email)

    let nextAt = recent[0]?.sendFailed
      ? recent[0].createdAt.getTime() + VERIFICATION_FAILED_SEND_WAIT_MS
      : 0
    if (forAddress.length) {
      const step = Math.min(forAddress.length, VERIFICATION_RESEND_WAITS.length)
      nextAt = Math.max(
        nextAt,
        forAddress[0].createdAt.getTime() +
          VERIFICATION_RESEND_WAITS[step - 1] * 60 * 1000,
      )
    }
    const oldestCounted = rows[MAX_VERIFICATION_EMAILS_PER_DAY - 1]
    if (oldestCounted) {
      nextAt = Math.max(nextAt, oldestCounted.createdAt.getTime() + DAY_MS)
    }

    return {
      sentCount: forAddress.length,
      retryAfterSeconds: Math.max(0, Math.ceil((nextAt - now) / 1000)),
    }
  }

  async verificationEmailStatus(user: UserDocument) {
    return {
      ...(await this.verificationResendStatus(user)),
      sender: this.mailService.notificationsAddress(),
    }
  }

  /** Mails a T1 link bound to `email`, unless the account must wait first. */
  async sendVerificationLink(
    user: Pick<UserDocument, '_id' | 'email'>,
    email: string,
  ): Promise<TemplatedResult> {
    const { retryAfterSeconds } = await this.verificationResendStatus(user, email)
    if (retryAfterSeconds > 0) {
      throw new HttpException(
        {
          error: `You can request another verification email in ${waitText(retryAfterSeconds)}.`,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      )
    }

    const rowId = new Types.ObjectId()
    const verificationUrl = await this.mintEmailVerificationLink(user, email, {
      rowId,
    })

    let result: TemplatedResult = 'failed'
    try {
      result = await this.mailService.sendTemplated({
        key: 'T1',
        userId: user._id,
        to: email,
        vars: { verificationUrl, linkTtl: '24 hours' },
        redactVars: ['verificationUrl'],
      })
    } finally {
      // The row stays: after a timeout the email can still arrive.
      if (result !== 'sent') {
        await this.emailVerificationModel.updateOne(
          { _id: rowId },
          { $set: { sendFailed: true } },
        )
      }
    }
    return result
  }

  /** Stores a new hashed verification code for `email` and returns its link. */
  async mintEmailVerificationLink(
    user: Pick<UserDocument, '_id'>,
    email: string,
    {
      lifetimeMs = VERIFICATION_LINK_LIFETIME_MS,
      source,
      rowId = new Types.ObjectId(),
    }: {
      lifetimeMs?: number
      source?: 'reminder'
      rowId?: Types.ObjectId
    } = {},
  ): Promise<string> {
    const verificationCode = `${rowId}.${randomUUID()}`
    const hashedVerificationCode = await bcrypt.hash(verificationCode, 10)

    await new this.emailVerificationModel({
      _id: rowId,
      user: user._id,
      email,
      verificationCode: hashedVerificationCode,
      expiresAt: new Date(Date.now() + lifetimeMs),
      ...(source && { source }),
    }).save()

    return `${appPublicUrl()}/verify-email?userId=${user._id}&verificationCode=${verificationCode}`
  }

  async verifyEmail({ userId, verificationCode }) {
    const user: UserDocument = await this.usersService.findOne({ _id: userId })
    if (!user) {
      throw new HttpException({ error: 'User not found' }, HttpStatus.NOT_FOUND)
    }
    // Codes made before the row id was added match only the newest open row.
    const rowId = VERIFICATION_ROW_ID.exec(verificationCode)?.[1]
    const emailVerification = await this.emailVerificationModel
      .findOne({
        ...(rowId && { _id: rowId }),
        user: user._id,
        expiresAt: { $gt: new Date() },
      })
      .sort({ createdAt: -1 })
    if (
      !emailVerification ||
      !bcrypt.compareSync(verificationCode, emailVerification.verificationCode)
    ) {
      throw new HttpException(
        { error: 'Invalid verification code' },
        HttpStatus.BAD_REQUEST,
      )
    }

    if (user.emailVerifiedAt) {
      return { message: 'Email already verified' }
    }

    const staleLink = new HttpException(
      { error: 'This link is for a previous email address. Request a new link.' },
      HttpStatus.BAD_REQUEST,
    )

    // Older rows carry no address: they hold only if the email has not changed since.
    const linkEmail = emailVerification.email ?? user.email
    const isStale = emailVerification.email
      ? emailVerification.email !== user.email
      : !!(await this.emailHistoryModel.exists({
          user: user._id,
          changedAt: { $gt: emailVerification.createdAt ?? new Date(0) },
        }))
    if (isStale) {
      throw staleLink
    }

    // Conditional on the address, so a change landing after the read cannot be verified.
    if (!(await this.usersService.markEmailVerified(user._id, linkEmail))) {
      const current = await this.usersService.findOne({ _id: user._id })
      if (current?.emailVerifiedAt) {
        return { message: 'Email already verified' }
      }
      throw staleLink
    }

    return { message: 'Email verified successfully' }
  }

  private sha256(value: string): string {
    return createHash('sha256').update(value).digest('hex')
  }

  private generateApiKeyString(): string {
    let body = ''
    for (let i = 0; i < API_KEY_BODY_LENGTH; i++) {
      body += API_KEY_BODY_ALPHABET[randomInt(API_KEY_BODY_ALPHABET.length)]
    }
    return `${API_KEY_PREFIX}${body}`
  }

  async generateApiKey(currentUser: User) {
    const apiKey = this.generateApiKeyString()
    const hashedApiKey = await bcrypt.hash(apiKey, 10)

    const newApiKey = new this.apiKeyModel({
      apiKey: apiKey.substr(0, 17) + '*'.repeat(18),
      keyTail: keyTailOf(apiKey),
      hashedApiKey,
      hashedApiKeySha256: this.sha256(apiKey),
      user: currentUser._id,
    })

    await newApiKey.save()

    // Activation milestone. Fire and forget: a reporting write must not fail
    // the call that just handed the caller a key they cannot see again.
    this.usersService
      .markMilestone(currentUser._id, 'firstApiKeyAt')
      .catch(() => undefined)

    this.userRollup.refreshQuietly(currentUser._id)

    return { apiKey, message: 'Save this key, it wont be shown again ;)' }
  }

  /**
   * Makes a key for one phone that signed in. It works only for its device
   * (see key-scope.ts) and is not an account milestone.
   */
  async createSignInKey(
    userId: Types.ObjectId,
    deviceId: Types.ObjectId,
    name: string,
    deviceLinkId: Types.ObjectId,
  ): Promise<{ apiKey: string; id: Types.ObjectId }> {
    const apiKey = this.generateApiKeyString()
    const created = await this.apiKeyModel.create({
      apiKey: apiKey.substr(0, 17) + '*'.repeat(18),
      keyTail: keyTailOf(apiKey),
      name,
      hashedApiKey: await bcrypt.hash(apiKey, 10),
      hashedApiKeySha256: this.sha256(apiKey),
      user: userId,
      source: DEVICE_LINK_KEY_SOURCE,
      linkedDevice: deviceId,
      deviceLink: deviceLinkId,
    })
    return { apiKey, id: created._id as Types.ObjectId }
  }

  /**
   * Makes the key for one AI app the user allowed. It works only on the
   * routes in key-scope.ts and is not an account milestone.
   */
  async createAppConnectionKey(
    userId: Types.ObjectId,
    appConnectionId: Types.ObjectId,
    name: string,
    appScope?: AppScope,
  ): Promise<{ apiKey: string; id: Types.ObjectId }> {
    const apiKey = this.generateApiKeyString()
    const created = await this.apiKeyModel.create({
      apiKey: apiKey.substr(0, 17) + '*'.repeat(18),
      keyTail: keyTailOf(apiKey),
      name,
      hashedApiKey: await bcrypt.hash(apiKey, 10),
      hashedApiKeySha256: this.sha256(apiKey),
      user: userId,
      source: APP_CONNECTION_KEY_SOURCE,
      appConnection: appConnectionId,
      ...(appScope && { appScope }),
    })
    return { apiKey, id: created._id as Types.ObjectId }
  }

  // Live keys made before the kept one; two keys made in the same
  // millisecond are ordered by id. A newer key belongs to a later connect,
  // which does its own cleanup, so it is never revoked here.
  private async liveOlderThan(keepId: Types.ObjectId) {
    const kept = await this.apiKeyModel.findById(keepId, 'createdAt').lean()
    if (!kept?.createdAt) return null
    return {
      _id: { $ne: keepId },
      $and: [
        { $or: [{ revokedAt: { $exists: false } }, { revokedAt: null }] },
        {
          $or: [
            { createdAt: { $lt: kept.createdAt } },
            { createdAt: kept.createdAt, _id: { $lt: keepId } },
          ],
        },
      ],
    }
  }

  /**
   * Revokes the device's sign-in keys made before keepId, all with the same
   * revokedAt, so a takeover can find the keys this call revoked.
   */
  async revokeOtherSignInKeys(
    deviceId: Types.ObjectId,
    keepId: Types.ObjectId,
    revokedAt = new Date(),
  ): Promise<void> {
    const older = await this.liveOlderThan(keepId)
    if (!older) return
    await this.apiKeyModel.updateMany(
      { source: DEVICE_LINK_KEY_SOURCE, linkedDevice: deviceId, ...older },
      { $set: { revokedAt } },
    )
  }

  /** The device's sign-in keys revoked at exactly that time, with their sign-in requests. */
  async signInKeysRevokedAt(
    deviceId: Types.ObjectId,
    revokedAt: Date,
  ): Promise<{ _id: Types.ObjectId; deviceLink?: Types.ObjectId }[]> {
    return this.apiKeyModel
      .find({ source: DEVICE_LINK_KEY_SOURCE, linkedDevice: deviceId, revokedAt }, '_id deviceLink')
      .lean()
  }

  /** Marks keys revoked at revokedAt as revoked by a takeover: they serve as a replaced install. */
  async markReplacedSignInKeys(keyIds: Types.ObjectId[], revokedAt: Date): Promise<void> {
    if (keyIds.length === 0) return
    await this.apiKeyModel.updateMany(
      { _id: { $in: keyIds }, source: DEVICE_LINK_KEY_SOURCE, revokedAt },
      { $set: { revokedFor: REPLACED_INSTALL_REVOKE } },
    )
  }

  /** Ends the replaced-install serving of one key; it then gets 401 like any revoked key. */
  async clearReplacedMark(apiKeyId: Types.ObjectId): Promise<void> {
    await this.apiKeyModel.updateOne(
      { _id: apiKeyId, revokedFor: REPLACED_INSTALL_REVOKE },
      { $unset: { revokedFor: 1 } },
    )
  }

  /**
   * True while a key revoked by a takeover still serves: its device is on
   * the key's user and the serving time since the takeover is not over.
   */
  async replacedKeyServes(apiKey: {
    user?: unknown
    linkedDevice?: unknown
    revokedAt?: Date | null
  }): Promise<boolean> {
    if (!apiKey?.user || !apiKey.revokedAt) return false
    if (!Types.ObjectId.isValid(String(apiKey.linkedDevice))) return false
    const device = await this.deviceModel
      .findOne(
        { _id: new Types.ObjectId(String(apiKey.linkedDevice)), user: apiKey.user },
        'configOverrides',
      )
      .lean()
    if (!device) return false
    const days = resolveSetting('replacedKeyServeDays', device.configOverrides) as number
    return Date.now() - new Date(apiKey.revokedAt).getTime() < days * DAY_MS
  }

  /** Revokes every sign-in key of the device. */
  async revokeSignInKeysOfDevice(deviceId: Types.ObjectId): Promise<void> {
    await this.apiKeyModel.updateMany(
      {
        source: DEVICE_LINK_KEY_SOURCE,
        linkedDevice: deviceId,
        $or: [{ revokedAt: { $exists: false } }, { revokedAt: null }],
      },
      { $set: { revokedAt: new Date() } },
    )
  }

  /** Revokes the live keys that these app connections made before keepId. Returns how many. */
  async revokeOlderAppConnectionKeys(
    userId: Types.ObjectId,
    appConnectionIds: Types.ObjectId[],
    keepId: Types.ObjectId,
  ): Promise<number> {
    const older = await this.liveOlderThan(keepId)
    if (!older || appConnectionIds.length === 0) return 0
    const result = await this.apiKeyModel.updateMany(
      {
        user: userId,
        source: APP_CONNECTION_KEY_SOURCE,
        appConnection: { $in: appConnectionIds },
        ...older,
      },
      { $set: { revokedAt: new Date() } },
    )
    return result.modifiedCount ?? 0
  }

  /** Revokes the live keys of a sign-in request made before keepId. */
  async revokeOtherLinkKeys(
    deviceLinkId: Types.ObjectId,
    keepId: Types.ObjectId,
  ): Promise<void> {
    const older = await this.liveOlderThan(keepId)
    if (!older) return
    await this.apiKeyModel.updateMany(
      { deviceLink: deviceLinkId, ...older },
      { $set: { revokedAt: new Date() } },
    )
  }

  /** Revokes every live key of a sign-in request except keepId, whatever its age. */
  async revokeAllOtherLinkKeys(
    deviceLinkId: Types.ObjectId,
    keepId: Types.ObjectId,
  ): Promise<void> {
    await this.apiKeyModel.updateMany(
      {
        deviceLink: deviceLinkId,
        _id: { $ne: keepId },
        $or: [{ revokedAt: { $exists: false } }, { revokedAt: null }],
      },
      { $set: { revokedAt: new Date() } },
    )
  }

  /**
   * After the account revoked a device's sign-in key, the phone id on the
   * device no longer proves the phone: the next sign-in shows the device
   * with a warning.
   */
  // onlyWithKey: lower it only while the device still names this key
  async lowerPhoneIdSource(deviceId: unknown, onlyWithKey?: Types.ObjectId): Promise<void> {
    if (!deviceId || !Types.ObjectId.isValid(String(deviceId))) return
    await this.deviceModel.updateOne(
      {
        _id: new Types.ObjectId(String(deviceId)),
        phoneIdSource: 'sign-in',
        ...(onlyWithKey && { apiKey: onlyWithKey }),
      },
      { $set: { phoneIdSource: 'heartbeat' } },
      { timestamps: false },
    )
  }

  async isKeyLive(apiKeyId: Types.ObjectId): Promise<boolean> {
    const live = await this.apiKeyModel.exists({
      _id: apiKeyId,
      $or: [{ revokedAt: { $exists: false } }, { revokedAt: null }],
    })
    return !!live
  }

  /** True when a live sign-in key other than exceptId is tied to the device. */
  async hasOtherLiveSignInKey(deviceId: unknown, exceptId: Types.ObjectId): Promise<boolean> {
    const other = await this.apiKeyModel.exists({
      source: DEVICE_LINK_KEY_SOURCE,
      linkedDevice: deviceId,
      _id: { $ne: exceptId },
      $or: [{ revokedAt: { $exists: false } }, { revokedAt: null }],
    })
    return !!other
  }

  async revokeApiKeyIfLive(apiKeyId: Types.ObjectId): Promise<void> {
    await this.apiKeyModel.updateOne(
      { _id: apiKeyId, $or: [{ revokedAt: { $exists: false } }, { revokedAt: null }] },
      { $set: { revokedAt: new Date() } },
    )
  }

  /**
   * Resolves a presented key to its active ApiKey document, or null.
   * Fast path is a single indexed sha256 lookup. Keys issued before the
   * migration fall back to bcrypt once, then backfill themselves. The
   * fallback runs only for a key that starts like a stored legacy key.
   */
  // allowReplaced: also return a sign-in key revoked by a takeover; it keeps revokedAt
  async verifyApiKey(
    apiKeyString: string,
    { allowReplaced = false }: { allowReplaced?: boolean } = {},
  ): Promise<ApiKeyDocument | null> {
    if (!apiKeyString || typeof apiKeyString !== 'string') {
      return null
    }

    const hashedApiKeySha256 = this.sha256(apiKeyString)
    const byHash = await this.apiKeyModel.findOne({ hashedApiKeySha256 })
    if (byHash) {
      // A hash match identifies the key outright, so a revoked hit is final.
      if (byHash.revokedAt) {
        const replaced =
          allowReplaced &&
          byHash.revokedFor === REPLACED_INSTALL_REVOKE &&
          byHash.source === DEVICE_LINK_KEY_SOURCE &&
          !!byHash.linkedDevice
        return replaced ? byHash : null
      }
      this.backfillKeyTail(byHash, apiKeyString)
      return byHash
    }

    // Keys stored before the sha256 hash all start with one of these formats
    if (!canUseLegacyKeyLookup(apiKeyString)) {
      return null
    }

    const legacyApiKey = await this.findActiveApiKeyByClientKey(apiKeyString)
    if (
      !legacyApiKey?.hashedApiKey ||
      legacyApiKey.revokedAt ||
      !(await bcrypt.compare(apiKeyString, legacyApiKey.hashedApiKey))
    ) {
      return null
    }

    this.apiKeyModel
      .updateOne({ _id: legacyApiKey._id }, { $set: { hashedApiKeySha256 } })
      .exec()
      .catch((e) => {
        console.log('Failed to backfill api key sha256 hash')
        console.log(e)
      })
    this.backfillKeyTail(legacyApiKey, apiKeyString)

    return legacyApiKey
  }

  // A current-format key made before keyTail existed saves it on its first use.
  // Fire and forget: it never delays or fails the request.
  private backfillKeyTail(apiKey: ApiKeyDocument, apiKeyString: string): void {
    const keyTail = keyTailOf(apiKeyString)
    if (!keyTail || (typeof apiKey.keyTail === 'string' && apiKey.keyTail.length === 4)) return
    try {
      this.apiKeyModel
        .updateOne(
          // null also matches a missing field
          { _id: apiKey._id, keyTail: { $in: [null, ''] } },
          { $set: { keyTail } },
        )
        .exec()
        .catch((e) => {
          console.log('Failed to backfill api key tail')
          console.log(e)
        })
    } catch (e) {
      console.log('Failed to backfill api key tail')
      console.log(e)
    }
  }

  async getUserApiKeys(currentUser: User, statusParam?: string) {
    const normalized =
      statusParam === undefined || statusParam === '' ? 'active' : statusParam
    if (!['active', 'revoked', 'all'].includes(normalized)) {
      throw new HttpException(
        { error: 'Invalid status. Use active, revoked, or all.' },
        HttpStatus.BAD_REQUEST,
      )
    }
    const status = normalized as 'active' | 'revoked' | 'all'

    const base = { user: currentUser._id }
    let filter: Record<string, unknown> = { ...base }

    if (status === 'active') {
      filter = {
        ...base,
        $or: [{ revokedAt: { $exists: false } }, { revokedAt: null }],
      }
    } else if (status === 'revoked') {
      filter = {
        ...base,
        revokedAt: { $exists: true, $ne: null },
      }
    }

    // Never ship credential digests, or the request a key came from, to the client.
    return this.apiKeyModel.find(filter, '-hashedApiKey -hashedApiKeySha256 -deviceLink -appConnection -revokedFor', {
      sort: { createdAt: -1 },
    })
  }

  // Each active key also lists the devices that use it and reported in the
  // last 7 days. A phone sign-in key also names its own device, and an app
  // connection key names its app.
  async getUserApiKeysWithDevices(currentUser: User, statusParam?: string) {
    const apiKeys = await this.getUserApiKeys(currentUser, statusParam)
    const linked = await this.signInKeyDevices(currentUser, apiKeys)
    const apps = await this.connectionKeyApps(currentUser, apiKeys)
    const withLinked = (apiKey: ApiKeyDocument, json?: Record<string, unknown>) => {
      if (apiKey.source === APP_CONNECTION_KEY_SOURCE) {
        return { ...(json ?? apiKey.toJSON()), app: apps.get(String(apiKey._id)) ?? null }
      }
      if (apiKey.source !== DEVICE_LINK_KEY_SOURCE) return json ?? apiKey
      const device = linked.get(String(apiKey.linkedDevice))
      return {
        ...(json ?? apiKey.toJSON()),
        linkedDevice: device
          ? {
              _id: device._id,
              name: device.name,
              brand: device.brand,
              model: device.model,
              lastHeartbeat: device.lastHeartbeat,
              enabled: device.enabled,
            }
          : null,
      }
    }
    const activeKeyIds = apiKeys
      .filter((apiKey) => !apiKey.revokedAt)
      .map((apiKey) => apiKey._id)
    if (activeKeyIds.length === 0) return apiKeys.map((apiKey) => withLinked(apiKey))

    const devices = await this.deviceModel
      .find(
        {
          user: currentUser._id,
          apiKey: { $in: activeKeyIds },
          lastHeartbeat: {
            $gte: new Date(Date.now() - API_KEY_DEVICE_WINDOW_MS),
          },
        },
        '_id name brand model lastHeartbeat apiKey',
        { sort: { lastHeartbeat: -1 } },
      )
      .lean()

    return apiKeys.map((apiKey) =>
      apiKey.revokedAt
        ? withLinked(apiKey)
        : withLinked(apiKey, {
            ...apiKey.toJSON(),
            devices: devices
              .filter((device) => String(device.apiKey) === String(apiKey._id))
              .map((device) => ({
                _id: device._id,
                name: device.name,
                brand: device.brand,
                model: device.model,
                lastHeartbeat: device.lastHeartbeat,
              })),
          }),
    )
  }

  // The devices of the account's sign-in keys, by id
  private async signInKeyDevices(currentUser: User, apiKeys: ApiKeyDocument[]) {
    const ids = apiKeys
      .filter((apiKey) => apiKey.source === DEVICE_LINK_KEY_SOURCE && apiKey.linkedDevice)
      .map((apiKey) => apiKey.linkedDevice)
    if (ids.length === 0) return new Map<string, any>()
    const devices = await this.deviceModel
      .find(
        { _id: { $in: ids }, user: currentUser._id },
        '_id name brand model lastHeartbeat enabled',
      )
      .lean()
    return new Map(devices.map((device) => [String(device._id), device]))
  }

  // The app of each of the account's app connection keys, by key id
  private async connectionKeyApps(currentUser: User, apiKeys: ApiKeyDocument[]) {
    const ids = apiKeys
      .filter((apiKey) => apiKey.source === APP_CONNECTION_KEY_SOURCE)
      .map((apiKey) => apiKey._id)
    if (ids.length === 0) return new Map<string, ConnectionKeyApp>()
    const connections = await this.appConnectionModel
      .find(
        { user: currentUser._id, apiKey: { $in: ids } },
        'apiKey appName nameConfirmed kind returnHost clientKey',
      )
      .lean()
    return new Map<string, ConnectionKeyApp>(
      connections.map((connection) => [
        String(connection.apiKey),
        {
          name: connection.appName,
          confirmed: connection.nameConfirmed === true,
          kind: connection.kind,
          returnHost: connection.returnHost,
          isZapier: connection.clientKey === ZAPIER_CLIENT_KEY,
        },
      ]),
    )
  }

  /** The ids among apiKeyIds that are keys of this user and not revoked. */
  async findActiveApiKeyIds(
    userId: Types.ObjectId | string,
    apiKeyIds: Array<Types.ObjectId | string>,
  ): Promise<Set<string>> {
    const active = await this.apiKeyModel
      .find(
        {
          _id: { $in: apiKeyIds },
          user: userId,
          $or: [{ revokedAt: { $exists: false } }, { revokedAt: null }],
        },
        '_id',
      )
      .lean()
    return new Set(active.map((apiKey) => String(apiKey._id)))
  }

  /** The ids among apiKeyIds that are phone sign-in keys of this user, revoked or not. */
  async findSignInKeyIds(
    userId: Types.ObjectId | string,
    apiKeyIds: Array<Types.ObjectId | string>,
  ): Promise<Set<string>> {
    const keys = await this.apiKeyModel
      .find({ _id: { $in: apiKeyIds }, user: userId, source: DEVICE_LINK_KEY_SOURCE }, '_id')
      .lean()
    return new Set(keys.map((apiKey) => String(apiKey._id)))
  }

  async findApiKey(params) {
    return this.apiKeyModel.findOne(params)
  }

  /** Prefer exact masked match (see generateApiKey); fall back to legacy prefix regex. */
  async findActiveApiKeyByClientKey(apiKeyString: string) {
    const revokedClause = {
      $or: [{ revokedAt: null }, { revokedAt: { $exists: false } }],
    }
    const prefix = apiKeyString.substring(0, 17)
    const masked = `${prefix}${'*'.repeat(18)}`
    const byMasked = await this.apiKeyModel.findOne({
      apiKey: masked,
      ...revokedClause,
    })
    if (byMasked) {
      return byMasked
    }
    const regex = new RegExp(`^${escapeRegExp(prefix)}`, 'g')
    return this.apiKeyModel.findOne({
      apiKey: { $regex: regex },
      ...revokedClause,
    })
  }

  async findApiKeyById(apiKeyId: string) {
    return this.apiKeyModel.findById(apiKeyId)
  }

  async deleteApiKey(apiKeyId: string) {
    // Cast first: the id comes from the route, so it reaches the query as an
    // ObjectId or not at all.
    const id = Types.ObjectId.isValid(apiKeyId)
      ? new Types.ObjectId(apiKeyId)
      : null
    const apiKey = id ? await this.apiKeyModel.findOne({ _id: id }).lean() : null
    if (!apiKey) {
      throw new HttpException(
        {
          error: 'Api key not found',
        },
        HttpStatus.NOT_FOUND,
      )
    }
    if (!apiKey.revokedAt) {
      throw new HttpException(
        { error: 'Revoke this API key before you can delete it' },
        HttpStatus.BAD_REQUEST,
      )
    }

    const written = await this.apiKeyTombstoneModel.updateOne(
      { apiKeyId: id },
      {
        $setOnInsert: {
          apiKeyId: id,
          userId: apiKey.user,
          deletedAt: new Date(),
          apiKey,
        },
      },
      { upsert: true },
    )

    try {
      await this.apiKeyModel.deleteOne({ _id: id })
    } catch (error) {
      // The record must not outlive a delete that did not happen, or the key
      // reads as gone while it still exists. Only a record this call created
      // is taken back, and only while the key is still there: an error raised
      // after the delete landed leaves the record alone, since that is the
      // only copy of the key left.
      if (written.upsertedCount && (await this.apiKeyModel.exists({ _id: id }))) {
        await this.apiKeyTombstoneModel.deleteOne({ apiKeyId: id })
      }
      throw error
    }
  }

  async revokeApiKey(apiKeyId: string) {
    const apiKey = await this.apiKeyModel.findById(apiKeyId)
    if (!apiKey) {
      throw new HttpException(
        { error: 'Api key not found' },
        HttpStatus.NOT_FOUND,
      )
    }
    apiKey.revokedAt = new Date()
    // The account's own revoke ends a key revoked by a takeover too
    apiKey.revokedFor = undefined
    await apiKey.save()
    if (apiKey.source === DEVICE_LINK_KEY_SOURCE) {
      // Only while the device still names this key: a takeover moved it to another key
      await this.lowerPhoneIdSource(apiKey.linkedDevice, apiKey._id)
    }

    // Only revoking changes the live key count. Deleting one requires it to be
    // revoked already, so that path cannot move the number.
    this.userRollup.refreshQuietly(apiKey.user as any)
    return apiKey
  }

  async renameApiKey(apiKeyId: string, name: string) {
    const apiKey = await this.apiKeyModel.findById(apiKeyId)
    if (!apiKey) {
      throw new HttpException(
        { error: 'Api key not found' },
        HttpStatus.NOT_FOUND,
      )
    }
    apiKey.name = name
    await apiKey.save()
  }

  /**
   * Runs on every authenticated request from the guards, never awaited.
   *
   * Two things are recorded: how much a key is used, and the distinct origins
   * the account is reached from. Neither may fail a request.
   */
  async trackAccessLog({ request }) {
    const { apiKey } = request

    if (apiKey) {
      this.apiKeyModel
        .findByIdAndUpdate(
          apiKey._id,
          { $inc: { usageCount: 1 }, lastUsedAt: new Date() },
          { returnDocument: 'after' },
        )
        .exec()
        .catch((e) => {
          console.log('Failed to update api key usage count')
          console.log(e)
        })
    }

    this.accessFootprintService.record({ request })
  }

  async validateEmail(email: string) {
    // Anchored, with character classes that cannot overlap, and bounded by the
    // RFC length limit. The previous pattern was unanchored \S+@\S+\.\S+,
    // whose repeated \S+ groups backtrack polynomially on a long run of
    // non-space characters. Registration is unauthenticated and accepts a large
    // body, so that was reachable by anyone.
    const re = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
    const candidate = typeof email === 'string' ? email.trim() : ''

    if (candidate.length > 254 || !re.test(candidate)) {
      throw new HttpException(
        { error: 'Invalid email' },
        HttpStatus.BAD_REQUEST,
      )
    }
  }
  async validatePassword(password: string) {
    if (password.length < 6 || password.length > 128) {
      throw new HttpException(
        { error: 'Password must be between 6 and 128 characters' },
        HttpStatus.BAD_REQUEST,
      )
    }
  }
}
