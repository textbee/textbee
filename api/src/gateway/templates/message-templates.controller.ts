import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  Request,
  UseGuards,
} from '@nestjs/common'
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger'
import { AuthGuard } from '../../auth/guards/auth.guard'
import {
  DEFAULT_PAGE_SIZE,
  MAX_BODY_LENGTH,
  MAX_NAME_LENGTH,
  MAX_PAGE_SIZE,
  MAX_TEMPLATES,
  MessageTemplatesService,
  TEMPLATE_ERRORS,
  templateListQuery,
} from './message-templates.service'
import {
  CreateMessageTemplateInputDTO,
  MessageTemplateListResponseDTO,
  MessageTemplateResponseDTO,
  UpdateMessageTemplateInputDTO,
} from './message-template.dto'

const TEMPLATE_ID_PARAM = {
  name: 'id',
  description: 'Template id, from GET /gateway/templates.',
} as const

const UNAUTHORIZED_RESPONSE = {
  status: 401,
  description: 'Missing, invalid, or revoked API key.',
} as const
const NOT_FOUND_RESPONSE = {
  status: 404,
  description: `No template with that id on your account: {"message":"${TEMPLATE_ERRORS.notFound}"}.`,
} as const
const NAME_TAKEN_RESPONSE = {
  status: 409,
  description: `You already have a template with this name: {"message":"${TEMPLATE_ERRORS.nameTaken}"}.`,
} as const
const LENGTHS = `name is not 1 to ${MAX_NAME_LENGTH} characters, or body is not 1 to ${MAX_BODY_LENGTH.toLocaleString('en-US')} characters`

@ApiTags('gateway')
@ApiBearerAuth()
@ApiSecurity('x-api-key')
@Controller('gateway/templates')
@UseGuards(AuthGuard)
export class MessageTemplatesController {
  constructor(private readonly templates: MessageTemplatesService) {}

  @ApiOperation({
    summary: 'List message templates',
    description: `Your saved message templates, one page at a time: the last used first, templates never used after, and equal ones by name (case is ignored). A page holds ${DEFAULT_PAGE_SIZE} by default. Send a template with templateId on POST /gateway/send-sms or POST /gateway/bulk-jobs.`,
  })
  @ApiQuery({
    name: 'page',
    required: false,
    type: Number,
    description:
      'Page number, from 1. A missing or invalid value means 1. A page after the last one returns an empty data list.',
    example: 1,
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    type: Number,
    description: `Templates per page, 1 to ${MAX_PAGE_SIZE}. A missing or invalid value means ${DEFAULT_PAGE_SIZE}; a larger value means ${MAX_PAGE_SIZE}.`,
    example: DEFAULT_PAGE_SIZE,
  })
  @ApiQuery({
    name: 'search',
    required: false,
    type: String,
    description: `Only templates whose name contains this text, case ignored. Spaces at the start and end are removed. At most ${MAX_NAME_LENGTH} characters.`,
    example: 'order',
  })
  @ApiResponse({
    status: 200,
    description: 'One page of templates, and the paging totals in meta.',
    type: MessageTemplateListResponseDTO,
  })
  @ApiResponse({
    status: 400,
    description: `search is longer than ${MAX_NAME_LENGTH} characters: {"message":"${TEMPLATE_ERRORS.search}"}.`,
  })
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @Get()
  async list(
    @Request() req,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
    @Query('search') search?: string,
  ) {
    return this.templates.list(
      req.user,
      templateListQuery({ page, limit, search }),
    )
  }

  @ApiOperation({
    summary: 'Create a message template',
    description: `Saves a message text to reuse. The plan sets how many templates an account can hold (templates.limit in GET /billing/usage). A plan with no limit holds up to ${MAX_TEMPLATES}. Templates over the limit after a plan change keep working: they can still be used, edited and deleted. Only new ones are refused.`,
  })
  @ApiResponse({
    status: 201,
    description: 'The template was saved.',
    type: MessageTemplateResponseDTO,
  })
  @ApiResponse({
    status: 400,
    description: `${LENGTHS}, or the account is at its template limit. The limit error has hasReachedLimit true, the limit and the current count.`,
    schema: {
      type: 'object',
      properties: {
        message: {
          type: 'string',
          description: 'What went wrong.',
          example:
            'Your plan allows up to 3 templates and you have 3. Delete one, upgrade your plan, or contact support@textbee.dev for a higher limit.',
        },
        hasReachedLimit: {
          type: 'boolean',
          description: 'True only on the limit error.',
          example: true,
        },
        templateLimit: {
          type: 'integer',
          description: `Templates the account can hold. ${MAX_TEMPLATES} when the plan sets no limit.`,
          example: 3,
        },
        templateCount: {
          type: 'integer',
          description: 'Templates the account holds now.',
          example: 3,
        },
      },
      required: ['message'],
    },
  })
  @ApiResponse({
    status: 503,
    description:
      'The template limit could not be checked. Nothing was saved. Try again.',
  })
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @ApiResponse(NAME_TAKEN_RESPONSE)
  @Post()
  @HttpCode(HttpStatus.CREATED)
  async create(@Request() req, @Body() body: CreateMessageTemplateInputDTO) {
    return this.templates.create(req.user, body)
  }

  @ApiOperation({
    summary: 'Update a message template',
    description:
      'Changes the name, the text, or both. Fields you omit keep their value. Sends made before the change keep their text.',
  })
  @ApiParam(TEMPLATE_ID_PARAM)
  @ApiResponse({
    status: 200,
    description: 'The template after the change.',
    type: MessageTemplateResponseDTO,
  })
  @ApiResponse({
    status: 400,
    description: `${LENGTHS}, or neither name nor body was sent.`,
  })
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @ApiResponse(NOT_FOUND_RESPONSE)
  @ApiResponse(NAME_TAKEN_RESPONSE)
  @Patch(':id')
  async update(
    @Request() req,
    @Param('id') id: string,
    @Body() body: UpdateMessageTemplateInputDTO,
  ) {
    return this.templates.update(req.user, id, body)
  }

  @ApiOperation({
    summary: 'Delete a message template',
    description:
      'Deletes the template. Messages already sent with it and bulk jobs already created with it are not changed.',
  })
  @ApiParam(TEMPLATE_ID_PARAM)
  @ApiResponse({ status: 204, description: 'The template was deleted.' })
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @ApiResponse(NOT_FOUND_RESPONSE)
  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async remove(@Request() req, @Param('id') id: string) {
    await this.templates.remove(req.user, id)
  }
}
