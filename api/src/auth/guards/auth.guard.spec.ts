import { HttpException } from '@nestjs/common'
import { ExecutionContext } from '@nestjs/common'
import { JwtService } from '@nestjs/jwt'
import { AuthGuard } from './auth.guard'
import { AuthService } from '../auth.service'
import { UsersService } from '../../users/users.service'
import * as bcrypt from 'bcryptjs'

// bcryptjs is ESM, so jest.spyOn cannot patch it. Wrap the real calls instead.
jest.mock('bcryptjs', () => {
  const actual = jest.requireActual('bcryptjs')
  return {
    ...actual,
    compare: jest.fn(actual.compare),
    compareSync: jest.fn(actual.compareSync),
  }
})

// Build a minimal ExecutionContext whose HTTP request is `request`.
const contextFor = (request: any): ExecutionContext =>
  ({
    switchToHttp: () => ({ getRequest: () => request }),
  }) as unknown as ExecutionContext

describe('AuthGuard', () => {
  let guard: AuthGuard
  let jwtService: { verify: jest.Mock }
  let usersService: { findOne: jest.Mock }
  let authService: {
    verifyApiKey: jest.Mock
    trackAccessLog: jest.Mock
    replacedKeyServes: jest.Mock
  }

  const user = { _id: 'user_1', id: 'user_1' }

  beforeEach(() => {
    jwtService = { verify: jest.fn() }
    usersService = { findOne: jest.fn() }
    authService = {
      verifyApiKey: jest.fn(),
      trackAccessLog: jest.fn(),
      replacedKeyServes: jest.fn().mockResolvedValue(true),
    }
    guard = new AuthGuard(
      jwtService as unknown as JwtService,
      usersService as unknown as UsersService,
      authService as unknown as AuthService,
    )
  })

  describe('bearer token', () => {
    it('resolves the user for a valid bearer token', async () => {
      jwtService.verify.mockReturnValue({ sub: 'user_1' })
      usersService.findOne.mockResolvedValue(user)
      const request: any = { headers: { authorization: 'Bearer good' }, query: {} }

      await expect(guard.canActivate(contextFor(request))).resolves.toBe(true)
      expect(usersService.findOne).toHaveBeenCalledWith({ _id: 'user_1' })
      expect(request.user).toBe(user)
    })

    it('throws 401 when the bearer token is invalid or expired', async () => {
      jwtService.verify.mockImplementation(() => {
        throw new Error('jwt expired')
      })
      const request: any = { headers: { authorization: 'Bearer bad' }, query: {} }

      await expect(guard.canActivate(contextFor(request))).rejects.toThrow(
        HttpException,
      )
      expect(usersService.findOne).not.toHaveBeenCalled()
    })
  })

  describe('api key', () => {
    it('resolves via x-api-key and attaches request.apiKey when the key verifies', async () => {
      const apiKey = { user: 'user_1' }
      authService.verifyApiKey.mockResolvedValue(apiKey)
      usersService.findOne.mockResolvedValue(user)
      const request: any = { headers: { 'x-api-key': 'raw-key' }, query: {} }

      await expect(guard.canActivate(contextFor(request))).resolves.toBe(true)
      expect(authService.verifyApiKey).toHaveBeenCalledWith('raw-key', { allowReplaced: true })
      expect(request.apiKey).toBe(apiKey)
      expect(request.user).toBe(user)
    })

    it('resolves via the apiKey query param', async () => {
      const apiKey = { user: 'user_1' }
      authService.verifyApiKey.mockResolvedValue(apiKey)
      usersService.findOne.mockResolvedValue(user)
      const request: any = { headers: {}, query: { apiKey: 'raw-key' } }

      await expect(guard.canActivate(contextFor(request))).resolves.toBe(true)
      expect(authService.verifyApiKey).toHaveBeenCalledWith('raw-key', { allowReplaced: true })
      expect(request.user).toBe(user)
    })

    it('rejects when the key does not verify', async () => {
      authService.verifyApiKey.mockResolvedValue(null)
      const request: any = { headers: { 'x-api-key': 'raw-key' }, query: {} }

      await expect(guard.canActivate(contextFor(request))).rejects.toThrow(
        HttpException,
      )
      expect(usersService.findOne).not.toHaveBeenCalled()
    })

    it('never runs bcrypt in the guard itself', async () => {
      const compareSync = jest.mocked(bcrypt.compareSync)
      compareSync.mockClear()
      authService.verifyApiKey.mockResolvedValue({ user: 'user_1' })
      usersService.findOne.mockResolvedValue(user)
      const request: any = { headers: { 'x-api-key': 'raw-key' }, query: {} }

      await guard.canActivate(contextFor(request))
      expect(compareSync).not.toHaveBeenCalled()
    })

    it('prefers the bearer token when both credentials are present', async () => {
      jwtService.verify.mockReturnValue({ sub: 'user_1' })
      usersService.findOne.mockResolvedValue(user)
      const request: any = {
        headers: { authorization: 'Bearer good', 'x-api-key': 'raw-key' },
        query: {},
      }

      await expect(guard.canActivate(contextFor(request))).resolves.toBe(true)
      expect(authService.verifyApiKey).not.toHaveBeenCalled()
    })

    it('answers 403 KEY_SCOPE for a sign-in key outside its routes, before the user lookup', async () => {
      authService.verifyApiKey.mockResolvedValue({
        user: 'user_1',
        source: 'device-link',
        linkedDevice: '665f1c2ab3d4e5f6a7b8c9d0',
      })
      const request: any = {
        method: 'POST',
        route: { path: '/api/v1/auth/api-keys' },
        params: {},
        headers: { 'x-api-key': 'raw-key' },
        query: {},
      }

      await expect(guard.canActivate(contextFor(request))).rejects.toMatchObject({
        status: 403,
        response: { error: 'This key works only for its own phone.', code: 'KEY_SCOPE' },
      })
      expect(usersService.findOne).not.toHaveBeenCalled()
      expect(request.apiKey).toBeUndefined()
    })

    it('lets a sign-in key through on its own device', async () => {
      const apiKey = {
        user: 'user_1',
        source: 'device-link',
        linkedDevice: '665f1c2ab3d4e5f6a7b8c9d0',
      }
      authService.verifyApiKey.mockResolvedValue(apiKey)
      usersService.findOne.mockResolvedValue(user)
      const request: any = {
        method: 'POST',
        route: { path: '/api/v1/gateway/devices/:id/heartbeat' },
        params: { id: '665f1c2ab3d4e5f6a7b8c9d0' },
        headers: { 'x-api-key': 'raw-key' },
        query: {},
      }

      await expect(guard.canActivate(contextFor(request))).resolves.toBe(true)
      expect(request.apiKey).toBe(apiKey)
    })

    it('gives a hand-made key the same result on any route as before', async () => {
      const apiKey = { user: 'user_1' }
      authService.verifyApiKey.mockResolvedValue(apiKey)
      usersService.findOne.mockResolvedValue(user)
      const request: any = {
        method: 'DELETE',
        route: { path: '/api/v1/gateway/devices/:id' },
        params: { id: '665f1c2ab3d4e5f6a7b8c9d1' },
        headers: { 'x-api-key': 'raw-key' },
        query: {},
      }

      await expect(guard.canActivate(contextFor(request))).resolves.toBe(true)
      expect(request.apiKey).toBe(apiKey)
      expect(request.user).toBe(user)
    })

    it('never marks a live sign-in key as replaced', async () => {
      authService.verifyApiKey.mockResolvedValue({
        user: 'user_1',
        source: 'device-link',
        linkedDevice: '665f1c2ab3d4e5f6a7b8c9d0',
      })
      usersService.findOne.mockResolvedValue(user)
      const request: any = {
        method: 'POST',
        route: { path: '/api/v1/gateway/devices/:id/send-sms' },
        params: { id: '665f1c2ab3d4e5f6a7b8c9d0' },
        headers: { 'x-api-key': 'raw-key' },
        query: {},
      }

      await expect(guard.canActivate(contextFor(request))).resolves.toBe(true)
      expect(request.replacedSignInKey).toBeUndefined()
      expect(authService.replacedKeyServes).not.toHaveBeenCalled()
      expect(authService.trackAccessLog).toHaveBeenCalled()
    })

    it('throws 401 when the key verifies but the user no longer exists', async () => {
      authService.verifyApiKey.mockResolvedValue({ user: 'ghost' })
      usersService.findOne.mockResolvedValue(null)
      const request: any = { headers: { 'x-api-key': 'raw-key' }, query: {} }

      await expect(guard.canActivate(contextFor(request))).rejects.toThrow(
        HttpException,
      )
    })
  })

  describe('sign-in key revoked by a takeover', () => {
    const DEVICE = '665f1c2ab3d4e5f6a7b8c9d0'
    const replacedKey = {
      user: 'user_1',
      source: 'device-link',
      linkedDevice: DEVICE,
      revokedAt: new Date('2026-12-01T00:00:00Z'),
      revokedFor: 'replaced-install',
    }
    const call = (method: string, path: string, id?: string): any => ({
      method,
      route: { path: `/api/v1${path}` },
      params: id ? { id } : {},
      headers: { 'x-api-key': 'raw-key' },
      query: {},
    })

    beforeEach(() => {
      authService.verifyApiKey.mockResolvedValue(replacedKey)
      usersService.findOne.mockResolvedValue(user)
    })

    it.each([
      ['POST', '/gateway/devices/:id/heartbeat'],
      ['PATCH', '/gateway/devices/:id'],
      ['GET', '/gateway/devices/:id/messages/pending'],
      ['POST', '/gateway/devices/:id/messages/claim'],
      ['POST', '/gateway/devices/:id/receive-sms'],
      ['PATCH', '/gateway/devices/:id/sms-status'],
      ['GET', '/gateway/devices/:id/messages'],
      ['POST', '/gateway/devices/:id/disconnect'],
    ])('accepts it on %s %s of its own device, flagged as replaced', async (method, path) => {
      const request = call(method, path, DEVICE)

      await expect(guard.canActivate(contextFor(request))).resolves.toBe(true)
      expect(request.apiKey).toBe(replacedKey)
      expect(request.replacedSignInKey).toBe(true)
      expect(authService.replacedKeyServes).toHaveBeenCalledWith(replacedKey)
      // No usage count, last use or access record for it
      expect(authService.trackAccessLog).not.toHaveBeenCalled()
    })

    it.each([
      ['GET', '/auth/who-am-i'],
      ['GET', '/gateway/stats'],
      ['GET', '/billing/current-subscription'],
    ])('answers the account route %s %s, never 401', async (method, path) => {
      const request = call(method, path)

      await expect(guard.canActivate(contextFor(request))).resolves.toBe(true)
      expect(request.replacedSignInKey).toBe(true)
    })

    it.each([
      '/gateway/devices/:id/send-sms',
      '/gateway/devices/:id/sendSMS',
      '/gateway/devices/:id/send-bulk-sms',
    ])('refuses a send on its own device with 403 DEVICE_MOVED: %s', async (path) => {
      const request = call('POST', path, DEVICE)

      await expect(guard.canActivate(contextFor(request))).rejects.toMatchObject({
        status: 403,
        response: { code: 'DEVICE_MOVED' },
      })
      expect(request.apiKey).toBeUndefined()
    })

    it.each([
      ['POST', '/gateway/devices/:id/heartbeat', '665f1c2ab3d4e5f6a7b8c9d1'],
      ['POST', '/gateway/send-sms', undefined],
      ['GET', '/gateway/devices', undefined],
      ['POST', '/gateway/devices', undefined],
      ['DELETE', '/gateway/devices/:id', DEVICE],
      ['POST', '/gateway/devices/:id/set-default', DEVICE],
      ['POST', '/webhooks', undefined],
      ['GET', '/gateway/devices/:id', DEVICE],
      ['GET', '/gateway/devices/:id/sms/:smsId', DEVICE],
      ['GET', '/gateway/devices/:id/sms-batch/:smsBatchId', DEVICE],
      ['GET', '/gateway/devices/:id/get-received-sms', DEVICE],
      ['GET', '/gateway/devices/:id/getReceivedSMS', DEVICE],
      ['POST', '/gateway/devices/:id/receiveSMS', DEVICE],
    ])('answers 401 on %s %s (device %s)', async (method, path, id) => {
      const request = call(method, path, id)

      await expect(guard.canActivate(contextFor(request))).rejects.toMatchObject({
        status: 401,
      })
      expect(authService.replacedKeyServes).not.toHaveBeenCalled()
      expect(usersService.findOne).not.toHaveBeenCalled()
    })

    it('answers 401 once it no longer serves (device gone or serving time over)', async () => {
      authService.replacedKeyServes.mockResolvedValue(false)
      const request = call('POST', '/gateway/devices/:id/heartbeat', DEVICE)

      await expect(guard.canActivate(contextFor(request))).rejects.toMatchObject({
        status: 401,
      })
      expect(request.apiKey).toBeUndefined()
    })
  })

  it('throws 401 when no credentials are present', async () => {
    const request: any = { headers: {}, query: {} }
    await expect(guard.canActivate(contextFor(request))).rejects.toThrow(
      HttpException,
    )
  })

  it('throws 401 when the token resolves a user id but the user no longer exists', async () => {
    jwtService.verify.mockReturnValue({ sub: 'ghost' })
    usersService.findOne.mockResolvedValue(null)
    const request: any = { headers: { authorization: 'Bearer good' }, query: {} }

    await expect(guard.canActivate(contextFor(request))).rejects.toThrow(
      HttpException,
    )
  })

  afterEach(() => jest.restoreAllMocks())
})
