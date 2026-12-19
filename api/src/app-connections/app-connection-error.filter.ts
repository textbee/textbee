import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common'
import { STATUS_CODES } from 'http'

// The MCP server and the page read the error field as a fixed code
const CODES: Record<number, string> = {
  400: 'invalid_request',
  401: 'unauthorized',
  403: 'forbidden',
  404: 'not_found',
  409: 'conflict',
  410: 'gone',
  429: 'too_many_requests',
  503: 'unavailable',
}

/**
 * Every answer of the app connection routes, errors too, carries
 * Cache-Control: no-store. Error bodies keep their error code; any other
 * error gets the code of its status.
 */
@Catch()
export class AppConnectionErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger(AppConnectionErrorFilter.name)

  catch(exception: unknown, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse()
    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR
    if (!(exception instanceof HttpException)) {
      this.logger.error(
        `app connection request failed: ${(exception as any)?.message ?? exception}`,
      )
    }
    const raw =
      exception instanceof HttpException ? exception.getResponse() : undefined
    const body: Record<string, unknown> =
      raw && typeof raw === 'object'
        ? { ...(raw as Record<string, unknown>) }
        : {}
    // A status name such as "Bad Request" is not a code
    if (
      typeof body.error !== 'string' ||
      body.error === '' ||
      body.error === STATUS_CODES[status]
    ) {
      body.error = CODES[status] ?? 'server_error'
    }
    // Nest's own fields would only repeat the status
    delete body.statusCode
    delete body.message
    response.setHeader('Cache-Control', 'no-store')
    response.status(status).json(body)
  }
}
