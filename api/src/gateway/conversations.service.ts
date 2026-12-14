import {
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common'
import { InjectQueue } from '@nestjs/bull'
import { Queue } from 'bull'
import { InjectModel } from '@nestjs/mongoose'
import { Model, Types } from 'mongoose'
import { User } from '../users/schemas/user.schema'
import {
  CONVERSATION_LIST_SORT,
  conversationListFilter,
  ParsedConversationQuery,
  UNREAD_COUNT_CAP,
} from './conversation-list'
import {
  conversationChanges,
  ConversationMessage,
  conversationUpsert,
  markReadUpdate,
} from './conversation-summary'
import { ConversationListResponseDTO } from './conversations.dto'
import { encodeCursor } from './cursor'
import {
  Conversation,
  ConversationDocument,
} from './schemas/conversation.schema'
import {
  ConversationRepair,
  ConversationRepairDocument,
} from './schemas/conversation-repair.schema'
import { Device, DeviceDocument } from './schemas/device.schema'
import { SMS } from './schemas/sms.schema'
import { SMSType } from './sms-type.enum'

// Bounds each list or count query, so one large account cannot hold a
// connection for long
export const CONVERSATIONS_MAX_TIME_MS = 5_000

// The queue of device repairs; each job is one batch of rows
export const CONVERSATION_REPAIR_QUEUE = 'conversation-repair'
export const REMOVE_DEVICE_JOB = 'remove-device'
export const REPAIR_BATCH = 200
// Stored repairs checked per run of the repair task
const RESUME_BATCH = 100
// A background job may read longer than a request
const REPAIR_MAX_TIME_MS = 30_000

export type DeviceRepairJob = {
  userId: string
  deviceId: string
  step: number
  // Rows a delete already skipped once
  kept?: string[]
}

type RepairRow = {
  _id: Types.ObjectId
  contactNumber: string
  lastMessageId?: Types.ObjectId
  lastDeviceId?: Types.ObjectId
  lastReceivedAt?: Date
  unread?: boolean
  deviceIds?: Types.ObjectId[]
}

type NewestLive = {
  messageId: Types.ObjectId
  createdAt: Date
  type: string
  device: Types.ObjectId
  receivedAt?: Date | null
}

type ConversationRow = {
  _id: Types.ObjectId
  contactNumber: string
  lastMessageId: Types.ObjectId
  lastMessageAt: Date
  lastDirection: 'sent' | 'received'
  lastDeviceId: Types.ObjectId
  unread?: boolean
}

@Injectable()
export class ConversationsService {
  private readonly logger = new Logger(ConversationsService.name)

  constructor(
    @InjectModel(SMS.name) private smsModel: Model<SMS>,
    @InjectModel(Device.name) private deviceModel: Model<DeviceDocument>,
    @InjectModel(Conversation.name)
    private conversationModel: Model<ConversationDocument>,
    @Optional()
    @InjectModel(ConversationRepair.name)
    private readonly repairModel?: Model<ConversationRepairDocument>,
    @Optional()
    @InjectQueue(CONVERSATION_REPAIR_QUEUE)
    private readonly repairQueue?: Queue<DeviceRepairJob>,
  ) {}

  /**
   * Updates the conversation of each contact in these stored messages. Call
   * it after every SMS insert (sends, bulk sends, received messages, queued
   * bulk jobs). It never throws: a failed write is logged and the message
   * path goes on. Callers on a hot path need not await it.
   */
  async recordMessages(messages: ConversationMessage[]): Promise<void> {
    try {
      const changes = conversationChanges(messages)
      if (changes.length === 0) return
      // Native driver: Mongoose would reject the update pipelines
      await this.conversationModel.collection.bulkWrite(
        changes.map((change) => conversationUpsert(change)) as any,
        { ordered: false },
      )
    } catch (error) {
      this.logger.error(
        `failed to record ${messages?.length ?? 0} messages in conversations`,
        error instanceof Error ? error.stack : String(error),
      )
    }
  }

  async list(
    user: User,
    query: ParsedConversationQuery,
  ): Promise<ConversationListResponseDTO> {
    const userId = user._id as Types.ObjectId
    const deviceIds = await this.liveDeviceIds(userId, query.deviceIds)
    if (deviceIds.length === 0) {
      return { data: [], nextCursor: null, hasMore: false }
    }

    const rows = await this.bounded(() =>
      this.conversationModel
        .find(
          conversationListFilter({
            userId,
            deviceIds,
            search: query.search,
            cursor: query.cursor,
          }),
          'contactNumber lastMessageId lastMessageAt lastDirection lastDeviceId unread',
          { sort: CONVERSATION_LIST_SORT, limit: query.limit + 1 },
        )
        .maxTimeMS(CONVERSATIONS_MAX_TIME_MS)
        .lean<ConversationRow[]>()
        .exec(),
    )
    const hasMore = rows.length > query.limit
    const page = hasMore ? rows.slice(0, query.limit) : rows

    // Text and status of each newest message, in one query by _id
    const messages = page.length
      ? await this.smsModel
          .find(
            { _id: { $in: page.map((row) => row.lastMessageId) } },
            'message status',
          )
          .lean<
            Array<{ _id: Types.ObjectId; message?: string; status?: string }>
          >()
      : []
    const byId = new Map(messages.map((m) => [String(m._id), m]))

    const last = page[page.length - 1]
    return {
      data: page.map((row) => {
        const message = byId.get(String(row.lastMessageId))
        return {
          contact: row.contactNumber,
          lastMessage: {
            id: String(row.lastMessageId),
            message: message?.message,
            direction: row.lastDirection,
            status:
              message?.status ??
              (row.lastDirection === 'received' ? 'received' : 'pending'),
            createdAt: new Date(row.lastMessageAt).toISOString(),
            deviceId: String(row.lastDeviceId),
          },
          unread: Boolean(row.unread),
        }
      }),
      nextCursor:
        hasMore && last
          ? encodeCursor(new Date(last.lastMessageAt), last._id)
          : null,
      hasMore,
    }
  }

  async unreadCount(user: User): Promise<{ data: { count: number } }> {
    const userId = user._id as Types.ObjectId
    const deviceIds = await this.liveDeviceIds(userId)
    if (deviceIds.length === 0) return { data: { count: 0 } }

    const count = await this.bounded(() =>
      this.conversationModel
        .countDocuments(
          { user: userId, unread: true, deviceIds: { $in: deviceIds } },
          { limit: UNREAD_COUNT_CAP, maxTimeMS: CONVERSATIONS_MAX_TIME_MS },
        )
        .exec(),
    )
    return { data: { count } }
  }

  /**
   * Records a read up to readAt (default now). lastReadAt never moves back.
   * The row stays unread when a message came in after the read time.
   * No upsert: a contact without a conversation row has nothing unread.
   */
  async markRead(
    user: User,
    contactNumber: string,
    readAt: Date = new Date(),
  ): Promise<void> {
    // Native driver: Mongoose would reject the update pipeline
    await this.conversationModel.collection.updateOne(
      { user: user._id as Types.ObjectId, contactNumber },
      markReadUpdate(readAt),
    )
  }

  /**
   * Takes a deleted device out of the account's conversations, in the
   * background. Call it after the device is deleted. It stores the repair,
   * then queues its first batch; ConversationRepairTask queues it again if
   * the queue lost it. A second call for the same device adds nothing. It
   * never throws.
   */
  async removeDevice(
    userId: Types.ObjectId,
    deviceId: Types.ObjectId,
  ): Promise<void> {
    try {
      await this.repairModel?.updateOne(
        { deviceId },
        { $setOnInsert: { user: userId, deviceId, step: 0 } },
        { upsert: true },
      )
    } catch (error) {
      this.logger.error(
        `failed to store the conversation repair of device ${deviceId}`,
        error instanceof Error ? error.stack : String(error),
      )
    }
    try {
      await this.enqueueDeviceRepair(
        { userId: String(userId), deviceId: String(deviceId) },
        0,
      )
    } catch (error) {
      this.logger.error(
        `failed to queue the conversation repair of device ${deviceId}; the repair task queues it again`,
        error instanceof Error ? error.stack : String(error),
      )
    }
  }

  /** Called by a finished batch: the next one is queued, or none is left. */
  async recordRepairStep(
    deviceId: Types.ObjectId,
    nextStep: number | null,
  ): Promise<void> {
    if (!this.repairModel) return
    if (nextStep === null) {
      await this.repairModel.deleteOne({ deviceId })
      return
    }
    // Moves forward only; also renews updatedAt, the progress mark
    await this.repairModel.updateOne(
      { deviceId, step: { $lt: nextStep } },
      { $set: { step: nextStep } },
    )
  }

  /**
   * Queues again the step of each repair with no progress since `before`:
   * a lost job is added again, a job that used up its attempts is retried,
   * and a job still in line is left alone. Returns how many it queued.
   */
  async resumeStalledRepairs(before: Date): Promise<number> {
    if (!this.repairModel || !this.repairQueue) return 0
    const stalled = await this.repairModel
      .find({ updatedAt: { $lt: before } }, 'user deviceId step', {
        limit: RESUME_BATCH,
      })
      .lean<
        Array<{ user: Types.ObjectId; deviceId: Types.ObjectId; step: number }>
      >()
      .exec()
    let resumed = 0
    for (const repair of stalled) {
      const job = {
        userId: String(repair.user),
        deviceId: String(repair.deviceId),
      }
      const step = repair.step ?? 0
      const queued = await this.repairQueue.getJob(`${job.deviceId}:${step}`)
      const state = queued ? await queued.getState() : 'missing'
      if (state === 'missing') {
        await this.enqueueDeviceRepair(job, step)
      } else if (state === 'failed') {
        await queued!.retry()
      } else if (state === 'completed') {
        // The step ran, but its progress mark was not stored
        await this.enqueueDeviceRepair(job, step + 1)
      } else {
        continue
      }
      resumed++
    }
    return resumed
  }

  async enqueueDeviceRepair(
    job: Omit<DeviceRepairJob, 'step'>,
    step: number,
  ): Promise<void> {
    if (!this.repairQueue) return
    // One job id per device and step: a repeat add of a step is ignored
    await this.repairQueue.add(
      REMOVE_DEVICE_JOB,
      { ...job, step },
      { jobId: `${job.deviceId}:${step}` },
    )
  }

  /**
   * One batch of a device repair. Each row that still lists the device:
   * - newest message from the device: moves to the newest message on a
   *   live device, or the row is deleted when there is none;
   * - unread: unread again only when a live device received a message after
   *   the last read, so a mark only the device made clears;
   * - then the device leaves deviceIds, so the next batch moves on.
   * A row whose delete is skipped keeps the device for one more try; a
   * second skip only takes the device out, so the repair always ends.
   * Safe to run again after a crash. `more` is true while rows are left.
   */
  async repairDeviceBatch(
    userId: Types.ObjectId,
    deviceId: Types.ObjectId,
    keptBefore: string[] = [],
  ): Promise<{ more: boolean; kept: string[] }> {
    const rows = await this.conversationModel
      .find(
        { user: userId, deviceIds: deviceId },
        'contactNumber lastMessageId lastDeviceId lastReceivedAt unread deviceIds',
        { limit: REPAIR_BATCH },
      )
      .maxTimeMS(REPAIR_MAX_TIME_MS)
      .lean<RepairRow[]>()
      .exec()
    if (rows.length === 0) return { more: false, kept: [] }

    const isLast = (row: RepairRow) =>
      Boolean(row.lastDeviceId && deviceId.equals(row.lastDeviceId))
    const needed = rows.filter((row) => isLast(row) || row.unread)
    const live = needed.length ? await this.liveDeviceIds(userId) : []
    // Newest live message and newest live received time per contact, in
    // one read over the { user, contactNumber, createdAt } index of sms
    const newest = new Map<string, NewestLive>()
    if (needed.length && live.length) {
      const groups = await this.smsModel
        .aggregate<NewestLive & { _id: string }>([
          {
            $match: {
              user: userId,
              contactNumber: { $in: needed.map((row) => row.contactNumber) },
              device: { $in: live },
            },
          },
          { $sort: { contactNumber: 1, createdAt: -1 } },
          {
            $group: {
              _id: '$contactNumber',
              messageId: { $first: '$_id' },
              createdAt: { $first: '$createdAt' },
              type: { $first: '$type' },
              device: { $first: '$device' },
              receivedAt: {
                $max: {
                  $cond: [
                    { $eq: ['$type', SMSType.RECEIVED] },
                    '$createdAt',
                    null,
                  ],
                },
              },
            },
          },
        ])
        .option({ maxTimeMS: REPAIR_MAX_TIME_MS, allowDiskUse: true })
      for (const group of groups) newest.set(group._id, group)
    }

    const liveSet = new Set(live.map(String))
    const ops: any[] = []
    // Rows a delete may have skipped keep the device, so a later batch
    // reads them again
    const keep = new Set<string>()
    const triedBefore = new Set(keptBefore)
    for (const row of needed) {
      const found = newest.get(row.contactNumber)
      if (isLast(row)) {
        // Applies only while no live write moved the row on
        const unchanged = {
          _id: row._id,
          lastMessageId: row.lastMessageId,
          lastDeviceId: deviceId,
        }
        const hadLive = (row.deviceIds ?? []).some((id) =>
          liveSet.has(String(id)),
        )
        if (!found && !hadLive && !triedBefore.has(String(row._id))) {
          // A late message from a live device joins deviceIds without
          // becoming the newest one; then the row stays
          ops.push({
            deleteOne: {
              filter: {
                ...unchanged,
                deviceIds: { $not: { $elemMatch: { $in: live } } },
              },
            },
          })
          keep.add(String(row._id))
          continue
        }
        // Without a live message here the row keeps its old preview
        if (found) {
          ops.push({
            updateOne: {
              filter: unchanged,
              update: {
                $set: {
                  lastMessageId: found.messageId,
                  lastMessageAt: found.createdAt,
                  lastDirection:
                    found.type === SMSType.RECEIVED ? 'received' : 'sent',
                  lastDeviceId: found.device,
                },
              },
            },
          })
        }
      }
      if (row.unread) {
        const at = found?.receivedAt
        ops.push({
          updateOne: {
            // Skipped when a live message came in since the read above
            filter: {
              _id: row._id,
              unread: true,
              lastReceivedAt: row.lastReceivedAt ?? null,
            },
            update: [
              {
                $set: {
                  lastReceivedAt: at ?? '$$REMOVE',
                  unread: at
                    ? { $gt: [at, { $ifNull: ['$lastReadAt', new Date(0)] }] }
                    : false,
                },
              },
            ],
          },
        })
      }
    }
    const conversations = this.conversationModel.collection
    if (ops.length) await conversations.bulkWrite(ops, { ordered: false })
    await conversations.updateMany(
      {
        _id: {
          $in: rows
            .filter((row) => !keep.has(String(row._id)))
            .map((row) => row._id),
        },
      },
      { $pull: { deviceIds: deviceId } } as any,
    )
    // Carries kept rows this batch did not read to the next one
    const read = new Set(rows.map((row) => String(row._id)))
    const kept = [...keptBefore.filter((id) => !read.has(id)), ...keep]
    return { more: rows.length === REPAIR_BATCH || keep.size > 0, kept }
  }

  // Messages of deleted devices keep a dangling ref and never show
  private async liveDeviceIds(
    userId: Types.ObjectId,
    requested?: Types.ObjectId[],
  ): Promise<Types.ObjectId[]> {
    const live = (await this.deviceModel.find({ user: userId }, '_id')).map(
      (d) => d._id as Types.ObjectId,
    )
    if (!requested?.length) return live
    const liveSet = new Set(live.map(String))
    const unknown = requested.find((id) => !liveSet.has(String(id)))
    if (unknown) {
      throw new HttpException(
        { error: `Device not found: ${unknown}` },
        HttpStatus.NOT_FOUND,
      )
    }
    return requested
  }

  private async bounded<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run()
    } catch (error) {
      // MaxTimeMSExpired
      if ((error as { code?: number })?.code === 50) {
        throw new HttpException(
          {
            error:
              'Conversations took too long to load. Try again, or filter by device.',
          },
          HttpStatus.SERVICE_UNAVAILABLE,
        )
      }
      throw error
    }
  }
}
