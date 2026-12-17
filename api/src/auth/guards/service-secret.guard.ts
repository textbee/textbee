import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common'
import {
  SERVICE_SECRET_HEADER,
  appConnectionsServiceSecret,
  serviceSecretMatches,
} from '../service-secret'

/**
 * Lets through only the services of textbee, such as the hosted MCP server, by
 * their shared secret. Without a secret in the env the routes answer 503: that
 * is the off switch of app connections.
 */
@Injectable()
export class ServiceSecretGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    if (!appConnectionsServiceSecret()) {
      throw new HttpException(
        { error: 'app_connections_off' },
        HttpStatus.SERVICE_UNAVAILABLE,
      )
    }
    const request = context.switchToHttp().getRequest()
    if (!serviceSecretMatches(request.headers?.[SERVICE_SECRET_HEADER])) {
      throw new HttpException(
        { error: 'unauthorized' },
        HttpStatus.UNAUTHORIZED,
      )
    }
    return true
  }
}
