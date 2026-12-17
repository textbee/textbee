import {
  GUARDS_METADATA,
  HEADERS_METADATA,
  HTTP_CODE_METADATA,
} from '@nestjs/common/constants'
import { DECORATORS } from '@nestjs/swagger'
import { AuthGuard } from '../auth/guards/auth.guard'
import { LoginSessionGuard } from '../auth/guards/login-session.guard'
import { ServiceSecretGuard } from '../auth/guards/service-secret.guard'
import { AppConnectionsController } from './app-connections.controller'

describe('AppConnectionsController', () => {
  const service = {
    create: jest.fn().mockResolvedValue({ id: 'i' }),
    view: jest.fn().mockResolvedValue({ status: 'pending' }),
    decide: jest.fn().mockResolvedValue({ status: 'approved' }),
    collect: jest.fn().mockResolvedValue({ status: 'denied' }),
    revokeOlder: jest.fn().mockResolvedValue({ revoked: 1 }),
  }
  const controller = new AppConnectionsController(service as any)
  const proto = AppConnectionsController.prototype
  const handlers = [
    proto.create,
    proto.view,
    proto.approve,
    proto.deny,
    proto.collect,
    proto.revokeOlder,
  ]
  const user = { _id: 'u1' }

  it('answers without the data envelope, as the plan shapes say', async () => {
    const req = { user, headers: {} }
    await expect(controller.create({ a: 1 })).resolves.toEqual({ id: 'i' })
    await expect(controller.view('id', req)).resolves.toEqual({
      status: 'pending',
    })
    await expect(controller.approve('id', req)).resolves.toEqual({
      status: 'approved',
    })
    expect(service.decide).toHaveBeenLastCalledWith(user, 'id', 'approved', req)
    await controller.deny('id', req)
    expect(service.decide).toHaveBeenLastCalledWith(user, 'id', 'denied', req)
    await expect(controller.collect('id', { b: 2 })).resolves.toEqual({
      status: 'denied',
    })
    expect(service.collect).toHaveBeenCalledWith('id', { b: 2 })
    const apiKey = { _id: 'k1' }
    await expect(controller.revokeOlder({ user, apiKey })).resolves.toEqual({
      revoked: 1,
    })
    expect(service.revokeOlder).toHaveBeenCalledWith(user, apiKey)
  })

  it('puts the service secret on the routes that only a service calls', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, proto.create)).toEqual([
      ServiceSecretGuard,
    ])
    expect(Reflect.getMetadata(GUARDS_METADATA, proto.collect)).toEqual([
      ServiceSecretGuard,
    ])
    expect(Reflect.getMetadata(GUARDS_METADATA, proto.revokeOlder)).toEqual([
      ServiceSecretGuard,
      AuthGuard,
    ])
    for (const handler of [proto.view, proto.approve, proto.deny]) {
      expect(Reflect.getMetadata(GUARDS_METADATA, handler)).toEqual([
        LoginSessionGuard,
        AuthGuard,
      ])
    }
  })

  it('marks every answer as not cacheable', () => {
    for (const handler of handlers) {
      expect(Reflect.getMetadata(HEADERS_METADATA, handler)).toEqual([
        { name: 'Cache-Control', value: 'no-store' },
      ])
    }
    expect(
      Reflect.getMetadata(HTTP_CODE_METADATA, proto.create),
    ).toBeUndefined()
    for (const handler of [
      proto.approve,
      proto.deny,
      proto.collect,
      proto.revokeOlder,
    ]) {
      expect(Reflect.getMetadata(HTTP_CODE_METADATA, handler)).toBe(200)
    }
  })

  it('describes every route and its answers in the API docs', () => {
    for (const handler of handlers) {
      const operation = Reflect.getMetadata(DECORATORS.API_OPERATION, handler)
      expect(operation.summary).toBeTruthy()
      expect(operation.description).toBeTruthy()
      const responses = Reflect.getMetadata(DECORATORS.API_RESPONSE, handler)
      for (const response of Object.values(responses) as Array<{
        description?: string
      }>) {
        expect(response.description).toBeTruthy()
      }
    }
    for (const handler of [proto.create, proto.collect, proto.revokeOlder]) {
      const parameters = Reflect.getMetadata(DECORATORS.API_PARAMETERS, handler)
      expect(parameters).toContainEqual(
        expect.objectContaining({
          in: 'header',
          name: 'x-textbee-service-secret',
          required: true,
        }),
      )
    }
  })
})
