import { ExecutionContext, HttpException } from '@nestjs/common'
import { ServiceSecretGuard } from './guards/service-secret.guard'
import {
  SERVICE_SECRET_MIN_LENGTH,
  appConnectionsServiceSecret,
  serviceSecretMatches,
  serviceSecretTooShort,
} from './service-secret'

describe('service secret', () => {
  const env = { ...process.env }
  afterEach(() => {
    process.env = { ...env }
  })

  const LONG = 'a'.repeat(SERVICE_SECRET_MIN_LENGTH)
  const SHORT = 'a'.repeat(SERVICE_SECRET_MIN_LENGTH - 1)

  const guardAnswer = (header?: string) => {
    const context = {
      switchToHttp: () => ({
        getRequest: () => ({
          headers: header ? { 'x-textbee-service-secret': header } : {},
        }),
      }),
    } as unknown as ExecutionContext
    try {
      return new ServiceSecretGuard().canActivate(context)
    } catch (error) {
      return {
        status: (error as HttpException).getStatus(),
        body: (error as HttpException).getResponse(),
      }
    }
  }

  it('turns app connections on with a secret of at least 32 characters', () => {
    process.env.APP_CONNECTIONS_SERVICE_SECRET = LONG
    expect(appConnectionsServiceSecret()).toBe(LONG)
    expect(serviceSecretTooShort()).toBe(false)
    expect(serviceSecretMatches(LONG)).toBe(true)
    expect(serviceSecretMatches(`${LONG}b`)).toBe(false)
    expect(guardAnswer(LONG)).toBe(true)
    expect(guardAnswer('wrong')).toEqual({
      status: 401,
      body: { error: 'unauthorized' },
    })
  })

  it('counts a shorter secret as off: 503, and no header matches', () => {
    process.env.APP_CONNECTIONS_SERVICE_SECRET = SHORT
    expect(appConnectionsServiceSecret()).toBe('')
    expect(serviceSecretTooShort()).toBe(true)
    expect(serviceSecretMatches(SHORT)).toBe(false)
    expect(guardAnswer(SHORT)).toEqual({
      status: 503,
      body: { error: 'app_connections_off' },
    })
  })

  it('counts an empty or missing secret as off, without the too-short note', () => {
    for (const value of ['', '   ', undefined]) {
      if (value === undefined) delete process.env.APP_CONNECTIONS_SERVICE_SECRET
      else process.env.APP_CONNECTIONS_SERVICE_SECRET = value
      expect(serviceSecretTooShort()).toBe(false)
      expect(guardAnswer('')).toEqual({
        status: 503,
        body: { error: 'app_connections_off' },
      })
    }
  })

  it('ignores spaces around the secret', () => {
    process.env.APP_CONNECTIONS_SERVICE_SECRET = `  ${LONG}  `
    expect(serviceSecretMatches(LONG)).toBe(true)
  })
})
