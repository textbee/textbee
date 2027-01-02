import { Injectable, Logger } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { Model, Types } from 'mongoose'
import { User, UserDocument } from '../users/schemas/user.schema'
import { LinkHeaders } from '../device-links/device-link-input'
import { resolveSetting } from './app-settings'
import { InstallSource } from './install-source'
import {
  ReplacedInstallDevice,
  callerInstallId,
  fromReplacedInstall,
} from './replaced-install'
import { Device, DeviceDocument } from './schemas/device.schema'
import { SMS } from './schemas/sms.schema'

// Decides when the app may open the Google Play rating card. The app asks when
// it is opened; Google Play does not say if the card was shown or used, so the
// server only records when the app was told to ask.

// The only app on Google Play that this may ask about. Another build of this
// code runs under its own package and never gets a yes.
export const RATED_APP_PACKAGE = 'app.textbee'

const DAY_MS = 86_400_000
// A message can wait before it is sent, so a failure today can belong to an
// older request. The bound keeps the read on the index.
const FAILED_REQUEST_DAYS = 30

export type RatingDevice = ReplacedInstallDevice & {
  _id: Types.ObjectId
  user: Types.ObjectId
  enabled?: boolean
  createdAt?: Date
  appPackage?: string | null
  installSource?: InstallSource | null
  appVersionHistory?: { appPackage?: string | null; firstSeenAt?: Date | null }[] | null
  configOverrides?: Record<string, unknown>
}

// What the device alone decides, before any message is counted
export function deviceMayAsk(device: RatingDevice, now: Date): boolean {
  const overrides = device.configOverrides
  if (resolveSetting('ratingRequestEnabled', overrides) !== true) return false
  if (!device.enabled || !device.createdAt) return false
  if (device.appPackage !== RATED_APP_PACKAGE) return false
  if (device.installSource !== 'play_store') return false
  const days = resolveSetting('ratingMinConnectedDays', overrides) as number
  // A move to this app or to a new install keeps the device, so the days start again there
  const firstSeen = device.appVersionHistory?.find(
    (entry) => entry.appPackage === RATED_APP_PACKAGE,
  )?.firstSeenAt
  const since = Math.max(
    device.createdAt.getTime(),
    device.replacedInstallAt?.getTime() ?? 0,
    firstSeen?.getTime() ?? 0,
  )
  return now.getTime() - since >= days * DAY_MS
}

@Injectable()
export class RatingRequestService {
  private readonly logger = new Logger(RatingRequestService.name)

  constructor(
    @InjectModel(Device.name) private readonly deviceModel: Model<DeviceDocument>,
    @InjectModel(SMS.name) private readonly smsModel: Model<SMS>,
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
  ) {}

  /** True at most once per repeat time and user. A yes is recorded before it is sent. */
  async mayAsk(
    deviceId: string,
    phone: LinkHeaders = {},
    signIn = false,
    now: Date = new Date(),
  ): Promise<boolean> {
    const device = (await this.deviceModel
      .findById(deviceId, {
        user: 1,
        enabled: 1,
        createdAt: 1,
        configOverrides: 1,
        appPackage: 1,
        installSource: 1,
        'appVersionHistory.appPackage': 1,
        'appVersionHistory.firstSeenAt': 1,
        replacedInstallAt: 1,
        replacingInstallId: 1,
      })
      .lean()) as RatingDevice | null
    if (!device || !deviceMayAsk(device, now)) return false
    if (fromReplacedInstall(device, callerInstallId(phone), signIn)) return false

    const overrides = device.configOverrides
    const minimum = resolveSetting('ratingMinDelivered', overrides) as number
    const repeatDays = resolveSetting('ratingRepeatDays', overrides) as number
    // Null also matches an account that was never asked
    const notAskedLately = {
      _id: device.user,
      $or: [
        { ratingAskedAt: null },
        { ratingAskedAt: { $lte: new Date(now.getTime() - repeatDays * DAY_MS) } },
      ],
    }
    if (!(await this.userModel.exists(notAskedLately))) return false

    const dayAgo = new Date(now.getTime() - DAY_MS)
    const failed = await this.smsModel.exists({
      device: device._id,
      status: 'failed',
      requestedAt: { $gte: new Date(now.getTime() - FAILED_REQUEST_DAYS * DAY_MS) },
      $or: [{ failedAt: { $gte: dayAgo } }, { requestedAt: { $gte: dayAgo } }],
    })
    if (failed) return false
    if (minimum > 0) {
      const delivered = await this.smsModel.countDocuments(
        { device: device._id, status: 'delivered' },
        { limit: minimum },
      )
      if (delivered < minimum) return false
    }

    // One write decides, so two phones of one user cannot both get a yes
    const claimed = await this.userModel.updateOne(notAskedLately, {
      $set: { ratingAskedAt: now },
    })
    if (claimed.modifiedCount !== 1) return false
    await this.deviceModel
      .updateOne({ _id: device._id }, { $set: { ratingAskedAt: now } })
      .catch((e) => this.logger.error(`Could not record the rating request of device ${deviceId}`, e))
    return true
  }
}
