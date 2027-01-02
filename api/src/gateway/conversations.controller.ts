import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Request,
  UseGuards,
} from '@nestjs/common'
import {
  ApiBearerAuth,
  ApiBody,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger'
import { AuthGuard } from '../auth/guards/auth.guard'
import {
  CONVERSATION_LIMIT_DEFAULT,
  CONVERSATION_LIMIT_MAX,
  parseConversationContact,
  parseReadAt,
  parseConversationQuery,
} from './conversation-list'
import {
  ConversationListResponseDTO,
  MarkConversationReadInputDTO,
  UnreadConversationCountResponseDTO,
} from './conversations.dto'
import { ConversationsService } from './conversations.service'

const UNAUTHORIZED_RESPONSE = {
  status: 401,
  description: 'Missing, invalid, or revoked API key.',
} as const

const SLOW_RESPONSE = {
  status: 503,
  description:
    'The query took too long. Try again, or narrow it with deviceIds.',
} as const

const SLOW_COUNT_RESPONSE = {
  status: 503,
  description: 'The query took too long. Try again later.',
} as const

@ApiTags('gateway')
@ApiBearerAuth()
@ApiSecurity('x-api-key')
@Controller('gateway')
export class ConversationsController {
  constructor(private readonly conversationsService: ConversationsService) {}

  @ApiOperation({
    summary: 'List conversations',
    description:
      'One entry per contact you exchanged messages with, the conversation with the newest message first. ' +
      'Each entry has the newest message and whether the conversation is unread. ' +
      'A conversation with messages only from deleted devices is left out. When a device is deleted, the preview moves to the newest message on a remaining device. Messages stored before contactNumber existed are not included. ' +
      'For the messages of one conversation, call GET /gateway/messages with contact set to the contact value.',
  })
  @ApiResponse({
    status: 200,
    description: 'A page of conversations.',
    type: ConversationListResponseDTO,
  })
  @ApiResponse({
    status: 400,
    description: 'Invalid limit, cursor, deviceIds, or search value.',
  })
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @ApiResponse({
    status: 404,
    description: 'A deviceIds entry is not on your account.',
  })
  @ApiResponse(SLOW_RESPONSE)
  @ApiQuery({
    name: 'limit',
    required: false,
    schema: {
      type: 'integer',
      minimum: 1,
      maximum: CONVERSATION_LIMIT_MAX,
      default: CONVERSATION_LIMIT_DEFAULT,
    },
    description: `Conversations per page. Default ${CONVERSATION_LIMIT_DEFAULT}, maximum ${CONVERSATION_LIMIT_MAX}.`,
  })
  @ApiQuery({
    name: 'cursor',
    required: false,
    type: String,
    description:
      'Opaque position from a previous response nextCursor. Returns the page after that position.',
  })
  @ApiQuery({
    name: 'deviceIds',
    required: false,
    type: String,
    description:
      'Comma-separated device ids, from GET /gateway/devices. Only conversations with at least one message on one of these devices. lastMessage can still come from another device. Default: all devices on the account.',
  })
  @ApiQuery({
    name: 'search',
    required: false,
    type: String,
    description:
      'Only contacts whose number or sender name contains this text. Numbers match on digits, so 555-0123 and +1 555 555 0123 both find +15555550123. Maximum 64 characters.',
    example: '5550123',
  })
  @UseGuards(AuthGuard)
  @Get('/conversations')
  async listConversations(
    @Request() req,
  ): Promise<ConversationListResponseDTO> {
    return await this.conversationsService.list(
      req.user,
      parseConversationQuery(req.query),
    )
  }

  @ApiOperation({
    summary: 'Count unread conversations',
    description:
      'Number of conversations with a message that came in after the conversation was last marked read, counted up to 100.',
  })
  @ApiResponse({
    status: 200,
    description: 'The unread count.',
    type: UnreadConversationCountResponseDTO,
  })
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @ApiResponse(SLOW_COUNT_RESPONSE)
  @UseGuards(AuthGuard)
  @Get('/conversations/unread-count')
  async unreadConversationCount(
    @Request() req,
  ): Promise<UnreadConversationCountResponseDTO> {
    return await this.conversationsService.unreadCount(req.user)
  }

  @ApiOperation({
    summary: 'Mark a conversation read',
    description:
      'Records that the conversation with this contact was read up to readAt. It turns unread again when a message from the contact comes in after that time.',
  })
  @ApiBody({ type: MarkConversationReadInputDTO })
  @ApiResponse({ status: 204, description: 'The conversation is marked read.' })
  @ApiResponse({
    status: 400,
    description:
      'contact is missing, too long, or not a phone number or sender name, or readAt is not a date.',
  })
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(AuthGuard)
  @Post('/conversations/read')
  async markConversationRead(
    @Request() req,
    @Body() body: MarkConversationReadInputDTO,
  ): Promise<void> {
    await this.conversationsService.markRead(
      req.user,
      parseConversationContact(body),
      parseReadAt(body),
    )
  }
}
