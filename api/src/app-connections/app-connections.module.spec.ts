import { ConfigModule } from '@nestjs/config'
import { EventEmitterModule } from '@nestjs/event-emitter'
import { MongooseModule, getConnectionToken } from '@nestjs/mongoose'
import { Test } from '@nestjs/testing'
import { ThrottlerModule } from '@nestjs/throttler'
import mongoose from 'mongoose'
import { AnalyticsModule } from '../analytics/analytics.module'
import { AppConnectionsController } from './app-connections.controller'
import { AppConnectionsModule } from './app-connections.module'
import { AppConnectionsService } from './app-connections.service'
import { AppConnectionCleanupTask } from './tasks/app-connection-cleanup.task'

// Builds the module with its real imports, so a provider that is missing or
// not exported fails here and not at boot. Nothing connects: the connection
// is replaced with one that has no address.
describe('AppConnectionsModule wiring', () => {
  jest.setTimeout(60_000)

  const jwtSecret = process.env.JWT_SECRET
  beforeAll(() => {
    process.env.JWT_SECRET = 'wiring-test'
  })
  afterAll(() => {
    if (jwtSecret === undefined) delete process.env.JWT_SECRET
    else process.env.JWT_SECRET = jwtSecret
  })

  it('resolves the controller, the service and the clean-up task', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, ignoreEnvFile: true }),
        EventEmitterModule.forRoot(),
        ThrottlerModule.forRoot([{ ttl: 60_000, limit: 100 }]),
        MongooseModule.forRoot('mongodb://127.0.0.1:9/wiring-test'),
        // Global in the app, as in app.module.ts
        AnalyticsModule,
        AppConnectionsModule,
      ],
    })
      .overrideProvider(getConnectionToken())
      .useValue(mongoose.createConnection())
      .compile()
    try {
      expect(moduleRef.get(AppConnectionsController)).toBeInstanceOf(
        AppConnectionsController,
      )
      expect(moduleRef.get(AppConnectionsService)).toBeInstanceOf(
        AppConnectionsService,
      )
      expect(moduleRef.get(AppConnectionCleanupTask)).toBeInstanceOf(
        AppConnectionCleanupTask,
      )
    } finally {
      await moduleRef.close()
    }
  })
})
