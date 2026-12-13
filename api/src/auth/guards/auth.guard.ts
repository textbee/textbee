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
import { assertKeyScope, replacedSignInKeyAllows } from '../key-scope'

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
      const apiKey = await this.authService.verifyApiKey(apiKeyString, {
        allowReplaced: true,
      })
      // A sign-in key revoked by a takeover still works on a short list of
      // routes while its device exists and its serving time lasts. It is
      // served as a replaced install; anywhere else it gets 401.
      const usable =
        !!apiKey &&
        (!apiKey.revokedAt ||
          (replacedSignInKeyAllows(request, apiKey.linkedDevice) &&
            (await this.authService.replacedKeyServes(apiKey))))

      if (usable) {
        assertKeyScope(request, apiKey)
        userId = apiKey.user
        request.apiKey = apiKey
        if (apiKey.revokedAt) request.replacedSignInKey = true
      }
    }

    if (userId) {
      const user = await this.usersService.findOne({ _id: userId })
      if (user) {
        request.user = user
        // A key revoked by a takeover leaves no usage or access record
        if (!request.replacedSignInKey) this.authService.trackAccessLog({ request })
        return true
      }
    }

    throw new HttpException(
      { error: 'Unauthorized', code: 'AUTH_INVALID' },
      HttpStatus.UNAUTHORIZED,
    )
  }
}
