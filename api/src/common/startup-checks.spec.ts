import express from 'express'
import { readFileSync } from 'fs'
import { join } from 'path'
import { parse } from 'dotenv'
import { runStartupChecks, trustProxyHops } from './startup-checks'

const STRONG = 'f'.repeat(64)

// With the address that a normal install has
const check = (env: Record<string, string | undefined>) =>
  runStartupChecks({ FRONTEND_URL: 'https://sms.example.com', ...env })

describe('runStartupChecks', () => {
  it('passes a long secret with nothing to say', () => {
    expect(check({ JWT_SECRET: STRONG })).toEqual({
      errors: [],
      warnings: [],
    })
  })

  it.each([
    undefined,
    '',
    '   ',
    '# a comment only',
    'secret',
    ' Secret ',
    'changeme',
    'change-me-to-a-long-random-string',
    'secret # change this to a secure random string',
    '"secret"',
    "'changeme' # note",
    '""',
  ])('stops on JWT_SECRET %p', (JWT_SECRET) => {
    const { errors } = check({ JWT_SECRET })
    expect(errors).toHaveLength(1)
    expect(errors[0]).toContain('openssl rand -hex 32')
  })

  it.each(['#' + STRONG, `${STRONG} # note`, `"${STRONG}"`])(
    'accepts the long secret %p',
    (JWT_SECRET) => {
      expect(check({ JWT_SECRET })).toEqual({
        errors: [],
        warnings: [],
      })
    },
  )

  it('only warns about a short secret, and does not print it', () => {
    const { errors, warnings } = check({ JWT_SECRET: 'my-own-one' })
    expect(errors).toEqual([])
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).not.toContain('my-own-one')
  })

  it('warns when phone sign-in has no address for its link', () => {
    for (const DEVICE_LINKS_ENABLED of [undefined, '', 'true', '1']) {
      const env = { JWT_SECRET: STRONG, DEVICE_LINKS_ENABLED }
      expect(runStartupChecks(env).warnings).toEqual([
        expect.stringContaining('APP_PUBLIC_URL'),
      ])
      for (const name of ['APP_PUBLIC_URL', 'FRONTEND_URL']) {
        expect(
          runStartupChecks({ ...env, [name]: 'https://sms.example.com' })
            .warnings,
        ).toEqual([])
      }
    }
    for (const DEVICE_LINKS_ENABLED of ['false', '0', 'off']) {
      expect(
        runStartupChecks({ JWT_SECRET: STRONG, DEVICE_LINKS_ENABLED }).warnings,
      ).toEqual([])
    }
  })

  it.each(['1', '2', '3'])('warns about the %sx Turnstile test key', (n) => {
    const { errors, warnings } = check({
      JWT_SECRET: STRONG,
      CLOUDFLARE_TURNSTILE_SECRET_KEY: `${n}x0000000000000000000000000000000AA`,
    })
    expect(errors).toEqual([])
    expect(warnings).toEqual([expect.stringContaining('test key')])
  })

  it('accepts a real Turnstile key', () => {
    const { warnings } = check({
      JWT_SECRET: STRONG,
      CLOUDFLARE_TURNSTILE_SECRET_KEY: '0x4AAAAAAAexample',
    })
    expect(warnings).toEqual([])
  })

  it('makes a copy of the example file ask for a secret', () => {
    const example = parse(
      readFileSync(join(__dirname, '../../.env.example'), 'utf8'),
    )
    expect(runStartupChecks(example).errors).toHaveLength(1)
    expect(check({ ...example, JWT_SECRET: STRONG }).errors).toEqual(
      [],
    )
  })
})

describe('trustProxyHops', () => {
  it.each([
    [undefined, 1],
    ['', 1],
    ['0', 0],
    ['2', 2],
    [' 2 ', 2],
    ['2 # note', 2],
  ])('reads %p as %p without a warning', (TRUST_PROXY_HOPS, hops) => {
    expect(trustProxyHops({ TRUST_PROXY_HOPS })).toBe(hops)
    expect(
      check({ JWT_SECRET: STRONG, TRUST_PROXY_HOPS }).warnings,
    ).toEqual([])
  })

  it.each(['true', '-1', '1.5', '1000'])(
    'falls back to 1 and warns on %p',
    (TRUST_PROXY_HOPS) => {
      expect(trustProxyHops({ TRUST_PROXY_HOPS })).toBe(1)
      expect(
        check({ JWT_SECRET: STRONG, TRUST_PROXY_HOPS }).warnings,
      ).toEqual([expect.stringContaining('TRUST_PROXY_HOPS')])
    },
  )

  it('with 0 hops, Express ignores a forwarded address', () => {
    const addressWith = (TRUST_PROXY_HOPS: string) => {
      const app = express()
      app.set('trust proxy', trustProxyHops({ TRUST_PROXY_HOPS }))
      const req = Object.create(app.request, {
        app: { value: app },
        headers: { value: { 'x-forwarded-for': '203.0.113.9' } },
        connection: { value: { remoteAddress: '198.51.100.1' } },
        socket: { value: { remoteAddress: '198.51.100.1' } },
      })
      return req.ip
    }
    expect(addressWith('0')).toBe('198.51.100.1')
    expect(addressWith('1')).toBe('203.0.113.9')
  })
})
