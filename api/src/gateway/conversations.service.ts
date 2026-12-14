import { Injectable, Logger, HttpException, HttpStatus } from '@nestjs/common'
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
import { Device, DeviceDocument } from './schemas/device.schema'
import { SMS } from './schemas/sms.schema'
import { SMSType } from './sms-type.enum'

// Bounds each list or count query, so one large account cannot hold a
// connection for long
export const CONVERSATIONS_MAX_TIME_MS = 5_000
// Rows per query of a device repair, and the most one repair touches
const REPAIR_BATCH = 200
const REPAIR_MAX_ROWS = 20_000

type RepairRow = {
  _id: Types.ObjectId
  contactNumber: string
  lastMessageId?: Types.ObjectId
  lastDeviceId?: Types.ObjectId
  lastReceivedAt?: Date
  unread?: boolean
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
   * Takes a deleted device out of the account's conversations. A row whose
   * newest message came from it gets the newest message on a live device,
   * or is deleted when there is none. Call it after the device is deleted;
   * it never throws, so callers need not await it.
   */
  async removeDevice(
    userId: Types.ObjectId,
    deviceId: Types.ObjectId,
  ): Promise<void> {
    try {
      const live = await this.liveDeviceIds(userId)
      let repaired = 0
      // Each repaired row loses the device, so the same query moves on
      for (;;) {
        const rows = await this.conversationModel
          .find(
            { user: userId, deviceIds: deviceId },
            'contactNumber lastMessageId lastDeviceId lastReceivedAt unread',
            { limit: REPAIR_BATCH },
          )
          .maxTimeMS(CONVERSATIONS_MAX_TIME_MS)
          .lean<RepairRow[]>()
          .exec()
        for (const row of rows) {
          await this.repairRow(row, userId, deviceId, live)
        }
        repaired += rows.length
        if (rows.length < REPAIR_BATCH) return
        if (repaired >= REPAIR_MAX_ROWS) {
          this.logger.warn(
            `stopped the conversation repair of device ${deviceId} after ${repaired} rows`,
          )
          return
        }
      }
    } catch (error) {
      this.logger.error(
        `failed to repair conversations of deleted device ${deviceId}`,
        error instanceof Error ? error.stack : String(error),
      )
    }
  }

  private async repairRow(
    row: RepairRow,
    userId: Types.ObjectId,
    deviceId: Types.ObjectId,
    live: Types.ObjectId[],
  ): Promise<void> {
    const conversations = this.conversationModel.collection
    // Served by the { user, contactNumber, createdAt } index of sms
    const onLive = {
      user: userId,
      contactNumber: row.contactNumber,
      device: { $in: live },
    }
    const newest = (filter: Record<string, unknown>) =>
      this.smsModel
        .findOne(filter, '_id createdAt type device', {
          sort: { createdAt: -1 },
        })
        .maxTimeMS(CONVERSATIONS_MAX_TIME_MS)
        .lean<{
          _id: Types.ObjectId
          createdAt: Date
          type: string
          device: Types.ObjectId
        }>()
        .exec()

    try {
      if (row.lastDeviceId && deviceId.equals(row.lastDeviceId)) {
        const message = await newest(onLive)
        // Both writes only apply while no live write moved the row on
        const unchanged = { _id: row._id, lastMessageId: row.lastMessageId }
        if (!message) {
          const res = await conversations.deleteOne(unchanged)
          if (res.deletedCount) return
        } else {
          await conversations.updateOne(unchanged, {
            $set: {
              lastMessageId: message._id,
              lastMessageAt: message.createdAt,
              lastDirection:
                message.type === SMSType.RECEIVED ? 'received' : 'sent',
              lastDeviceId: message.device,
            },
          })
        }
      }

      // An unread mark from the deleted device would never clear, since the
      // thread no longer shows that message
      if (row.unread && row.lastReceivedAt) {
        const received = await newest({ ...onLive, type: SMSType.RECEIVED })
        const at = received?.createdAt
        await conversations.updateOne(
          { _id: row._id, lastReceivedAt: row.lastReceivedAt },
          [
            {
              $set: {
                lastReceivedAt: at ?? '$$REMOVE',
                unread: at
                  ? {
                      $and: [
                        { $eq: ['$unread', true] },
                        {
                          $gt: [at, { $ifNull: ['$lastReadAt', new Date(0)] }],
                        },
                      ],
                    }
                  : false,
              },
            },
          ],
        )
      }
    } catch (error) {
      // The row keeps its last message; the device still leaves it below
      this.logger.error(
        `failed to recompute conversation ${row._id} after a device delete`,
        error instanceof Error ? error.stack : String(error),
      )
    }

    await conversations.updateOne({ _id: row._id }, {
      $pull: { deviceIds: deviceId },
    } as any)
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
