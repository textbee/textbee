import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  Request,
  UseFilters,
  UseGuards,
} from '@nestjs/common'
import { ApiBearerAuth, ApiBody, ApiOperation, ApiParam, ApiQuery, ApiResponse, ApiTags } from '@nestjs/swagger'
import { AuthGuard } from '../auth/guards/auth.guard'
import { LoginSessionGuard } from '../auth/guards/login-session.guard'
import { DeviceLinksService } from './device-links.service'
import { DeviceLinkErrorFilter } from './device-link-error.filter'
import { DeviceLinkCreatedResponseDTO } from './device-links.dto'

const CODE_PARAM = {
  name: 'code',
  description: 'The code the app shows, with or without the hyphen, in any letter case.',
} as const

const BROWSER_MODEL = {
  type: 'string',
  maxLength: 64,
  description:
    'The phone model the browser reports through User-Agent Client Hints, if any. Only recorded, as whether it equals the phone\'s model; it does not change the answer. A missing, empty or longer value is ignored.',
  example: 'Pixel 8',
} as const

const BROWSER_PLATFORM = {
  type: 'string',
  maxLength: 32,
  description:
    'The platform the browser reports through User-Agent Client Hints, if any. The model is compared only when this is Android. A missing, empty or longer value is ignored.',
  example: 'Android',
} as const

// Connect a phone by sign-in: the app asks for a code, a logged-in user
// approves it in the browser, and the app collects a key for that phone.
@ApiTags('auth')
@UseFilters(DeviceLinkErrorFilter)
@Controller('auth')
export class DeviceLinksController {
  constructor(private readonly deviceLinks: DeviceLinksService) {}

  @ApiOperation({
    summary: 'Start a phone sign-in',
    description:
      'Called by the textbee app. Returns a code to approve in the browser and a poll token that only the phone holds.',
  })
  @ApiResponse({
    status: 201,
    description: 'The code, the addresses, the poll token and the time left to approve.',
    type: DeviceLinkCreatedResponseDTO,
  })
  @ApiResponse({ status: 400, description: 'A required phone detail is missing or invalid.' })
  @ApiResponse({ status: 403, description: 'The request came from a browser. Only the app can start a sign-in.' })
  @ApiResponse({ status: 429, description: 'Too many sign-in requests from this network.' })
  @ApiResponse({ status: 503, description: 'Sign-in is off or busy.' })
  @Post('/device-links')
  async create(@Body() body: unknown, @Request() req): Promise<DeviceLinkCreatedResponseDTO> {
    const data = await this.deviceLinks.create(body, req)
    return { data }
  }

  @ApiOperation({
    summary: 'Ask whether a phone sign-in was approved',
    description:
      'Called by the textbee app with its poll token. Answers pending, denied, expired, or approved with the key for the phone. ' +
      'An approved answer has suggestReceiveSms: true when the chosen existing device received at least one SMS in the last 30 days, and false for a new device.',
  })
  @ApiResponse({ status: 200, description: 'The state of the sign-in request.' })
  @ApiResponse({ status: 403, description: 'The request came from a browser. Only the app can ask.' })
  @ApiResponse({ status: 404, description: 'No sign-in request for this token.' })
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @Post('/device-links/poll')
  async poll(@Body() body: unknown, @Request() req) {
    const data = await this.deviceLinks.poll(body, req)
    return { data }
  }

  @ApiOperation({
    summary: 'Get the dashboard settings of phone sign-in',
    description: 'Whether the dashboard offers the code field, and which tab it opens first.',
  })
  @ApiResponse({ status: 200, description: 'enabled and defaultTab.' })
  @ApiResponse({ status: 401, description: 'No dashboard login, or an API key was sent.' })
  @ApiBearerAuth()
  @UseGuards(LoginSessionGuard, AuthGuard)
  @Get('/device-link-settings')
  async settings(@Request() req) {
    const data = await this.deviceLinks.settings(req.user)
    return { data }
  }

  @ApiOperation({
    summary: 'Look up a phone sign-in by its code',
    description: 'The phone details and the choices for the link page.',
  })
  @ApiParam(CODE_PARAM)
  @ApiQuery({
    name: 'device',
    required: false,
    description:
      'A device of the account to suggest, as the dashboard Reconnect action sends it. It is suggested only when it is one of the choices and the phone and the browser are on the same network; any other value is ignored.',
  })
  @ApiQuery({ name: 'browserModel', required: false, schema: BROWSER_MODEL })
  @ApiQuery({ name: 'browserPlatform', required: false, schema: BROWSER_PLATFORM })
  @ApiResponse({ status: 200, description: 'The request and its choices.' })
  @ApiResponse({ status: 401, description: 'No dashboard login, or an API key was sent.' })
  @ApiResponse({ status: 404, description: 'The code is not valid or has expired.' })
  @ApiResponse({ status: 429, description: 'Too many wrong codes.' })
  @ApiResponse({ status: 503, description: 'Sign-in is off for this account.' })
  @ApiBearerAuth()
  @UseGuards(LoginSessionGuard, AuthGuard)
  @Get('/device-links/:code')
  async lookup(
    @Param('code') code: string,
    @Query('device') device: unknown,
    @Request() req,
    @Query('browserModel') browserModel?: unknown,
    @Query('browserPlatform') browserPlatform?: unknown,
  ) {
    const data = await this.deviceLinks.lookup(req.user, code, req, device, {
      browserModel,
      browserPlatform,
    })
    return { data }
  }

  @ApiOperation({
    summary: 'Approve a phone sign-in',
    description: 'Connects the phone as a new device or in place of a device of the account.',
  })
  @ApiParam(CODE_PARAM)
  @ApiBody({
    schema: {
      type: 'object',
      required: ['action'],
      properties: {
        action: {
          type: 'string',
          enum: ['new', 'reconnect'],
          description: 'new adds a new device. reconnect connects to the existing device deviceId.',
        },
        deviceId: {
          type: 'string',
          description: 'For reconnect: the device to connect, from the options of the lookup.',
        },
        name: {
          type: 'string',
          maxLength: 60,
          description: 'For new: the device name. Without it the default name of the lookup is used.',
        },
        typedCode: {
          type: 'string',
          description: 'The code the user typed. Required when the lookup says mustTypeCode.',
        },
        makeDefault: {
          type: 'boolean',
          description:
            'For new, or with turnOff: make the device the default device. Kept only when true.',
        },
        device: {
          type: 'string',
          description:
            'The device the lookup was asked to suggest, as the page got it. Used only to record whether the user changed the suggestion.',
        },
        turnOn: {
          type: 'boolean',
          description:
            'For reconnect to a device that is off: true turns it on, false keeps it off. Without it, the device is turned on in mode choose and stays as it is in mode reconnect-only. True is refused with 409 when the plan has no room for another active device. Ignored for a device that is on.',
        },
        turnOff: {
          type: 'array',
          items: { type: 'string' },
          description:
            'Active devices of the account to turn off, from activeDevices of the lookup, to make room on the plan. For new, or for reconnect with turnOn true to a device that is off. They are turned off when the phone collects the approval, not before: they stop sending and receiving SMS, and their waiting messages fail. 409 when the plan has no room without them either.',
        },
        browserModel: {
          ...BROWSER_MODEL,
          description: `${BROWSER_MODEL.description} Send the same value as on the lookup.`,
        },
        browserPlatform: {
          ...BROWSER_PLATFORM,
          description: `${BROWSER_PLATFORM.description} Send the same value as on the lookup.`,
        },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'The request is approved.' })
  @ApiResponse({ status: 400, description: 'The choice is not available, or the typed code does not match.' })
  @ApiResponse({ status: 401, description: 'No dashboard login, or an API key was sent.' })
  @ApiResponse({ status: 403, description: 'This account cannot connect a device.' })
  @ApiResponse({ status: 404, description: 'The code is not valid or has expired.' })
  @ApiResponse({ status: 409, description: 'The device limit of the plan is reached.' })
  @ApiResponse({ status: 503, description: 'Sign-in is off for this account.' })
  @ApiBearerAuth()
  @UseGuards(LoginSessionGuard, AuthGuard)
  @HttpCode(HttpStatus.OK)
  @Post('/device-links/:code/approve')
  async approve(@Param('code') code: string, @Body() body: unknown, @Request() req) {
    const data = await this.deviceLinks.approve(req.user, code, body, req)
    return { data }
  }

  @ApiOperation({
    summary: 'Cancel a phone sign-in',
    description: 'The phone is told that the request was cancelled. Nothing is changed.',
  })
  @ApiParam(CODE_PARAM)
  @ApiResponse({ status: 200, description: 'The request is cancelled.' })
  @ApiResponse({ status: 401, description: 'No dashboard login, or an API key was sent.' })
  @ApiResponse({ status: 404, description: 'The code is not valid or has expired.' })
  @ApiResponse({ status: 429, description: 'Too many wrong codes.' })
  @ApiResponse({ status: 503, description: 'Sign-in is off for this account.' })
  @ApiBearerAuth()
  @UseGuards(LoginSessionGuard, AuthGuard)
  @HttpCode(HttpStatus.OK)
  @Post('/device-links/:code/deny')
  async deny(@Param('code') code: string, @Request() req) {
    const data = await this.deviceLinks.deny(req.user, code)
    return { data }
  }
}
