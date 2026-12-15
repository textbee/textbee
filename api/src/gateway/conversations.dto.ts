import { ApiProperty } from '@nestjs/swagger'

export class ConversationLastMessageDTO {
  @ApiProperty({
    type: String,
    description: 'Id of the newest message with this contact.',
    example: '665f1c2ab3d4e5f6a7b8c9d0',
  })
  id: string

  @ApiProperty({
    type: String,
    required: false,
    description: 'Text of the newest message.',
    example: 'Thanks, see you at 5.',
  })
  message?: string

  @ApiProperty({
    enum: ['sent', 'received'],
    description:
      'sent: your device sent it. received: your device received it.',
    example: 'received',
  })
  direction: 'sent' | 'received'

  @ApiProperty({
    type: String,
    enum: [
      'pending',
      'dispatched',
      'sent',
      'delivered',
      'failed',
      'unknown',
      'cancelled',
      'received',
    ],
    description:
      'Delivery state of the newest message. received for a received message.',
    example: 'received',
  })
  status: string

  @ApiProperty({
    type: String,
    format: 'date-time',
    description:
      'When the platform stored the newest message. Conversations are sorted by this time.',
    example: '2026-12-14T09:30:00.000Z',
  })
  createdAt: string

  @ApiProperty({
    type: String,
    description:
      'Device that sent or received the newest message, from GET /gateway/devices.',
    example: '665f1c2ab3d4e5f6a7b8c9d1',
  })
  deviceId: string
}

export class ConversationDTO {
  @ApiProperty({
    type: String,
    description:
      'The other party: a phone number in E.164 form, a short code, or a sender name in lowercase. Pass it as contact to GET /gateway/messages for the thread, and to POST /gateway/conversations/read.',
    example: '+15555550123',
  })
  contact: string

  @ApiProperty({
    type: ConversationLastMessageDTO,
    description: 'The newest message with this contact, sent or received.',
  })
  lastMessage: ConversationLastMessageDTO

  @ApiProperty({
    type: Boolean,
    description:
      'Whether a message came in after the conversation was last marked read. Conversations from before this feature was released start as read.',
    example: true,
  })
  unread: boolean
}

export class ConversationListResponseDTO {
  @ApiProperty({
    type: [ConversationDTO],
    description:
      'One entry per contact, the conversation with the newest message first.',
  })
  data: ConversationDTO[]

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Opaque cursor for the next page. Pass it back as the cursor query parameter. Null when there is nothing further.',
    example: null,
  })
  nextCursor: string | null

  @ApiProperty({
    type: Boolean,
    description: 'Whether more conversations exist beyond this page.',
    example: false,
  })
  hasMore: boolean
}

export class MarkConversationReadInputDTO {
  @ApiProperty({
    type: String,
    description:
      'The contact value from GET /gateway/conversations. Send it as returned there. Formatting such as spaces, dashes or a missing + is accepted, and a sender name matches in any case. A national number with a leading 0 may not match. Maximum 320 characters.',
    example: '+15555550123',
    maxLength: 320,
  })
  contact: string

  @ApiProperty({
    type: String,
    format: 'date-time',
    required: false,
    description:
      'createdAt of the newest message you showed, in ISO 8601. The conversation stays unread when a message came in after this time. A time in the future counts as now. Default: now.',
    example: '2026-12-14T10:30:00.000Z',
  })
  readAt?: string
}

export class UnreadConversationCountDTO {
  @ApiProperty({
    type: 'integer',
    minimum: 0,
    maximum: 100,
    description:
      'Number of unread conversations, counted up to 100. 100 means 100 or more.',
    example: 3,
  })
  count: number
}

export class UnreadConversationCountResponseDTO {
  @ApiProperty({
    type: UnreadConversationCountDTO,
    description: 'The unread count.',
  })
  data: UnreadConversationCountDTO
}
