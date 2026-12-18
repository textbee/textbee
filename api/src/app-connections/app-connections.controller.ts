import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Request,
  UseFilters,
  UseGuards,
} from '@nestjs/common'
import {
  ApiBearerAuth,
  ApiBody,
  ApiHeader,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger'
import { AuthGuard } from '../auth/guards/auth.guard'
import { LoginSessionGuard } from '../auth/guards/login-session.guard'
import { ServiceSecretGuard } from '../auth/guards/service-secret.guard'
import { SERVICE_SECRET_HEADER } from '../auth/service-secret'
import { AppConnectionErrorFilter } from './app-connection-error.filter'
import {
  AppConnectionCollectedDTO,
  AppConnectionCreatedDTO,
  AppConnectionDecisionDTO,
  AppConnectionErrorDTO,
  AppConnectionsRevokedDTO,
  AppConnectionViewDTO,
  CollectAppConnectionDTO,
  CreateAppConnectionDTO,
} from './app-connections.dto'
import { AppConnectionsService } from './app-connections.service'

const ID_PARAM = {
  name: 'id',
  description:
    'The id of the request from the create answer: 22 characters, base64url.',
  example: 'q3Jx0sV8n2LwYbE5aT7cKw',
} as const

const SERVICE_SECRET = {
  name: SERVICE_SECRET_HEADER,
  required: true,
  description:
    'The secret this API shares with the services of textbee, such as the hosted MCP server. Only they call this route.',
} as const

const errorResponse = (status: number, description: string) =>
  ApiResponse({ status, description, type: AppConnectionErrorDTO })

// Connect an AI app by sign-in: the hosted MCP server starts a request, a
// logged-in user allows or cancels it in the dashboard, and the MCP server
// collects a key that works only for the app routes. Every answer is
// unwrapped, as the MCP server and the page read it.
@ApiTags('auth')
@UseFilters(AppConnectionErrorFilter)
@Controller('auth')
export class AppConnectionsController {
  constructor(private readonly appConnections: AppConnectionsService) {}

  @ApiOperation({
    summary: 'Start an app connection',
    description:
      'Called by the hosted MCP server when an AI app asks to connect. Stores a pending request for 30 minutes and returns the page to open in the browser and a collect token that only the MCP server holds.',
  })
  @ApiHeader(SERVICE_SECRET)
  @ApiBody({ type: CreateAppConnectionDTO })
  @ApiResponse({
    status: 201,
    description: 'The new request.',
    type: AppConnectionCreatedDTO,
  })
  @errorResponse(
    400,
    'A field breaks its rule: invalid_request, with the field name.',
  )
  @errorResponse(401, 'The service secret is missing or wrong: unauthorized.')
  @errorResponse(
    503,
    'App connections are off on this server: app_connections_off.',
  )
  @UseGuards(ServiceSecretGuard)
  @Header('Cache-Control', 'no-store')
  @Post('/app-connections')
  async create(@Body() body: unknown): Promise<AppConnectionCreatedDTO> {
    return this.appConnections.create(body)
  }

  @ApiOperation({
    summary: 'Revoke the older keys of an app',
    description:
      'Called by a service of textbee that holds the key of a connected app, with the new key, after it stored that key. The key alone is not enough. Revokes the live keys that earlier connects of the same app made on the same account. Keys of other apps, keys made in the dashboard and newer keys stay. Safe to repeat.',
  })
  @ApiHeader(SERVICE_SECRET)
  @ApiResponse({
    status: 200,
    description: 'The older keys are revoked.',
    type: AppConnectionsRevokedDTO,
  })
  @errorResponse(
    401,
    'The service secret or the key is missing or wrong, or the key is revoked: unauthorized.',
  )
  @errorResponse(
    403,
    'The caller is not a connected app: app_key_required, or code KEY_SCOPE for a phone sign-in key.',
  )
  @errorResponse(
    503,
    'App connections are off on this server: app_connections_off.',
  )
  @ApiSecurity('x-api-key')
  @UseGuards(ServiceSecretGuard, AuthGuard)
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @Post('/app-connections/revoke-older')
  async revokeOlder(@Request() req): Promise<AppConnectionsRevokedDTO> {
    return this.appConnections.revokeOlder(req.user, req.apiKey)
  }

  @ApiOperation({
    summary: 'Get an app connection request',
    description:
      'Called by the dashboard page that asks the user to allow the app. Returns how to name the app and facts about the account for the page notes.',
  })
  @ApiParam(ID_PARAM)
  @ApiResponse({
    status: 200,
    description: 'The request.',
    type: AppConnectionViewDTO,
  })
  @errorResponse(401, 'No dashboard login, or an API key was sent.')
  @errorResponse(404, 'No request with this id: not_found.')
  @errorResponse(409, 'Another account already decided: other_account.')
  @errorResponse(
    410,
    'The request expired (expired), or the MCP server already collected it (used).',
  )
  @ApiBearerAuth()
  @UseGuards(LoginSessionGuard, AuthGuard)
  @Header('Cache-Control', 'no-store')
  @Get('/app-connections/:id')
  async view(
    @Param('id') id: string,
    @Request() req,
  ): Promise<AppConnectionViewDTO> {
    return this.appConnections.view(req.user, id)
  }

  @ApiOperation({
    summary: 'Allow an app connection',
    description:
      'Called by the dashboard page when the user clicks Allow. Returns the MCP server page to open next. A repeat click by the same user gives a new approval secret, and the earlier one stops working.',
  })
  @ApiParam(ID_PARAM)
  @ApiBody({
    required: false,
    schema: {
      type: 'object',
      description: 'Empty. Nothing in the body is read.',
    },
  })
  @ApiResponse({
    status: 200,
    description: 'The request is allowed.',
    type: AppConnectionDecisionDTO,
  })
  @errorResponse(401, 'No dashboard login, or an API key was sent.')
  @errorResponse(403, 'This account cannot connect apps: account_blocked.')
  @errorResponse(404, 'No request with this id: not_found.')
  @errorResponse(409, 'Another account already decided: other_account.')
  @errorResponse(
    410,
    'The request expired (expired), or the MCP server already collected it (used).',
  )
  @ApiBearerAuth()
  @UseGuards(LoginSessionGuard, AuthGuard)
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @Post('/app-connections/:id/approve')
  async approve(
    @Param('id') id: string,
    @Request() req,
  ): Promise<AppConnectionDecisionDTO> {
    return this.appConnections.decide(req.user, id, 'approved', req)
  }

  @ApiOperation({
    summary: 'Cancel an app connection',
    description:
      'Called by the dashboard page when the user clicks Cancel. Returns the MCP server page to open next, which tells the app that the user cancelled. A repeat click gives a new approval secret.',
  })
  @ApiParam(ID_PARAM)
  @ApiBody({
    required: false,
    schema: {
      type: 'object',
      description: 'Empty. Nothing in the body is read.',
    },
  })
  @ApiResponse({
    status: 200,
    description: 'The request is cancelled.',
    type: AppConnectionDecisionDTO,
  })
  @errorResponse(401, 'No dashboard login, or an API key was sent.')
  @errorResponse(404, 'No request with this id: not_found.')
  @errorResponse(409, 'Another account already decided: other_account.')
  @errorResponse(
    410,
    'The request expired (expired), or the MCP server already collected it (used).',
  )
  @ApiBearerAuth()
  @UseGuards(LoginSessionGuard, AuthGuard)
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @Post('/app-connections/:id/deny')
  async deny(
    @Param('id') id: string,
    @Request() req,
  ): Promise<AppConnectionDecisionDTO> {
    return this.appConnections.decide(req.user, id, 'denied', req)
  }

  @ApiOperation({
    summary: 'Collect an app connection',
    description:
      'Called by the hosted MCP server after the browser comes back from the decision. When the user allowed, creates the key for the app and returns it this one time, and emails the account. When the user cancelled, says so. Each request gives at most one key.',
  })
  @ApiHeader(SERVICE_SECRET)
  @ApiParam(ID_PARAM)
  @ApiBody({ type: CollectAppConnectionDTO })
  @ApiResponse({
    status: 200,
    description: 'The decision, with the key when allowed.',
    type: AppConnectionCollectedDTO,
  })
  @errorResponse(401, 'The service secret is missing or wrong: unauthorized.')
  @errorResponse(
    404,
    'No request with this id, or the collect token or approval secret does not match: not_found.',
  )
  @errorResponse(409, 'Nobody decided yet: pending.')
  @errorResponse(
    410,
    'The request expired (expired), or it was already collected or a collect is running (used).',
  )
  @errorResponse(
    503,
    'App connections are off on this server: app_connections_off.',
  )
  @UseGuards(ServiceSecretGuard)
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @Post('/app-connections/:id/collect')
  async collect(
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<AppConnectionCollectedDTO> {
    return this.appConnections.collect(id, body)
  }
}
