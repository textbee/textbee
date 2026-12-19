import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common'
import {
  ApiBearerAuth,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger'
import { Request as ExpressRequest } from 'express'
import { Types } from 'mongoose'
import { AuthGuard } from '../auth/guards/auth.guard'
import {
  DismissNotificationInputDTO,
  DismissNotificationResponseDTO,
  NotificationEventsInputDTO,
  NotificationEventsResponseDTO,
  NotificationFeedResponseDTO,
} from './notifications.dto'
import {
  FeedRequest,
  NotificationEventInput,
  NotificationsService,
} from './notifications.service'
import { MAX_SERVED } from './rules/notification-ranker'

const UNAUTHORIZED_RESPONSE = {
  status: 401,
  description: 'Missing, invalid, or revoked API key.',
} as const

const EVENT_TYPES = ['impression', 'click', 'dismiss']

const DISMISS_SOURCES: string[] = ['migration']

const MAX_SHOWING = MAX_SERVED
const MAX_LOAD_LENGTH = 64

// A wrong value never fails the feed, it is left out.
const feedRequest = (query: Record<string, unknown> = {}): FeedRequest => {
  const text = (value: unknown) => (typeof value === 'string' ? value : '')
  return {
    version: Number(text(query.v)) || undefined,
    load: text(query.load).slice(0, MAX_LOAD_LENGTH) || undefined,
    showing: text(query.showing)
      .split(',', MAX_SHOWING)
      .map((id) => id.trim())
      .filter((id) => Types.ObjectId.isValid(id)),
  }
}

// Dashboard-only, and documented in the internal Swagger the way the other
// dashboard endpoints are. They stay out of the published spec by being absent
// from the public-operations allowlist, not by being hidden here: they describe
// the dashboard's own messaging, not the SMS API.
@ApiTags('notifications')
@Controller('notifications')
export class NotificationsController {
  constructor(private readonly notificationsService: NotificationsService) {}

  @ApiOperation({
    summary: 'The messages to show this account on the dashboard',
    description:
      'Returns finished content, already targeted and ordered. The caller drops what is for other pages (pages), then applies the limits in settings. When engineEnabled is false the dashboard shows its original built-in messages instead.',
  })
  @ApiQuery({
    name: 'v',
    required: false,
    type: Number,
    example: 2,
    description:
      'Version of the feed the dashboard can render. Without it, or below 2, the answer is always engineEnabled false.',
  })
  @ApiQuery({
    name: 'load',
    required: false,
    type: String,
    example: 'k3v9x2',
    description:
      'A random text the dashboard makes once per page load and sends with each feed request, at most 64 characters. It decides which copy shows and whether a message that shows only sometimes is picked, so a refetch changes neither. Without it the choice holds for one UTC day.',
  })
  @ApiQuery({
    name: 'showing',
    required: false,
    type: String,
    example: '507f1f77bcf86cd799439011,507f1f77bcf86cd799439012',
    description:
      'Ids of the messages on screen now, separated by commas, at most 50. Their frequency limits are not applied, and an open pop-up keeps its place. Targeting, schedule and dismissals still count.',
  })
  @ApiResponse({
    status: 200,
    description: 'The messages to render, in order.',
    type: NotificationFeedResponseDTO,
  })
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Get('feed')
  async getFeed(
    @Request() req: ExpressRequest & { user: any },
    @Query() query: Record<string, unknown>,
  ) {
    return this.notificationsService.getFeed(req.user, feedRequest(query))
  }

  @ApiOperation({
    summary: 'Record that messages were seen, clicked or dismissed',
    description:
      'Sent as a batch. The feed itself records nothing, because a refetch would otherwise count as another view. Only the first view of a message per account and UTC day goes into the totals. Do not send a click for a snooze or done action, or for a click that is sent with a dismissal.',
  })
  @ApiResponse({
    status: 201,
    description: 'How many events were accepted.',
    type: NotificationEventsResponseDTO,
  })
  @ApiResponse({ status: 400, description: 'Malformed events.' })
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Post('events')
  async recordEvents(
    @Request() req: ExpressRequest & { user: any },
    @Body() body: NotificationEventsInputDTO,
  ) {
    // Checked here rather than by a pipe: this app installs no global
    // ValidationPipe, so a DTO alone would let anything through.
    const events = body?.events
    if (!Array.isArray(events)) {
      throw new BadRequestException('events must be a list.')
    }

    const cleaned: NotificationEventInput[] = events.map((event, index) => {
      if (!event || typeof event !== 'object') {
        throw new BadRequestException(`events[${index}] must be an object.`)
      }
      if (typeof event.notificationId !== 'string') {
        throw new BadRequestException(
          `events[${index}].notificationId must be a string.`,
        )
      }
      if (!EVENT_TYPES.includes(event.type)) {
        throw new BadRequestException(
          `events[${index}].type must be one of ${EVENT_TYPES.join(', ')}.`,
        )
      }
      if (
        event.variantId !== undefined &&
        typeof event.variantId !== 'string'
      ) {
        throw new BadRequestException(
          `events[${index}].variantId must be a string.`,
        )
      }
      return {
        notificationId: event.notificationId,
        type: event.type,
        variantId: event.variantId,
      }
    })

    return this.notificationsService.recordEvents(req.user, cleaned)
  }

  @ApiOperation({
    summary: 'Dismiss one message for this account',
    description:
      'Stored against the account rather than the browser, so it holds on a new device. The caller should refetch the feed afterwards: clearing one message lets the next one take its place. Without actionIndex this is the close button, which follows the close mode of the message. With actionIndex the server reads the action of that variant: snooze hides the message for the hours of the action, done hides it for good, and any other action closes the message and also stores the click.',
  })
  @ApiResponse({
    status: 201,
    description: 'The message was dismissed.',
    type: DismissNotificationResponseDTO,
  })
  @ApiResponse({
    status: 400,
    description:
      'Unknown message or action, a message that cannot be dismissed, or a snooze without hours.',
  })
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @ApiBearerAuth()
  @UseGuards(AuthGuard)
  @Post(':id/dismiss')
  async dismiss(
    @Request() req: ExpressRequest & { user: any },
    @Param('id') id: string,
    @Body() body: DismissNotificationInputDTO,
  ) {
    const snoozeHours = body?.snoozeHours
    if (snoozeHours !== undefined && typeof snoozeHours !== 'number') {
      throw new BadRequestException('snoozeHours must be a number.')
    }
    const actionIndex = body?.actionIndex
    if (
      actionIndex !== undefined &&
      !(Number.isInteger(actionIndex) && actionIndex >= 0)
    ) {
      throw new BadRequestException('actionIndex must be a position from 0.')
    }
    const variantId = body?.variantId
    if (variantId !== undefined && typeof variantId !== 'string') {
      throw new BadRequestException('variantId must be a string.')
    }
    const source = body?.source
    if (source !== undefined && !DISMISS_SOURCES.includes(source)) {
      throw new BadRequestException(
        `source must be one of ${DISMISS_SOURCES.join(', ')}.`,
      )
    }
    return this.notificationsService.dismiss(req.user, id, {
      actionIndex,
      variantId,
      source,
      snoozeHours,
    })
  }
}
