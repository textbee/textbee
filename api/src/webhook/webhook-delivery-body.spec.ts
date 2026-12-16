import * as http from 'http'
import { AddressInfo } from 'net'
import { WebhookService } from './webhook.service'

// Real axios against a local server, so stream and abort behaviour is the library's own.

type Handler = (req: http.IncomingMessage, res: http.ServerResponse) => void

let server: http.Server
let handler: Handler
let baseUrl: string
const openResponses = new Set<http.ServerResponse>()

beforeAll(async () => {
  server = http.createServer((req, res) => {
    openResponses.add(res)
    res.on('close', () => openResponses.delete(res))
    req.resume()
    handler(req, res)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hook`
})

afterEach(() => {
  for (const res of openResponses) res.destroy()
  openResponses.clear()
})

afterAll(async () => {
  server.closeAllConnections()
  await new Promise<void>((resolve) => server.close(() => resolve()))
})

const MB = 1024 * 1024

// Writes `total` bytes of `fill` in 64 KB chunks, honouring backpressure.
// Returns a getter for the bytes written so far.
const streamBody = (res: http.ServerResponse, total: number, fill = 'a') => {
  const chunk = Buffer.alloc(64 * 1024, fill)
  let sent = 0
  const pump = () => {
    while (sent < total && !res.destroyed) {
      sent += chunk.length
      if (!res.write(chunk)) return res.once('drain', pump)
    }
    res.end()
  }
  pump()
  return () => sent
}

const setup = () => {
  const webhookSubscriptionModel: any = {
    findById: jest.fn().mockResolvedValue({
      _id: 'ws_1',
      isActive: true,
      deletedAt: null,
      deliveryUrl: baseUrl,
      signingSecret: 'a-signing-secret-of-enough-length',
    }),
    updateOne: jest.fn().mockResolvedValue(undefined),
  }
  const notif: any = {
    _id: 'wn_1',
    webhookSubscription: 'ws_1',
    payload: { hello: 'world' },
    deliveryAttemptCount: 0,
    save: jest.fn().mockResolvedValue(undefined),
  }
  const webhookNotificationModel: any = {
    findOneAndUpdate: jest.fn().mockResolvedValue(notif),
  }
  const service = new WebhookService(
    webhookSubscriptionModel,
    webhookNotificationModel,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
    {} as any,
  )
  // The test server is on loopback, which the SSRF guard refuses.
  jest
    .spyOn(service as any, 'validateDeliveryUrl')
    .mockImplementation(() => undefined)
  return { service, notif }
}

describe('webhook delivery response body cap', () => {
  const env = process.env.WEBHOOK_DELIVERY_TIMEOUT_MS
  afterEach(() => {
    if (env === undefined) delete process.env.WEBHOOK_DELIVERY_TIMEOUT_MS
    else process.env.WEBHOOK_DELIVERY_TIMEOUT_MS = env
    jest.restoreAllMocks()
  })

  it('delivers a 2xx with a huge body and stores its first 1,000 chars', async () => {
    let bytesSent = () => 0
    handler = (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/plain' })
      bytesSent = streamBody(res, 20 * MB)
    }
    const { service, notif } = setup()

    await service.attemptWebhookDelivery('wn_1')

    expect(notif.deliveredAt).toBeInstanceOf(Date)
    expect(notif.httpStatusCode).toBe(200)
    expect(notif.responseBody).toBe('a'.repeat(1000))
    expect(notif.errorType).toBeUndefined()
    // The client hung up long before the server sent it all.
    await new Promise((r) => setTimeout(r, 50))
    expect(bytesSent()).toBeLessThan(20 * MB)
  })

  it('stores a small JSON body the same way a buffered response did', async () => {
    handler = (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end('{ "ok": true,\n  "id": 7 }')
    }
    const { service, notif } = setup()

    await service.attemptWebhookDelivery('wn_1')

    expect(notif.deliveredAt).toBeInstanceOf(Date)
    expect(notif.responseBody).toBe('{"ok":true,"id":7}')
  })

  it('keeps multi-byte text whole up to 1,000 chars', async () => {
    handler = (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('é'.repeat(5000))
    }
    const { service, notif } = setup()

    await service.attemptWebhookDelivery('wn_1')

    expect(notif.responseBody).toBe('é'.repeat(1000))
  })

  it.each([
    [404, 'non-retryable'],
    [400, 'non-retryable'],
    [500, 'retryable'],
    [503, 'retryable'],
  ])(
    'a %i with a huge body keeps its classification',
    async (status, errorType) => {
      handler = (_req, res) => {
        res.writeHead(status, { 'Content-Type': 'text/plain' })
        streamBody(res, 10 * MB, 'e')
      }
      const { service, notif } = setup()

      await service.attemptWebhookDelivery('wn_1')

      expect(notif.deliveredAt).toBeUndefined()
      expect(notif.httpStatusCode).toBe(status)
      expect(notif.errorType).toBe(errorType)
      expect(notif.responseBody).toBe('e'.repeat(1000))
      expect(notif.nextDeliveryAttemptAt).toBeInstanceOf(Date)
    },
  )

  it('stores a small JSON error body the same way a buffered response did', async () => {
    handler = (_req, res) => {
      res.writeHead(422, { 'Content-Type': 'application/json' })
      res.end('{ "error": "bad" }')
    }
    const { service, notif } = setup()

    await service.attemptWebhookDelivery('wn_1')

    expect(notif.errorType).toBe('non-retryable')
    expect(notif.responseBody).toBe('{"error":"bad"}')
  })

  it('aborts a never-ending slow drip at the deadline and retries it', async () => {
    // Below the 10 second floor, so the floor applies.
    process.env.WEBHOOK_DELIVERY_TIMEOUT_MS = '1000'
    let drip: NodeJS.Timeout | undefined
    handler = (_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/plain' })
      // One byte every 500 ms keeps the socket from ever going idle.
      drip = setInterval(() => res.write('.'), 500)
      res.on('close', () => clearInterval(drip))
    }
    const { service, notif } = setup()

    const started = Date.now()
    await service.attemptWebhookDelivery('wn_1')
    const elapsed = Date.now() - started
    clearInterval(drip)

    expect(elapsed).toBeGreaterThanOrEqual(9500)
    expect(elapsed).toBeLessThan(13000)
    expect(notif.deliveredAt).toBeUndefined()
    expect(notif.httpStatusCode).toBeUndefined()
    expect(notif.errorType).toBe('retryable')
    expect(notif.responseBody).toBe('timeout of 10000ms exceeded')
    expect(notif.nextDeliveryAttemptAt).toBeInstanceOf(Date)
  }, 20000)
})
