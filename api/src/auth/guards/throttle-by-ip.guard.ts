import { createHash } from 'crypto'
import { Injectable } from '@nestjs/common'
import {
  ThrottlerGuard,
  ThrottlerOptions,
  ThrottlerRequest,
} from '@nestjs/throttler'
import {
  canonicalAddress,
  resolveClientAddress,
} from '../../common/client-address'
import { SERVICE_SECRET_HEADER, serviceSecretMatches } from '../service-secret'

// Requests a minute per client IP, counted per route
export const IP_THROTTLE_LIMIT = 500
export const IP_THROTTLE_TTL_MS = 60_000
// All calls of the hosted MCP server together, a minute, counted per route.
// It comes first: a call over this cap stops before the per-key count, so the
// cap also bounds how many per-key counters the server's calls can make.
export const SERVICE_THROTTLER = 'service'
export const SERVICE_THROTTLE_LIMIT = 20_000

export const THROTTLERS: ThrottlerOptions[] = [
  {
    name: SERVICE_THROTTLER,
    ttl: IP_THROTTLE_TTL_MS,
    limit: SERVICE_THROTTLE_LIMIT,
  },
  { ttl: IP_THROTTLE_TTL_MS, limit: IP_THROTTLE_LIMIT },
]

@Injectable()
export class ThrottlerByIpGuard extends ThrottlerGuard {
  // The service count applies only to calls with the right service secret
  protected async handleRequest(
    requestProps: ThrottlerRequest,
  ): Promise<boolean> {
    if (requestProps.throttler.name !== SERVICE_THROTTLER) {
      return super.handleRequest(requestProps)
    }
    const { req } = this.getRequestResponse(requestProps.context)
    if (!serviceSecretMatches(req.headers?.[SERVICE_SECRET_HEADER])) return true
    return super.handleRequest({
      ...requestProps,
      getTracker: async () => SERVICE_THROTTLER,
    })
  }

  protected async getTracker(req: Record<string, any>): Promise<string> {
    // The hosted MCP server calls for many users from one address, so its
    // calls count per API key. Only the server with the secret gets this.
    const apiKey = req.headers?.['x-api-key']
    if (
      typeof apiKey === 'string' &&
      apiKey !== '' &&
      serviceSecretMatches(req.headers?.[SERVICE_SECRET_HEADER])
    ) {
      return `key:${createHash('sha256').update(apiKey).digest('hex')}`
    }
    return this.extractIP(req)
  }

  private extractIP(req: Record<string, any>): string {
    // The caller as the edge reports it, reduced to one value per network so a
    // client that rotates inside its IPv6 allocation cannot shed its count.
    // The header chain is not read directly: any hop can append to it, and the
    // first entry is whatever the client chose to send.
    const { ip } = resolveClientAddress(req)
    return canonicalAddress(ip) ?? req.ip
  }
}
