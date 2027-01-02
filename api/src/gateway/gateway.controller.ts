import {
  Body,
  Controller,
  Headers,
  Param,
  Patch,
  Post,
  UseGuards,
  Request,
  Get,
  Delete,
  HttpCode,
  HttpStatus,
  UseInterceptors,
} from '@nestjs/common'
import {
  ApiBearerAuth,
  ApiExtraModels,
  ApiHeader,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger'
import { Throttle } from '@nestjs/throttler'
import { AuthGuard } from '../auth/guards/auth.guard'
import {
  CursorPaginationMetaDTO,
  DeviceListResponseDTO,
  DeviceResponseDTO,
  GatewayStatsResponseDTO,
  MessageListResponseDTO,
  MessagePageMetaDTO,
  ReceivedSMSDTO,
  RegisterDeviceInputDTO,
  UpdateDeviceInputDTO,
  pickDeviceUpdateFields,
  pickDeviceWritableFields,
  RetrieveSMSResponseDTO,
  SendBulkSMSInputDTO,
  SendBulkSMSRequestDTO,
  SendSMSInputDTO,
  SendSMSRequestDTO,
  SendSMSResponseDTO,
  SMSBatchResponseDTO,
  SMSResponseDTO,
  SmsPermissionStatusResponseDTO,
  SuccessResponseDTO,
  UpdateSMSStatusDTO,
  ClaimMessagesInputDTO,
  HeartbeatInputDTO,
  HeartbeatResponseDTO,
  RatingRequestResponseDTO,
  OfflineAlertsInputDTO,
  OfflineAlertsResponseDTO,
} from './gateway.dto'
import { GatewayService } from './gateway.service'
import { MessageTemplatesService } from './templates/message-templates.service'
import { batchRequestDetails } from './batch-request'
import {
  IDEMPOTENCY_KEY_HEADER,
  IDEMPOTENT_REPLAYED_HEADER,
  IdempotencyInterceptor,
} from './idempotency.interceptor'
import { IDEMPOTENCY_KEY_TTL_SECONDS } from './schemas/idempotency-key.schema'
import { CanModifyDevice } from './guards/can-modify-device.guard'
import {
  DeviceRouteThrottleGuard,
  deviceRouteIpLimit,
} from './guards/device-route-throttle.guard'
import { RatingRequestService } from './rating-request'
import { parseMessageQuery } from './message-query'
import { parseLinkHeaders } from '../device-links/device-link-input'
import { DEVICE_LINK_KEY_SOURCE } from '../auth/schemas/api-key.schema'

// The key of a request when it is a live phone sign-in key
const signInKeyOf = (req: any) =>
  req?.apiKey?.source === DEVICE_LINK_KEY_SOURCE && !req.replacedSignInKey
    ? req.apiKey
    : undefined

// The request's key is a sign-in key revoked when another install took the
// device over: always served as a replaced install
const replacedKeyOf = (req: any) => req?.replacedSignInKey === true

const DEVICE_ID_PARAM = {
  name: 'id',
  description: 'Device id, from GET /gateway/devices.',
} as const

// A sign-in key revoked when another install took the device over cannot send
const DEVICE_MOVED_RESPONSE = {
  status: 403,
  description:
    'The device now runs in another install of the app. The key of the replaced install cannot send (code DEVICE_MOVED).',
} as const

const UNAUTHORIZED_RESPONSE = {
  status: 401,
  description: 'Missing, invalid, or revoked API key.',
} as const

const DEVICE_NOT_FOUND_RESPONSE = {
  status: 404,
  description: 'No device with that id on your account.',
} as const

const ACCOUNT_BLOCKED_RESPONSE = {
  status: 403,
  description: 'This account cannot send or receive messages.',
} as const

const INVALID_DEVICE_ID_RESPONSE = {
  status: 400,
  description: 'The device id is not a valid id.',
} as const

const IDEMPOTENCY_KEY_HEADER_DOC = {
  name: IDEMPOTENCY_KEY_HEADER,
  required: false,
  description:
    `Optional. A unique value you choose for this send, 1 to 255 printable ASCII characters with no spaces, for example a UUID. ` +
    `Send the same key when you retry the same request, so a retry after a timeout or a lost response does not send the messages again. ` +
    `For ${IDEMPOTENCY_KEY_TTL_SECONDS / 3600} hours after the first request, a retry with the same key and the same request gets the first answer again, with the ${IDEMPOTENT_REPLAYED_HEADER}: true header, and nothing is sent or counted again. A very large answer is replayed with its summary fields only. ` +
    `A retry while the first request is still running gets 409. The same key with a different request body or route gets 422. ` +
    `When the first request fails before any message went out, the key is freed and a retry is processed as new. When it fails after some messages went out, that error answer is kept and replayed. ` +
    `When keys are temporarily unavailable, a request with a key gets 503 and nothing is sent. Retry shortly with the same key. Send without the header only if you know the first request did not send. ` +
    `A request that stops without any answer, for example when the server restarts, keeps its key until the ${IDEMPOTENCY_KEY_TTL_SECONDS / 3600} hours end, because its messages may already have been sent. A retry with that key gets 409. A send with a new key can send the messages twice.`,
  schema: { type: 'string', minLength: 1, maxLength: 255 },
} as const

const IDEMPOTENT_REPLAYED_RESPONSE_HEADER = {
  [IDEMPOTENT_REPLAYED_HEADER]: {
    description:
      'Present and set to true when this response is a stored answer to an earlier request with the same Idempotency-Key. Nothing was sent again.',
    schema: { type: 'string', example: 'true' },
  },
} as const

// The deprecated device routes refuse the same requests as the current ones.
const DEPRECATED_SEND_BAD_REQUEST_RESPONSE = {
  status: 400,
  description:
    'The device id is not valid, the device is disabled, your email is not verified, the message or recipients are invalid, the message could not be pushed to the phone, or the Idempotency-Key header is not valid.',
} as const

const IDEMPOTENCY_IN_PROGRESS_RESPONSE = {
  status: 409,
  description:
    'An earlier request with this Idempotency-Key is still running, or stopped before it answered. Its messages may have been sent. Wait and retry with the same key within 24 hours of the first request. A retry after that, or a send with a new key, can send the messages twice.',
} as const

const IDEMPOTENCY_UNAVAILABLE_RESPONSE = {
  status: 503,
  description:
    'The request has an Idempotency-Key, but keys are not available right now. Nothing was sent. Retry shortly with the same key. Send without the header only if you know the first request did not send.',
} as const

const IDEMPOTENCY_KEY_REUSED_RESPONSE = {
  status: 422,
  description:
    'This Idempotency-Key was already used with a different request. Use a new key for a new send.',
} as const

// Query params arrive as strings; non-integer or out-of-range values resolve
// to the defaults (page 1, limit 50) and limit is capped at 100.
function parsePagination(query: {
  page?: string
  limit?: string
}): { page: number; limit: number } {
  const page = parseInt(String(query?.page), 10)
  const limit = parseInt(String(query?.limit), 10)
  return {
    page: Number.isInteger(page) && page > 0 ? page : 1,
    limit: Number.isInteger(limit) && limit > 0 ? Math.min(limit, 100) : 50,
  }
}

@ApiTags('gateway')
@ApiBearerAuth()
@ApiSecurity('x-api-key')
@Controller('gateway')
export class GatewayController {
  constructor(
    private readonly gatewayService: GatewayService,
    private readonly templates: MessageTemplatesService,
    private readonly ratingRequestService: RatingRequestService,
  ) {}

  @UseGuards(AuthGuard)
  @ApiOperation({
    summary: 'Get account totals',
    description:
      'Messages sent, messages received, devices, and API keys across your whole account.',
  })
  @ApiResponse({
    status: 200,
    description: 'Account totals.',
    type: GatewayStatsResponseDTO,
  })
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @Get('/stats')
  async getStats(@Request() req) {
    const data = await this.gatewayService.getStatsForUser(req.user)
    return { data }
  }

  @UseGuards(AuthGuard)
  @ApiOperation({
    summary: 'Check whether a missing SMS permission blocks sending',
    description:
      'Reads your latest outgoing message. If it failed with error code PERMISSION_DENIED, the textbee app on that phone lacks the SMS permission (or the Phone permission, for a send from a chosen SIM) and every send from it fails until the permission is granted (source failure). Otherwise, if an enabled phone reported the SMS permission off in a heartbeat within the last 7 days, the result also says the permission is needed, before any send is attempted (source heartbeat). The result clears as soon as a later message is sent or the phone reports the permission granted.',
  })
  @ApiResponse({
    status: 200,
    description: 'Permission status.',
    type: SmsPermissionStatusResponseDTO,
  })
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @Get('/sms-permission-status')
  async getSmsPermissionStatus(@Request() req) {
    const data = await this.gatewayService.getSmsPermissionStatus(req.user)
    return { data }
  }

  @UseGuards(AuthGuard)
  @ApiOperation({
    summary: 'Register a device',
    description:
      'Pairs an Android phone with your account. The textbee app calls this on setup and again whenever the push token changes.',
  })
  @ApiResponse({
    status: 201,
    description: 'The registered device.',
    type: DeviceResponseDTO,
  })
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @Post('/devices')
  async registerDevice(@Body() input: RegisterDeviceInputDTO, @Request() req) {
    const data = await this.gatewayService.registerDevice(
      pickDeviceWritableFields(input),
      req.user,
      req.apiKey?._id,
      parseLinkHeaders(req.headers),
    )
    return { data }
  }

  @UseGuards(AuthGuard)
  @ApiOperation({
    summary: 'List your devices',
    description:
      'Every phone paired with your account. The push token and hardware serial are never returned.',
  })
  @ApiResponse({
    status: 200,
    description: 'Your devices.',
    type: DeviceListResponseDTO,
  })
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @Get('/devices')
  async getDevices(@Request() req) {
    const data = await this.gatewayService.getDevicesForUser(req.user)
    return { data }
  }

  @ApiOperation({
    summary: 'Get a device',
    description:
      'Full state of one device, including its last heartbeat, battery, and SIM list.',
  })
  @ApiParam(DEVICE_ID_PARAM)
  @ApiResponse({
    status: 200,
    description: 'The device.',
    type: DeviceResponseDTO,
  })
  @ApiResponse(INVALID_DEVICE_ID_RESPONSE)
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @ApiResponse(DEVICE_NOT_FOUND_RESPONSE)
  @UseGuards(AuthGuard, CanModifyDevice)
  @Get('/devices/:id')
  async getDevice(@Param('id') deviceId: string) {
    // The reply never holds the push token; deliveryMode is computed from it
    const data = await this.gatewayService.getDeviceById(
      deviceId,
      undefined,
      '-serial',
    )
    return { data }
  }

  @ApiOperation({
    summary: 'Update a device',
    description:
      'Changes device settings such as the name, whether it is enabled, or the phone number labels per SIM. Only writable device fields are applied.',
  })
  @ApiParam(DEVICE_ID_PARAM)
  @ApiResponse({
    status: 200,
    description: 'The updated device.',
    type: DeviceResponseDTO,
  })
  @ApiResponse({
    status: 400,
    description:
      'simNumbers is invalid: a sim outside 1 to 8, a slotIndex outside 0 to 7, sim and slotIndex that name different SIMs, the same SIM twice, or a phone number that is not an optional + followed by 3 to 15 digits.',
  })
  @ApiResponse(INVALID_DEVICE_ID_RESPONSE)
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @ApiResponse(DEVICE_NOT_FOUND_RESPONSE)
  @UseGuards(AuthGuard, CanModifyDevice)
  @Patch('/devices/:id')
  async updateDevice(
    @Param('id') deviceId: string,
    @Body() input: UpdateDeviceInputDTO,
    @Request() req,
  ) {
    const signInKey = signInKeyOf(req)
    const phone = parseLinkHeaders(req.headers)
    const data = await this.gatewayService.updateDevice(
      deviceId,
      pickDeviceUpdateFields(input),
      {
        apiKeyId: signInKey?._id,
        requestKeyId: req.apiKey?._id,
        phone,
        replacedKey: replacedKeyOf(req),
      },
    )
    if (signInKey) {
      await this.gatewayService.completeSignInConnect(deviceId, signInKey, phone)
    }
    return { data }
  }

  @ApiOperation({
    summary: 'Report a device heartbeat',
    description:
      'Called by the textbee app on a schedule to report that the phone is online, refresh its push token, and upload battery, storage, and SIM state.',
  })
  @ApiParam(DEVICE_ID_PARAM)
  @ApiResponse({
    status: 200,
    description: 'Heartbeat accepted.',
    type: HeartbeatResponseDTO,
  })
  @ApiResponse(INVALID_DEVICE_ID_RESPONSE)
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @ApiResponse(DEVICE_NOT_FOUND_RESPONSE)
  @UseGuards(AuthGuard, CanModifyDevice)
  @Post('/devices/:id/heartbeat')
  @HttpCode(HttpStatus.OK)
  async heartbeat(
    @Param('id') deviceId: string,
    @Body() input: HeartbeatInputDTO,
    @Request() req,
  ): Promise<HeartbeatResponseDTO> {
    const data = await this.gatewayService.heartbeat(
      deviceId,
      input,
      req.apiKey?._id,
      parseLinkHeaders(req.headers),
      !!signInKeyOf(req),
      replacedKeyOf(req),
    )
    return data
  }

  @ApiOperation({
    summary: 'Ask if the app may request a rating',
    description:
      'Called by the textbee app from Google Play when it is opened. The reply says whether to open the Google Play rating card now. A yes is recorded, and the same user is not asked again for some time.',
  })
  @ApiParam(DEVICE_ID_PARAM)
  @ApiResponse({ status: 200, description: 'The answer.', type: RatingRequestResponseDTO })
  @ApiResponse(INVALID_DEVICE_ID_RESPONSE)
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @ApiResponse(DEVICE_NOT_FOUND_RESPONSE)
  @UseGuards(AuthGuard, CanModifyDevice)
  @Post('/devices/:id/rating-request')
  @HttpCode(HttpStatus.OK)
  async ratingRequest(
    @Param('id') deviceId: string,
    @Request() req,
  ): Promise<RatingRequestResponseDTO> {
    const ask = await this.ratingRequestService.mayAsk(
      deviceId,
      parseLinkHeaders(req?.headers),
      !!signInKeyOf(req),
    )
    return { data: { ask } }
  }

  @ApiOperation({
    summary: 'Disconnect a device',
    description:
      'Called by the textbee app when the user disconnects the device. The device is turned off, loses its push address, and its waiting messages fail. A call from an app install that no longer owns the device changes nothing on the device. A sign-in key is revoked.',
  })
  @ApiParam(DEVICE_ID_PARAM)
  @ApiResponse({ status: 200, description: 'The device is disconnected.' })
  @ApiResponse(INVALID_DEVICE_ID_RESPONSE)
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @ApiResponse(DEVICE_NOT_FOUND_RESPONSE)
  @UseGuards(AuthGuard, CanModifyDevice)
  @Post('/devices/:id/disconnect')
  @HttpCode(HttpStatus.OK)
  async disconnectDevice(@Param('id') deviceId: string, @Request() req) {
    const data = await this.gatewayService.disconnectDevice(
      deviceId,
      req.apiKey,
      parseLinkHeaders(req.headers),
      replacedKeyOf(req),
    )
    return { data }
  }

  @ApiOperation({
    summary: 'Delete a device',
    description:
      'Unpairs the phone. Message history is kept, and the app has to pair again to send from this phone.',
  })
  @ApiParam(DEVICE_ID_PARAM)
  @ApiResponse({
    status: 200,
    description: 'The device was deleted.',
    type: SuccessResponseDTO,
  })
  @ApiResponse(INVALID_DEVICE_ID_RESPONSE)
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @ApiResponse(DEVICE_NOT_FOUND_RESPONSE)
  @UseGuards(AuthGuard, CanModifyDevice)
  @Delete('/devices/:id')
  async deleteDevice(@Param('id') deviceId: string) {
    const data = await this.gatewayService.deleteDevice(deviceId)
    return { data }
  }

  @ApiOperation({
    summary: 'Change the offline alerts of a device',
    description:
      'textbee tells you when this device stops reporting, by email, on the dashboard and through webhooks that subscribe to DEVICE_OFFLINE. Alerts are on for every device until you turn them off here. Turning them off also closes the alert that is open now. Set afterMinutes to get the alert sooner or later than the default.',
  })
  @ApiParam(DEVICE_ID_PARAM)
  @ApiResponse({
    status: 200,
    description: 'The change is stored.',
    type: OfflineAlertsResponseDTO,
  })
  @ApiResponse({
    status: 400,
    description:
      'enabled is not true or false, afterMinutes is not a whole number from 60 to 2880 or null, or the body has neither.',
  })
  @ApiResponse(INVALID_DEVICE_ID_RESPONSE)
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @ApiResponse(DEVICE_NOT_FOUND_RESPONSE)
  @UseGuards(AuthGuard, CanModifyDevice)
  @Patch('/devices/:id/offline-alerts')
  async setOfflineAlerts(
    @Param('id') deviceId: string,
    @Body() input: OfflineAlertsInputDTO,
  ) {
    const data = await this.gatewayService.setOfflineAlerts(
      deviceId,
      input ?? {},
    )
    return { data }
  }

  @ApiOperation({
    summary: 'Set the default sending device',
    description:
      'Sends that omit deviceId go out from this device. Any other device loses the flag.',
  })
  @ApiParam(DEVICE_ID_PARAM)
  @ApiResponse({
    status: 200,
    description: 'The device is now the default.',
    type: DeviceResponseDTO,
  })
  @ApiResponse(INVALID_DEVICE_ID_RESPONSE)
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @ApiResponse(DEVICE_NOT_FOUND_RESPONSE)
  @UseGuards(AuthGuard, CanModifyDevice)
  @Post('/devices/:id/set-default')
  @HttpCode(HttpStatus.OK)
  async setDefaultDevice(@Param('id') deviceId: string) {
    const data = await this.gatewayService.setDefaultDevice(deviceId)
    return { data }
  }

  @ApiOperation({
    summary: 'Send an SMS',
    description:
      'Sends one message to one or more recipients from a phone on your account. deviceId is optional: without it textbee uses your default device, otherwise the enabled device with the most recent heartbeat. Every recipient counts as one message against your plan. Send the text in message, or send templateId and variables to use a saved template: textbee fills in the template before any other check, so the size and plan checks see the final text.',
  })
  @ApiResponse({
    status: 200,
    description:
      'The send was accepted. Use smsBatchId to follow delivery. Acceptance is not delivery: the phone still has to be online.',
    type: SendSMSResponseDTO,
    headers: IDEMPOTENT_REPLAYED_RESPONSE_HEADER,
  })
  @ApiResponse({
    status: 400,
    description:
      'No enabled device to send from, the device is disabled, your email is not verified, the message is longer than 9000 bytes, sim, simSlotIndex or simSubscriptionId is invalid, sim and simSlotIndex name different SIMs or the textbee app on the device cannot send from that SIM, the message could not be pushed to the phone, the Idempotency-Key header is not valid, both message and templateId were sent ({"message":"Send either message or templateId, not both"}), or variables is not an object of text values, holds more than 100 values, holds a value over 9000 characters, or fills the template past 9000 bytes, strictVariables is sent with templateId and is not true or false, or strictVariables is true and a variable without a default has no value ({"message":"strictVariables is on and these template variables have no value: name"}).',
  })
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @ApiResponse(ACCOUNT_BLOCKED_RESPONSE)
  @ApiResponse({
    status: 404,
    description:
      'templateId is not a template on your account: {"message":"Template not found"}.',
  })
  @ApiResponse({
    status: 429,
    description:
      'Your daily, monthly, or per-batch plan limit is used up. The body says which one.',
  })
  @ApiResponse(IDEMPOTENCY_IN_PROGRESS_RESPONSE)
  @ApiResponse(IDEMPOTENCY_KEY_REUSED_RESPONSE)
  @ApiResponse(IDEMPOTENCY_UNAVAILABLE_RESPONSE)
  @ApiHeader(IDEMPOTENCY_KEY_HEADER_DOC)
  @UseGuards(AuthGuard)
  @UseInterceptors(IdempotencyInterceptor)
  @Post('/send-sms')
  @HttpCode(HttpStatus.OK)
  async sendSMSDeviceless(@Request() req, @Body() body: SendSMSRequestDTO) {
    // The template text is filled in first, so every send check sees it
    const { body: smsData, templateId } = await this.templates.resolveSend(
      req.user,
      body ?? ({} as SendSMSRequestDTO),
    )
    const device = await this.gatewayService.resolveSenderDevice(
      req.user,
      smsData.deviceId,
    )
    const data = await this.gatewayService.sendSMS(
      device._id.toString(),
      smsData as SendSMSInputDTO,
      batchRequestDetails(req),
    )
    void this.templates.markUsed(req.user, templateId)
    return { data }
  }

  @ApiOperation({
    summary: 'Send several SMS in one call',
    description:
      'Sends a batch where every entry has its own text and recipients. deviceId is optional and resolves the same way as POST /gateway/send-sms.',
  })
  @ApiResponse({
    status: 200,
    description: 'The batch was accepted.',
    type: SendSMSResponseDTO,
    headers: IDEMPOTENT_REPLAYED_RESPONSE_HEADER,
  })
  @ApiResponse({
    status: 400,
    description:
      'No enabled device to send from, the device is disabled, your email is not verified, a message is longer than 9000 bytes, a sim, simSlotIndex or simSubscriptionId is invalid, sim and simSlotIndex name different SIMs or the textbee app on the device cannot send from that SIM, the batch could not be pushed to the phone, or the Idempotency-Key header is not valid. Nothing in the batch is sent when one entry is refused, and the error names that entry when its message is too long.',
  })
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @ApiResponse(ACCOUNT_BLOCKED_RESPONSE)
  @ApiResponse({
    status: 429,
    description:
      'Your daily, monthly, or per-batch plan limit is used up. The body says which one.',
  })
  @ApiResponse(IDEMPOTENCY_IN_PROGRESS_RESPONSE)
  @ApiResponse(IDEMPOTENCY_KEY_REUSED_RESPONSE)
  @ApiResponse(IDEMPOTENCY_UNAVAILABLE_RESPONSE)
  @ApiHeader(IDEMPOTENCY_KEY_HEADER_DOC)
  @UseGuards(AuthGuard)
  @UseInterceptors(IdempotencyInterceptor)
  @Post('/send-bulk-sms')
  @HttpCode(HttpStatus.OK)
  async sendBulkSMSDeviceless(
    @Request() req,
    @Body() body: SendBulkSMSRequestDTO,
  ) {
    const device = await this.gatewayService.resolveSenderDevice(
      req.user,
      body.deviceId,
    )
    const data = await this.gatewayService.sendBulkSMS(
      device._id.toString(),
      body,
      batchRequestDetails(req),
    )
    return { data }
  }

  @ApiOperation({
    summary: 'Send an SMS from a named device',
    description:
      'Use POST /gateway/send-sms with an optional deviceId in the body instead. Kept so existing integrations keep working.',
    deprecated: true,
  })
  @ApiParam(DEVICE_ID_PARAM)
  @ApiResponse({
    status: 201,
    description: 'The send was accepted.',
    type: SendSMSResponseDTO,
    headers: IDEMPOTENT_REPLAYED_RESPONSE_HEADER,
  })
  @ApiResponse(DEPRECATED_SEND_BAD_REQUEST_RESPONSE)
  @ApiResponse(IDEMPOTENCY_IN_PROGRESS_RESPONSE)
  @ApiResponse(IDEMPOTENCY_KEY_REUSED_RESPONSE)
  @ApiResponse(IDEMPOTENCY_UNAVAILABLE_RESPONSE)
  @ApiHeader(IDEMPOTENCY_KEY_HEADER_DOC)
  @ApiResponse(DEVICE_MOVED_RESPONSE)
  @UseGuards(AuthGuard, CanModifyDevice)
  @UseInterceptors(IdempotencyInterceptor)
  // deprecate sendSMS route in favor of send-sms, but allow both to prevent breaking changes
  @Post(['/devices/:id/sendSMS', '/devices/:id/send-sms'])
  async sendSMS(
    @Param('id') deviceId: string,
    @Body() smsData: SendSMSInputDTO,
    @Request() req,
  ) {
    const data = await this.gatewayService.sendSMS(
      deviceId,
      smsData,
      batchRequestDetails(req),
    )
    return { data }
  }

  @ApiOperation({
    summary: 'Send several SMS from a named device',
    description:
      'Use POST /gateway/send-bulk-sms with an optional deviceId in the body instead. Kept so existing integrations keep working.',
    deprecated: true,
  })
  @ApiParam(DEVICE_ID_PARAM)
  @ApiResponse({
    status: 201,
    description: 'The batch was accepted.',
    type: SendSMSResponseDTO,
    headers: IDEMPOTENT_REPLAYED_RESPONSE_HEADER,
  })
  @ApiResponse(DEPRECATED_SEND_BAD_REQUEST_RESPONSE)
  @ApiResponse(IDEMPOTENCY_IN_PROGRESS_RESPONSE)
  @ApiResponse(IDEMPOTENCY_KEY_REUSED_RESPONSE)
  @ApiResponse(IDEMPOTENCY_UNAVAILABLE_RESPONSE)
  @ApiHeader(IDEMPOTENCY_KEY_HEADER_DOC)
  @ApiResponse(DEVICE_MOVED_RESPONSE)
  @UseGuards(AuthGuard, CanModifyDevice)
  @UseInterceptors(IdempotencyInterceptor)
  @Post(['/devices/:id/send-bulk-sms'])
  async sendBulkSMS(
    @Param('id') deviceId: string,
    @Body() body: SendBulkSMSInputDTO,
    @Request() req,
  ) {
    const data = await this.gatewayService.sendBulkSMS(
      deviceId,
      body,
      batchRequestDetails(req),
    )
    return { data }
  }


  @ApiOperation({
    summary: 'Report an incoming SMS',
    description:
      'Called by the textbee app when the phone receives a message. This is how received message history and MESSAGE_RECEIVED webhooks get their data. ' +
      'A message with no text or no sender returns 200 with data.ignored set to true and is not stored. A missing or non-string message returns 400. ' +
      'A message is stored even when the account is over its plan limit, with overLimit set to true. ' +
      'A message uploaded more than 24 hours after receivedAt is stored with createdAt set to receivedAt and the upload time in originalCreatedAt. ' +
      'MESSAGE_RECEIVED webhooks are not sent for a message uploaded more than 48 hours after receivedAt.',
  })
  @ApiParam(DEVICE_ID_PARAM)
  @ApiResponse({
    status: 200,
    description:
      'The message was stored, or acknowledged and ignored when it has no text or no sender.',
  })
  @ApiResponse(INVALID_DEVICE_ID_RESPONSE)
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @ApiResponse(ACCOUNT_BLOCKED_RESPONSE)
  @ApiResponse(DEVICE_NOT_FOUND_RESPONSE)
  @HttpCode(HttpStatus.OK)
  @Post('/devices/:id/receive-sms')
  @UseGuards(AuthGuard, CanModifyDevice, DeviceRouteThrottleGuard)
  @Throttle({ default: { limit: deviceRouteIpLimit } })
  async receiveSMS(
    @Param('id') deviceId: string,
    @Body() dto: ReceivedSMSDTO,
    @Request() req,
    @Headers('x-sdk-client') sdkClient?: string,
  ) {
    const data = await this.gatewayService.receiveSMS(
      deviceId,
      dto,
      sdkClient,
      parseLinkHeaders(req?.headers),
      !!signInKeyOf(req),
      replacedKeyOf(req),
    )
    return { data }
  }

  @ApiOperation({
    summary: 'Report an incoming SMS, legacy path',
    description:
      'Use POST /gateway/devices/{id}/receive-sms instead. Kept for older builds of the Android app.',
    deprecated: true,
  })
  @ApiParam(DEVICE_ID_PARAM)
  @ApiResponse({
    status: 200,
    description:
      'The message was stored, or acknowledged and ignored when it has no text or no sender.',
  })
  @HttpCode(HttpStatus.OK)
  // Legacy alias for very old builds: plain per-IP limit and no device guard, on purpose
  @Post('/devices/:id/receiveSMS')
  @UseGuards(AuthGuard, CanModifyDevice)
  async receiveSMSLegacy(
    @Param('id') deviceId: string,
    @Body() dto: ReceivedSMSDTO,
    @Request() req,
    @Headers('x-sdk-client') sdkClient?: string,
  ) {
    return await this.receiveSMS(deviceId, dto, req, sdkClient)
  }

  @ApiOperation({
    summary: 'List messages',
    description:
      'Sent and received messages across your whole account, newest first, with delivery status on each. ' +
      'Filter by device, direction, status, text, and time range. ' +
      'Two pagination modes: page numbers for browsing, or cursor for polling. ' +
      'To poll for new messages: request order=asc with a from timestamp, follow nextCursor until hasMore is false, then resume from the last nextCursor on the next poll. ' +
      'Time filters apply to createdAt (when the platform stored the message). For received messages this is upload time, which can lag receivedAt if the device was offline. ' +
      'A received message uploaded more than 24 hours after receivedAt is stored with createdAt set to receivedAt and the upload time in originalCreatedAt, so a poll that has already moved past receivedAt does not return it.',
  })
  @ApiExtraModels(MessagePageMetaDTO, CursorPaginationMetaDTO)
  @ApiResponse({
    status: 200,
    description: 'A page of messages.',
    type: MessageListResponseDTO,
  })
  @ApiResponse({
    status: 400,
    description:
      'Invalid deviceIds, smsBatchId, direction, status, contact, from, to, order, or cursor value. Unknown filter values fail rather than silently applying no filter.',
  })
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @ApiResponse({
    status: 404,
    description: 'A deviceIds entry or the smsBatchId is not on your account.',
  })
  @ApiQuery({
    name: 'deviceIds',
    required: false,
    type: String,
    description:
      'Comma-separated device ids to include, from GET /gateway/devices. Default: all devices on the account. Messages from deleted devices are never included.',
  })
  @ApiQuery({
    name: 'direction',
    required: false,
    type: String,
    enum: ['all', 'sent', 'received'],
    description:
      'Direction to return. Default all. Matches the lowercase direction field on each message. Not the same as status: direction=sent means outbound, status=sent means the device dispatched it.',
  })
  @ApiQuery({
    name: 'type',
    required: false,
    deprecated: true,
    type: String,
    enum: ['all', 'sent', 'received'],
    description: 'Deprecated alias of direction. Still works; prefer direction.',
  })
  @ApiQuery({
    name: 'smsBatchId',
    required: false,
    type: String,
    description:
      'Only messages from this batch, using the smsBatchId returned by a send. Combine with status=failed to list the recipients of a batch that failed.',
  })
  @ApiQuery({
    name: 'status',
    required: false,
    type: String,
    enum: ['pending', 'dispatched', 'sent', 'delivered', 'failed', 'unknown', 'received', 'cancelled'],
    description:
      'Delivery state to return. Combine with direction: direction=sent&status=failed lists sends that failed.',
  })
  @ApiQuery({
    name: 'search',
    required: false,
    type: String,
    description:
      'Match against the message text and the other party number. Encrypted messages cannot be searched.',
  })
  @ApiQuery({
    name: 'contact',
    required: false,
    type: String,
    description:
      'Only messages with this person, sent and received. A phone number in any common form (5555550123, +15555550123, 0015555550123) or a sender name. Local numbers are read with the country of each SIM on your devices. Matches the contactNumber field, so messages stored before contactNumber existed are not returned. Maximum 320 characters.',
    example: '+15555550123',
  })
  @ApiQuery({
    name: 'from',
    required: false,
    type: String,
    description:
      'Inclusive lower bound on createdAt, which for a received message uploaded more than 24 hours late equals receivedAt. ISO-8601 with an explicit timezone (2026-08-01T00:00:00Z or +03:00 form), or a date (2026-08-01, read as UTC midnight). A datetime without a timezone is rejected.',
  })
  @ApiQuery({
    name: 'to',
    required: false,
    type: String,
    description:
      'Exclusive upper bound on createdAt, same formats as from. Exclusive so consecutive windows never double-count a boundary message.',
  })
  @ApiQuery({
    name: 'order',
    required: false,
    type: String,
    enum: ['desc', 'asc'],
    description: 'desc (default) for newest first; asc to walk forward in time when polling.',
  })
  @ApiQuery({
    name: 'page',
    required: false,
    schema: { type: 'integer', minimum: 1, default: 1 },
    description: 'Page to return. Default 1. Mutually exclusive with cursor.',
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 },
    description: 'Messages per page. Default 50, maximum 100.',
  })
  @ApiQuery({
    name: 'cursor',
    required: false,
    type: String,
    description:
      'Opaque position from a previous response nextCursor. Returns the page after that position and switches meta to nextCursor/hasMore without a total count.',
  })
  @UseGuards(AuthGuard)
  @Get('/messages')
  async getAccountMessages(@Request() req): Promise<MessageListResponseDTO> {
    const filters = parseMessageQuery(req.query)
    const { page, limit } = parsePagination(req.query)
    return await this.gatewayService.getMessagesForUser(req.user, filters, page, limit)
  }

  @ApiOperation({
    summary: 'List received messages for one device',
    description:
      'Messages this device received, newest first. Prefer GET /gateway/messages, which covers the whole account and both directions.',
    deprecated: true,
  })
  @ApiParam(DEVICE_ID_PARAM)
  @ApiResponse({
    status: 200,
    description: 'A page of received messages.',
    type: RetrieveSMSResponseDTO,
  })
  @ApiResponse(INVALID_DEVICE_ID_RESPONSE)
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @ApiResponse(DEVICE_NOT_FOUND_RESPONSE)
  @ApiQuery({
    name: 'page',
    required: false,
    schema: { type: 'integer', minimum: 1, default: 1 },
    description: 'Page to return. Default 1.',
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 },
    description: 'Messages per page. Default 50, maximum 100.',
  })
  @UseGuards(AuthGuard, CanModifyDevice)
  @Get('/devices/:id/get-received-sms')
  async getReceivedSMS(
    @Param('id') deviceId: string,
    @Request() req,
  ): Promise<RetrieveSMSResponseDTO> {
    // Malformed or out-of-range values fall back to defaults instead of
    // erroring, so existing callers keep working.
    const { page, limit } = parsePagination(req.query)

    const result = await this.gatewayService.getReceivedSMS(deviceId, page, limit)
    return result;
  }

  @ApiOperation({
    summary: 'List received messages, legacy path',
    description:
      'Use GET /gateway/messages with direction=received instead. Kept so existing integrations keep working.',
    deprecated: true,
  })
  @ApiParam(DEVICE_ID_PARAM)
  @ApiResponse({
    status: 200,
    description: 'A page of received messages.',
    type: RetrieveSMSResponseDTO,
  })
  @ApiQuery({
    name: 'page',
    required: false,
    schema: { type: 'integer', minimum: 1, default: 1 },
    description: 'Page to return. Default 1.',
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 },
    description: 'Messages per page. Default 50, maximum 100.',
  })
  @UseGuards(AuthGuard, CanModifyDevice)
  // legacy alias kept for older app versions and integrations
  @Get('/devices/:id/getReceivedSMS')
  async getReceivedSMSLegacy(
    @Param('id') deviceId: string,
    @Request() req,
  ): Promise<RetrieveSMSResponseDTO> {
    return await this.getReceivedSMS(deviceId, req)
  }

  @ApiOperation({
    summary: 'List message history for one device',
    description:
      'Use GET /gateway/messages with deviceIds instead: it covers the whole account, adds time-range and status filters, and supports cursor polling. Kept so existing integrations keep working.',
    deprecated: true,
  })
  @ApiParam(DEVICE_ID_PARAM)
  @ApiResponse({
    status: 200,
    description: 'A page of messages.',
    type: RetrieveSMSResponseDTO,
  })
  @ApiResponse(INVALID_DEVICE_ID_RESPONSE)
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @ApiResponse(DEVICE_NOT_FOUND_RESPONSE)
  @ApiQuery({
    name: 'page',
    required: false,
    schema: { type: 'integer', minimum: 1, default: 1 },
    description: 'Page to return. Default 1.',
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    schema: { type: 'integer', minimum: 1, maximum: 100, default: 50 },
    description: 'Messages per page. Default 50, maximum 100.',
  })
  @ApiQuery({
    name: 'type',
    required: false,
    type: String,
    enum: ['all', 'sent', 'received'],
    description:
      'Direction to return, lowercase. Default all. Note the asymmetry: this filter is lowercase while the type field on each message comes back uppercase, and an unrecognised value such as SENT applies no filter at all rather than failing.',
  })
  @ApiQuery({
    name: 'search',
    required: false,
    type: String,
    description:
      'Match against the message text and the other party number. Encrypted messages cannot be searched.',
  })
  @UseGuards(AuthGuard, CanModifyDevice)
  @Get('/devices/:id/messages')
  async getMessages(
    @Param('id') deviceId: string,
    @Request() req,
  ): Promise<RetrieveSMSResponseDTO> {
    const { page, limit } = parsePagination(req.query)
    // The install that lost the device by a takeover sees no messages
    if (replacedKeyOf(req)) {
      return { meta: { page, limit, total: 0, totalPages: 0 }, data: [] }
    }
    const type = req.query.type || '';
    const search = req.query.search || '';

    const result = await this.gatewayService.getMessages(deviceId, type, page, limit, search);
    return result;
  }

  @ApiOperation({
    summary: 'Claim messages a push may have missed',
    description:
      'Called by the textbee app when a heartbeat reports pending messages. Returns outbound messages still waiting after 30 minutes, at most 25, and marks each as dispatched again. Not more than once per 5 minutes per device.',
  })
  @ApiParam(DEVICE_ID_PARAM)
  @ApiResponse({ status: 200, description: 'Messages for the app to send.' })
  @ApiResponse(INVALID_DEVICE_ID_RESPONSE)
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @ApiResponse(DEVICE_NOT_FOUND_RESPONSE)
  @ApiResponse({ status: 403, description: 'The app version is too old to recover messages, or message recovery is switched off.' })
  @ApiResponse({ status: 429, description: 'Polled again within the cooldown.' })
  @UseGuards(AuthGuard, CanModifyDevice)
  @Get('/devices/:id/messages/pending')
  async claimPendingMessages(@Param('id') deviceId: string, @Request() req) {
    const data = await this.gatewayService.claimPendingMessages(
      deviceId,
      parseLinkHeaders(req?.headers),
      !!signInKeyOf(req),
      replacedKeyOf(req),
    )
    return { data }
  }

  @ApiOperation({
    summary: 'Claim waiting messages',
    description:
      'Called by the textbee app. Returns outbound messages that wait for this phone, at most 25, and marks each as dispatched. The reply says whether more are waiting and how long to wait before the next call.',
  })
  @ApiParam(DEVICE_ID_PARAM)
  @ApiResponse({ status: 200, description: 'Messages for the app to send.' })
  @ApiResponse(INVALID_DEVICE_ID_RESPONSE)
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @ApiResponse(DEVICE_NOT_FOUND_RESPONSE)
  @ApiResponse({ status: 403, description: 'The app version cannot claim messages, or claiming is switched off.' })
  @ApiResponse({ status: 429, description: 'Called again within the cooldown.' })
  @UseGuards(AuthGuard, CanModifyDevice)
  @HttpCode(HttpStatus.OK)
  @Post('/devices/:id/messages/claim')
  async claimMessages(
    @Param('id') deviceId: string,
    @Body() input: ClaimMessagesInputDTO,
    @Request() req,
  ) {
    return this.gatewayService.claimMessages(
      deviceId,
      input,
      parseLinkHeaders(req?.headers),
      !!signInKeyOf(req),
      replacedKeyOf(req),
    )
  }

  @ApiOperation({
    summary: 'Update the delivery status of an SMS',
    description:
      'Called by the textbee app once the carrier reports the outcome. This is what moves a message from sent to delivered or failed.',
  })
  @ApiParam(DEVICE_ID_PARAM)
  @ApiResponse({ status: 200, description: 'The status was recorded.' })
  @ApiResponse(INVALID_DEVICE_ID_RESPONSE)
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @ApiResponse(DEVICE_NOT_FOUND_RESPONSE)
  @UseGuards(AuthGuard, CanModifyDevice, DeviceRouteThrottleGuard)
  @Throttle({ default: { limit: deviceRouteIpLimit } })
  @HttpCode(HttpStatus.OK)
  @Patch('/devices/:id/sms-status')
  async updateSMSStatus(
    @Param('id') deviceId: string,
    @Body() dto: UpdateSMSStatusDTO,
    @Headers('x-sdk-client') sdkClient?: string,
    @Request() req?: any,
  ) {
    const data = await this.gatewayService.updateSMSStatus(
      deviceId,
      dto,
      sdkClient,
      // Its own revoke time bounds the messages it may still report
      replacedKeyOf(req) ? { revokedAt: req.apiKey?.revokedAt } : undefined,
    );
    return { data };
  }

  @ApiOperation({
    summary: 'Get one message',
    description:
      'A single sent or received message with its delivery timestamps. Use it to check the outcome of one recipient.',
  })
  @ApiParam(DEVICE_ID_PARAM)
  @ApiParam({
    name: 'smsId',
    description: 'Message id, from the message history response.',
  })
  @ApiResponse({
    status: 200,
    description: 'The message.',
    type: SMSResponseDTO,
  })
  @ApiResponse(INVALID_DEVICE_ID_RESPONSE)
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @ApiResponse({
    status: 404,
    description: 'No such message on this device.',
  })
  @UseGuards(AuthGuard, CanModifyDevice)
  @Get('/devices/:id/sms/:smsId')
  async getSMSById(
    @Param('id') deviceId: string,
    @Param('smsId') smsId: string,
  ) {
    const data = await this.gatewayService.getSMSById(deviceId, smsId);
    return { data };
  }

  @ApiOperation({
    summary: 'Get a send batch',
    description:
      'The batch returned by a send, plus one message per recipient. The batch status and counts are calculated from the messages, so they follow each status report from the phone. Poll this to see how a send is progressing.',
  })
  @ApiParam(DEVICE_ID_PARAM)
  @ApiParam({
    name: 'smsBatchId',
    description: 'Batch id, returned as smsBatchId by the send endpoints.',
  })
  @ApiResponse({
    status: 200,
    description: 'The batch and its messages.',
    type: SMSBatchResponseDTO,
  })
  @ApiResponse(INVALID_DEVICE_ID_RESPONSE)
  @ApiResponse(UNAUTHORIZED_RESPONSE)
  @ApiResponse({
    status: 404,
    description: 'No such batch on this device.',
  })
  @UseGuards(AuthGuard, CanModifyDevice)
  @Get('/devices/:id/sms-batch/:smsBatchId')
  async getSmsBatchById(
    @Param('id') deviceId: string,
    @Param('smsBatchId') smsBatchId: string,
  ) {
    const data = await this.gatewayService.getSmsBatchById(
      deviceId,
      smsBatchId,
    );
    return { data };
  }
}
