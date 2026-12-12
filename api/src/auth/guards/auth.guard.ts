import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { UsersService } from '../../users/users.service'
import { AuthService } from '../auth.service'
import { assertKeyScope } from '../key-scope'

@Injectable()
// Guard for authenticating users by either jwt token or api key
export class AuthGuard implements CanActivate {
  constructor(
    private jwtService: JwtService,
    private usersService: UsersService,
    private authService: AuthService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest()
    let userId
    const apiKeyString = request.headers['x-api-key'] || request.query.apiKey
    if (request.headers.authorization?.startsWith('Bearer ')) {
      const bearerToken = request.headers.authorization.split(' ')[1]
      try {
        const payload = this.jwtService.verify(bearerToken)
        userId = payload.sub
      } catch (e) {
        throw new HttpException(
          { error: 'Unauthorized', code: 'AUTH_INVALID' },
          HttpStatus.UNAUTHORIZED,
        )
      }
    } else if (apiKeyString) {
      const apiKey = await this.authService.verifyApiKey(apiKeyString)

      if (apiKey) {
        assertKeyScope(request, apiKey)
        userId = apiKey.user
        request.apiKey = apiKey
      }
    }

    if (userId) {
      // The waiver is for who-am-i. The user schema keeps it out of every reply.
      const user = await this.usersService.findOne(
        { _id: userId },
        '+emailVerificationWaivedAt',
      )
      if (user) {
        request.user = user
        this.authService.trackAccessLog({ request })
        return true
      }
    }

    throw new HttpException(
      { error: 'Unauthorized', code: 'AUTH_INVALID' },
      HttpStatus.UNAUTHORIZED,
    )
  }
}
