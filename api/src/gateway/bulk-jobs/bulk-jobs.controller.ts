import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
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
import { batchRequestDetails } from '../batch-request'
import { BulkJobsService, MAX_LIST_LIMIT, MAX_LIST_PAGE } from './bulk-jobs.service'
import { MessageTemplatesService } from '../templates/message-templates.service'
import {
  AddBulkJobRowsInputDTO,
  AddBulkJobRowsResponseDTO,
  BulkJobListResponseDTO,
  BulkJobResponseDTO,
  CreateBulkJobInputDTO,
  CreateBulkJobResponseDTO,
  StartBulkJobResponseDTO,
} from './bulk-job.dto'

const JOB_ID_PARAM = {
  name: 'id',
  description: 'Bulk job id, from POST /gateway/bulk-jobs.',
} as const

const UNAUTHORIZED_RESPONSE = {
  status: 401,
  description: 'Missing, invalid, or revoked API key.',
} as const
const NOT_FOUND_RESPONSE = {
  status: 404,
  description:
    'No bulk job with that id on your account: {"message":"Job not found"}.',
} as const
const FINISHED_RESPONSE = {
  status: 409,
  description:
    'The job is completed, cancelled or failed: {"message":"Job is already finished"}.',
} as const

@ApiTags('gateway')
@ApiBearerAuth()
@ApiSecurity('x-api-key')
@Controller('gateway/bulk-jobs')
@UseGuards(AuthGuard)
export class BulkJobsController {
  constructor(
    private readonly bulkJobs: BulkJobsService,
    private readonly templates: MessageTemplatesService,
  ) {}

  @ApiOperation({
    summary: 'Create a bulk job',
    description:
      'Creates a draft bulk send with one message template: the text in messageTemplate, or a saved template by templateId. Add the recipients with POST /gateway/bulk-jobs/{id}/rows, then start it with POST /gateway/bulk-jobs/{id}/start. Nothing is sent or counted against your plan before the start. A draft not started in 24 hours is deleted with its rows.',
  })
  @ApiResponse({
    status: 201,
    description: 'The draft was created.',
    type: CreateBulkJobResponseDTO,
  })
  @ApiResponse({
    status: 400,
    description:
      'messageTemplate is missing, longer than 9,000 bytes or has more than 100 variables, both messageTemplate and templateId were sent ({"message":"Send either message or templateId, not both"}), scheduledAt is not a future ISO 8601 time, strictVariables is not true or false, no enabled device to send from, or sim, simSlotIndex or simSubscriptionId is invalid for the device.',
  })
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @ApiResponse({
    status: 404,
    description:
      'deviceId is not a device on your account, or templateId is not a template on your account ({"message":"Template not found"}).',
  })
  @Post()
  @HttpCode(HttpStatus.CREATED)
  async create(@Request() req, @Body() body: CreateBulkJobInputDTO) {
    const { body: input, templateId } = await this.templates.resolveBulkJob(
      req.user,
      body ?? ({} as CreateBulkJobInputDTO),
    )
    const job = await this.bulkJobs.create(
      req.user,
      input,
      batchRequestDetails(req),
    )
    void this.templates.markUsed(req.user, templateId)
    return job
  }

  @ApiOperation({
    summary: 'Add recipients to a bulk job',
    description:
      'Adds 1 to 5,000 rows to a draft job. Call it up to 1,000 times per job; send large lists in calls of up to 5,000 rows. Each phone number is checked and stored in standard form. A number the job already has is counted in duplicates and not stored again.',
  })
  @ApiParam(JOB_ID_PARAM)
  @ApiResponse({
    status: 200,
    description: 'The rows were checked.',
    type: AddBulkJobRowsResponseDTO,
  })
  @ApiResponse({
    status: 400,
    description:
      'rows is not a list of 1 to 5,000 rows, the vars of a row break the vars rules (the message names the row and column), the job already took 1,000 rows calls, or the job would hold more recipients than one bulk send allows on your plan (at most 100,000).',
  })
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @ApiResponse(NOT_FOUND_RESPONSE)
  @ApiResponse({
    status: 409,
    description:
      'The job was already started or cancelled: {"message":"Job is not a draft"}. Or another rows call for the job is still running: send the rows again when it ends.',
  })
  @Post(':id/rows')
  @HttpCode(HttpStatus.OK)
  async addRows(
    @Request() req,
    @Param('id') id: string,
    @Body() body: AddBulkJobRowsInputDTO,
  ) {
    return this.bulkJobs.addRows(req.user, id, body?.rows)
  }

  @ApiOperation({
    summary: 'Start a bulk job',
    description:
      'Checks your plan limits against the valid rows, then queues the job. The messages are prepared on the server and go to the phone in paced waves, or at scheduledAt. Every valid row counts as one message against your plan, except messages a cancel stops.',
  })
  @ApiParam(JOB_ID_PARAM)
  @ApiResponse({
    status: 202,
    description: 'The job is queued.',
    type: StartBulkJobResponseDTO,
  })
  @ApiResponse({
    status: 400,
    description:
      'The job has no valid rows ({"message":"Job has no valid rows"}), scheduledAt has passed, the device is disabled (enable it and start the job again), the device is no longer on your account (the job then fails), the SIM choice no longer works on the device, or your email is not verified.',
  })
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @ApiResponse({
    status: 403,
    description: 'This account cannot send messages.',
  })
  @ApiResponse(NOT_FOUND_RESPONSE)
  @ApiResponse({
    status: 409,
    description:
      'The job was already started or cancelled ({"message":"Job is not a draft"}), or rows were added while it was starting (start it again). Or your other running or paused bulk sends still have messages to send that leave no room for this one: start it when they end.',
  })
  @ApiResponse({
    status: 429,
    description:
      'Your daily, monthly, or per-batch plan limit does not fit the valid rows. The body says which one. Nothing was sent.',
  })
  @Post(':id/start')
  @HttpCode(HttpStatus.ACCEPTED)
  async start(@Request() req, @Param('id') id: string) {
    return this.bulkJobs.start(req.user, id)
  }

  @ApiOperation({
    summary: 'List bulk jobs',
    description:
      'Your started bulk jobs with live counts, newest first, one page at a time. Drafts are not listed.',
  })
  @ApiQuery({
    name: 'page',
    required: false,
    type: Number,
    description:
      `Page number, from 1. A missing or invalid value means 1. A page after the last one returns an empty data list. A page above ${MAX_LIST_PAGE} is a 400.`,
  })
  @ApiQuery({
    name: 'status',
    required: false,
    enum: ['queued', 'running', 'paused', 'completed', 'cancelled', 'failed'],
    description: 'Only jobs with this status. Any other value is a 400.',
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    type: Number,
    description: `Jobs per page, 1 to ${MAX_LIST_LIMIT}. Default 10. A larger value means ${MAX_LIST_LIMIT}.`,
  })
  @ApiResponse({
    status: 200,
    description: 'One page of jobs, and the paging totals in meta.',
    type: BulkJobListResponseDTO,
  })
  @ApiResponse({
    status: 400,
    description: 'status is not one of the listed values, or page is above the maximum.',
  })
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @Get()
  async list(
    @Request() req,
    @Query('limit') limit?: string,
    @Query('page') page?: string,
    @Query('status') status?: string,
  ) {
    return this.bulkJobs.list(req.user, { limit, page, status })
  }

  @ApiOperation({
    summary: 'Get a bulk job',
    description:
      'One bulk job with live counts, its template and the template variables no row provides.',
  })
  @ApiParam(JOB_ID_PARAM)
  @ApiResponse({
    status: 200,
    description: 'The job.',
    type: BulkJobResponseDTO,
  })
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @ApiResponse(NOT_FOUND_RESPONSE)
  @Get(':id')
  async get(@Request() req, @Param('id') id: string) {
    return this.bulkJobs.get(req.user, id)
  }

  @ApiOperation({
    summary: 'Pause a bulk job',
    description:
      'Stops new waves from going to the phone. Messages already handed to the phone still send. Pausing a paused job changes nothing.',
  })
  @ApiParam(JOB_ID_PARAM)
  @ApiResponse({
    status: 200,
    description: 'The job is paused.',
    type: BulkJobResponseDTO,
  })
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @ApiResponse(NOT_FOUND_RESPONSE)
  @ApiResponse({
    status: 409,
    description:
      'The job is finished ({"message":"Job is already finished"}) or still a draft ({"message":"Job has not started"}).',
  })
  @Post(':id/pause')
  @HttpCode(HttpStatus.OK)
  async pause(@Request() req, @Param('id') id: string) {
    return this.bulkJobs.pause(req.user, id)
  }

  @ApiOperation({
    summary: 'Resume a bulk job',
    description:
      'Sends the waves of a paused job again. Waves keep their spacing: each one moves back by the time the job was paused.',
  })
  @ApiParam(JOB_ID_PARAM)
  @ApiResponse({
    status: 200,
    description: 'The job is running again.',
    type: BulkJobResponseDTO,
  })
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @ApiResponse(NOT_FOUND_RESPONSE)
  @ApiResponse({
    status: 409,
    description:
      'The job is finished ({"message":"Job is already finished"}) or not paused ({"message":"Job is not paused"}).',
  })
  @Post(':id/resume')
  @HttpCode(HttpStatus.OK)
  async resume(@Request() req, @Param('id') id: string) {
    return this.bulkJobs.resume(req.user, id)
  }

  @ApiOperation({
    summary: 'Cancel a bulk job',
    description:
      'Marks every message not yet handed to the phone as cancelled. Cancelled messages are not sent and do not count against your plan, and they send no webhook. Messages already handed to the phone are not changed. A draft can be cancelled too.',
  })
  @ApiParam(JOB_ID_PARAM)
  @ApiResponse({
    status: 200,
    description: 'The job is cancelled.',
    type: BulkJobResponseDTO,
  })
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @ApiResponse(NOT_FOUND_RESPONSE)
  @ApiResponse(FINISHED_RESPONSE)
  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  async cancel(@Request() req, @Param('id') id: string) {
    return this.bulkJobs.cancel(req.user, id)
  }
}
