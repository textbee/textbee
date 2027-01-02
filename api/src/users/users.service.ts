import { HttpException, HttpStatus, Injectable } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { User, UserDocument } from './schemas/user.schema'
import { Model, Types } from 'mongoose'
import { UpdateOnboardingDTO } from '../auth/auth.dto'
import {
  ONBOARDING_OPTIONAL_STEP_IDS,
  ONBOARDING_STEP_ORDER,
} from './onboarding.constants'
import { AttributionInput, normalizeSignupSource } from './attribution'
import { classifyDevice, describeClient } from '../common/user-agent'
import { ClientLocation } from '../common/client-address'

export const USER_EMAIL_EXISTS_ERROR = 'user exists with the same email'

export type UserMilestoneField =
  | 'firstDeviceAt'
  | 'firstApiKeyAt'
  | 'firstSmsAt'
  | 'firstPaidAt'

@Injectable()
export class UsersService {
  constructor(
    @InjectModel(User.name) private userModel: Model<UserDocument>,
  ) {}

  async findOne(params) {
    return await this.userModel.findOne(params)
  }

  async find(
    params,
    options: { sort?: Record<string, 1 | -1>; limit?: number } = {},
  ) {
    return await this.userModel.find(params).setOptions(options)
  }

  // Only for flows that verify a password. Never return this to a client.
  async findOneWithPassword(params) {
    return await this.userModel.findOne(params).select('+password')
  }

  async isEmailVerificationWaived(userId: string | Types.ObjectId) {
    const waived = await this.userModel.exists({
      _id: userId,
      emailVerificationWaivedAt: { $ne: null },
    })
    return Boolean(waived)
  }

  async findAll() {
    return await this.userModel.find()
  }

  async create({
    name,
    email,
    password,
    phone,
    marketingOptIn,
    attribution,
    userAgent,
    country,
    location,
    googleId,
    emailVerifiedAt,
  }: {
    name: string
    email: string
    password?: string
    googleId?: string
    emailVerifiedAt?: Date
    phone?: string
    marketingOptIn?: boolean
    attribution?: AttributionInput
    userAgent?: string
    country?: string
    location?: ClientLocation
  }) {
    if (await this.findOne({ email })) {
      throw new HttpException(
        {
          error: USER_EMAIL_EXISTS_ERROR,
        },
        HttpStatus.BAD_REQUEST,
      )
    }

    const client = describeClient(userAgent)
    const newUser = new this.userModel({
      name,
      email,
      password,
      phone,
      marketingOptIn: marketingOptIn ?? false,
      attribution,
      signupSource: normalizeSignupSource(attribution),
      signupDevice: classifyDevice(userAgent),
      signupCountry: country,
      ...(location && {
        signupLocation: { ...(country && { country }), ...location },
      }),
      ...(client && { client: { signup: client, last: client } }),
      ...(googleId && { googleId }),
      ...(emailVerifiedAt && { emailVerifiedAt }),
    })
    return await newUser.save()
  }

  /**
   * Links a Google account only while the account still holds `email` and has
   * no link. With `verifiedAt` the account must also still be unverified.
   */
  async linkGoogleAccount(
    userId: string | Types.ObjectId,
    email: string,
    googleId: string,
    {
      verifiedAt,
      removePassword = false,
    }: { verifiedAt?: Date; removePassword?: boolean } = {},
  ): Promise<boolean> {
    const result = await this.userModel.updateOne(
      {
        _id: userId,
        email,
        googleId: null,
        ...(verifiedAt && { emailVerifiedAt: null }),
      },
      {
        $set: { googleId, ...(verifiedAt && { emailVerifiedAt: verifiedAt }) },
        ...(removePassword && { $unset: { password: 1 } }),
      },
    )
    return result.matchedCount === 1
  }

  /**
   * Stamps a milestone the first time it happens and never again. The
   * $exists filter does that in one write, so callers can fire a conversion
   * event on the returned true without reading the user first, and a repeated
   * call (every app launch re-registers a device) is a no-op.
   */
  async markMilestone(
    userId: string | Types.ObjectId,
    field: UserMilestoneField,
  ): Promise<boolean> {
    const path = `milestones.${field}`
    const result = await this.userModel.updateOne(
      { _id: userId, [path]: { $exists: false } },
      { $set: { [path]: new Date() } },
    )
    return result.modifiedCount === 1
  }

  /** Marks the account verified only while it still holds `email`. */
  async markEmailVerified(
    userId: string | Types.ObjectId,
    email: string,
  ): Promise<boolean> {
    const result = await this.userModel.updateOne(
      { _id: userId, email, emailVerifiedAt: null },
      { $set: { emailVerifiedAt: new Date() } },
    )
    return result.matchedCount === 1
  }

  touchClient(user: UserDocument, userAgent?: string): void {
    const client = describeClient(userAgent)
    if (client) user.set('client.last', client)
  }

  async updateProfile(
    input: { name: string; phone: string },
    user: UserDocument,
  ) {
    const userToUpdate = await this.findOne({ _id: user._id })
    if (!userToUpdate) {
      throw new HttpException({ error: 'User not found' }, HttpStatus.NOT_FOUND)
    }

    if (input.name) {
      userToUpdate.name = input.name
    }
    if (input.phone) {
      userToUpdate.phone = input.phone
    }

    return await userToUpdate.save()
  }

  /**
   * Stores the keys that are sent, each true or false. productEmails is the
   * same setting as the unsubscribe link in emails.
   */
  async updateNotificationPreferences(
    userId: Types.ObjectId | string,
    input: { deviceOfflineEmail?: unknown; productEmails?: unknown },
  ): Promise<{ deviceOfflineEmail: boolean; productEmails: boolean }> {
    const { deviceOfflineEmail, productEmails } = input ?? {}
    const valid = (value: unknown) =>
      value === undefined || typeof value === 'boolean'
    if (
      !valid(deviceOfflineEmail) ||
      !valid(productEmails) ||
      (deviceOfflineEmail === undefined && productEmails === undefined)
    ) {
      throw new HttpException(
        { error: 'Send deviceOfflineEmail or productEmails, as true or false' },
        HttpStatus.BAD_REQUEST,
      )
    }
    const set: Record<string, unknown> = {}
    if (typeof deviceOfflineEmail === 'boolean') {
      set['notificationPreferences.deviceOfflineEmail'] = deviceOfflineEmail
    }
    if (typeof productEmails === 'boolean') {
      set.emailPreferences = { productEmails, changedAt: new Date() }
    }
    const user = await this.userModel
      .findOneAndUpdate({ _id: userId }, { $set: set }, { new: true })
      .select('notificationPreferences emailPreferences')
      .lean()
    return {
      deviceOfflineEmail:
        user?.notificationPreferences?.deviceOfflineEmail !== false,
      productEmails: user?.emailPreferences?.productEmails !== false,
    }
  }

  async updateOnboarding(input: UpdateOnboardingDTO, user: UserDocument) {
    const u = await this.findOne({ _id: user._id })
    if (!u) {
      throw new HttpException({ error: 'User not found' }, HttpStatus.NOT_FOUND)
    }

    if (!u.onboarding) {
      u.onboarding = {
        currentStepId: 'verify_email',
        skippedStepIds: [],
      }
    }
    if (!u.onboarding.skippedStepIds) {
      u.onboarding.skippedStepIds = []
    }

    if (input.skipStepId) {
      if (
        !ONBOARDING_OPTIONAL_STEP_IDS.includes(
          input.skipStepId as (typeof ONBOARDING_OPTIONAL_STEP_IDS)[number],
        )
      ) {
        throw new HttpException(
          { error: 'Step is not optional' },
          HttpStatus.BAD_REQUEST,
        )
      }
      if (!u.onboarding.skippedStepIds.includes(input.skipStepId)) {
        u.onboarding.skippedStepIds.push(input.skipStepId)
      }
      const idx = ONBOARDING_STEP_ORDER.indexOf(
        input.skipStepId as (typeof ONBOARDING_STEP_ORDER)[number],
      )
      if (idx >= 0 && idx < ONBOARDING_STEP_ORDER.length - 1) {
        u.onboarding.currentStepId = ONBOARDING_STEP_ORDER[idx + 1]
      }
    }

    if (input.currentStepId) {
      // No global ValidationPipe, so the service checks the id
      if (
        !ONBOARDING_STEP_ORDER.includes(
          input.currentStepId as (typeof ONBOARDING_STEP_ORDER)[number],
        )
      ) {
        throw new HttpException(
          { error: 'Unknown step' },
          HttpStatus.BAD_REQUEST,
        )
      }
      u.onboarding.currentStepId = input.currentStepId
    }

    if (input.complete === true && !u.onboarding.completedAt) {
      u.onboarding.completedAt = new Date()
    }

    u.markModified('onboarding')
    return await u.save()
  }

}
