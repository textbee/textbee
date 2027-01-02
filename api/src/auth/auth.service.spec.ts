import { HttpException } from '@nestjs/common'
import { ZAPIER_CLIENT_KEY } from '../app-connections/zapier-app'
import * as bcrypt from 'bcryptjs'
import { createHash, randomUUID } from 'crypto'
import axios from 'axios'
import * as mongoose from 'mongoose'
import { AuthService, canUseLegacyKeyLookup, keyTailOf } from './auth.service'
import { USER_EMAIL_EXISTS_ERROR } from '../users/users.service'
import { UserSchema } from '../users/schemas/user.schema'
import { ApiKeySchema } from './schemas/api-key.schema'
import { setPlatformValues } from '../gateway/app-settings'

// bcryptjs is ESM, so jest.spyOn cannot patch it. Wrap the real calls instead.
jest.mock('bcryptjs', () => {
  const actual = jest.requireActual('bcryptjs')
  return {
    ...actual,
    compare: jest.fn(actual.compare),
    compareSync: jest.fn(actual.compareSync),
  }
})

const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('hex')

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36'

const UserModel = mongoose.model('AuthServiceGoogleLinkSpec', UserSchema)

// AuthService takes ten constructor deps. Only the ones a given flow
// touches are given real behaviour; the rest are inert stubs.
const build = () => {
  let lastApiKeyDoc: any

  const apiKeyModel: any = jest.fn().mockImplementation((doc: any) => {
    lastApiKeyDoc = { ...doc, save: jest.fn().mockResolvedValue(undefined) }
    return lastApiKeyDoc
  })
  apiKeyModel.findOne = jest.fn()
  apiKeyModel.findById = jest.fn()
  apiKeyModel.updateOne = jest.fn().mockReturnValue({
    exec: jest.fn().mockResolvedValue(undefined),
  })
  apiKeyModel.deleteOne = jest.fn().mockResolvedValue({ deletedCount: 1 })
  apiKeyModel.exists = jest.fn().mockResolvedValue({ _id: 'key_1' })

  const apiKeyTombstoneModel = {
    updateOne: jest.fn().mockResolvedValue({ upsertedCount: 1 }),
    deleteOne: jest.fn().mockResolvedValue({ deletedCount: 1 }),
  }

  const usersService = {
    find: jest.fn().mockResolvedValue([]),
    findOne: jest.fn(),
    findOneWithPassword: jest.fn(),
    create: jest.fn(),
    markMilestone: jest.fn().mockResolvedValue(false),
    markEmailVerified: jest.fn().mockResolvedValue(true),
    touchClient: jest.fn(),
    linkGoogleAccount: jest.fn().mockResolvedValue(true),
  }
  const passwordResetModel = {
    findOne: jest.fn(),
    findOneAndUpdate: jest.fn(),
    updateMany: jest.fn().mockResolvedValue({ modifiedCount: 0 }),
  }
  const mailService = {
    sendEmailFromTemplate: jest.fn().mockResolvedValue(undefined),
    sendTemplated: jest.fn().mockResolvedValue('sent'),
  }
  const jwtService = { sign: jest.fn().mockReturnValue('signed-jwt') }
  const turnstileService = { verify: jest.fn().mockResolvedValue(undefined) }
  const analyticsService = {
    userRegistered: jest.fn(),
    checkoutStarted: jest.fn(),
    purchase: jest.fn(),
  }
  const emailVerificationModel: any = {
    findOne: jest.fn(),
    updateMany: jest.fn().mockResolvedValue({ modifiedCount: 0 }),
  }
  const emailHistoryModel = { exists: jest.fn().mockResolvedValue(null) }
  const deviceModel: any = {
    find: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue([]) }),
  }
  const appConnectionModel: any = {
    find: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue([]) }),
  }

  const service = new AuthService(
    usersService as any,
    { refreshQuietly: jest.fn().mockResolvedValue(undefined) } as any,
    jwtService as any,
    apiKeyModel,
    apiKeyTombstoneModel as any,
    passwordResetModel as any,
    {} as any, // accessLogModel
    emailVerificationModel,
    mailService as any,
    turnstileService as any,
    analyticsService as any,
    emailHistoryModel as any,
    deviceModel,
    appConnectionModel,
  )

  return {
    service,
    deviceModel,
    appConnectionModel,
    apiKeyModel,
    apiKeyTombstoneModel,
    usersService,
    passwordResetModel,
    mailService,
    jwtService,
    turnstileService,
    emailVerificationModel,
    emailHistoryModel,
    analyticsService,
    getLastApiKeyDoc: () => lastApiKeyDoc,
  }
}

describe('AuthService', () => {
  describe('validateEmail', () => {
    it('accepts a well-formed address', async () => {
      const { service } = build()
      await expect(service.validateEmail('a@b.com')).resolves.toBeUndefined()
    })

    it('tolerates surrounding whitespace', async () => {
      const { service } = build()
      await expect(service.validateEmail('  a@b.com  ')).resolves.toBeUndefined()
    })

    it.each([
      'plainaddress',
      'no-at-sign.com',
      'missing@dot',
      '@no-local.com',
      // Used to pass: the pattern was unanchored, so any substring matched.
      'hello a@b.com world',
      'a b@c.com',
      undefined as any,
      null as any,
    ])('rejects %s', async (bad) => {
      const { service } = build()
      await expect(service.validateEmail(bad)).rejects.toThrow(HttpException)
    })

    it('rejects an over-long address without scanning it', async () => {
      const { service } = build()
      const huge = `${'!'.repeat(100000)}@b.com`

      const startedAt = Date.now()
      await expect(service.validateEmail(huge)).rejects.toThrow(HttpException)
      // The old unanchored pattern backtracked on input like this.
      expect(Date.now() - startedAt).toBeLessThan(1000)
    })
  })

  describe('validatePassword', () => {
    it('rejects a password shorter than 6 characters', async () => {
      const { service } = build()
      await expect(service.validatePassword('12345')).rejects.toThrow(HttpException)
    })

    it('accepts the 6 and 128 character boundaries', async () => {
      const { service } = build()
      await expect(service.validatePassword('123456')).resolves.toBeUndefined()
      await expect(service.validatePassword('a'.repeat(128))).resolves.toBeUndefined()
    })

    it('rejects a password longer than 128 characters', async () => {
      const { service } = build()
      await expect(service.validatePassword('a'.repeat(129))).rejects.toThrow(
        HttpException,
      )
    })
  })

  describe('generateApiKey', () => {
    it('returns a raw key and persists only a masked value plus a bcrypt hash', async () => {
      const { service, getLastApiKeyDoc } = build()

      const result = await service.generateApiKey({ _id: 'user_1' } as any)

      expect(typeof result.apiKey).toBe('string')
      const doc = getLastApiKeyDoc()
      // The stored apiKey is masked: it must not be the raw key.
      expect(doc.apiKey).not.toBe(result.apiKey)
      expect(doc.apiKey.endsWith('*'.repeat(18))).toBe(true)
      expect(doc.apiKey.startsWith(result.apiKey.substr(0, 17))).toBe(true)
      // The stored hash is a bcrypt hash of the raw key, never the raw key.
      expect(doc.hashedApiKey).not.toBe(result.apiKey)
      expect(bcrypt.compareSync(result.apiKey, doc.hashedApiKey)).toBe(true)
      expect(doc.user).toBe('user_1')
      expect(doc.save).toHaveBeenCalledTimes(1)
    })

    it('issues prefixed base62 keys that differ between calls', async () => {
      const { service } = build()

      const first = await service.generateApiKey({ _id: 'user_1' } as any)
      const second = await service.generateApiKey({ _id: 'user_1' } as any)

      expect(first.apiKey).toMatch(/^txb_[A-Za-z0-9]{32}$/)
      expect(second.apiKey).toMatch(/^txb_[A-Za-z0-9]{32}$/)
      expect(first.apiKey).not.toBe(second.apiKey)
    })

    it('stores the sha256 lookup hash of the raw key', async () => {
      const { service, getLastApiKeyDoc } = build()

      const result = await service.generateApiKey({ _id: 'user_1' } as any)

      const doc = getLastApiKeyDoc()
      expect(doc.hashedApiKeySha256).toBe(sha256(result.apiKey))
      expect(doc.hashedApiKeySha256).not.toBe(result.apiKey)
    })

    it('stores the last 4 characters of the raw key', async () => {
      const { service, getLastApiKeyDoc } = build()

      const result = await service.generateApiKey({ _id: 'user_1' } as any)

      expect(getLastApiKeyDoc().keyTail).toBe(result.apiKey.slice(-4))
    })

    it('gives a tail only to a key in the current format', () => {
      expect(keyTailOf('txb_' + 'a'.repeat(28) + 'Zr4m')).toBe('Zr4m')
      expect(keyTailOf('3f2a9c1e-7b4d-4e8a-9c0f-1a2b3c4d5e6f')).toBeUndefined()
      expect(keyTailOf('TXB_' + 'a'.repeat(32))).toBeUndefined()
    })
  })

  describe('verifyApiKey', () => {
    const raw = 'txb_' + 'a'.repeat(32)

    describe('sign-in key revoked by a takeover', () => {
      const marked = () => ({
        _id: 'key_1',
        user: 'user_1',
        source: 'device-link',
        linkedDevice: 'device_1',
        revokedAt: new Date(),
        revokedFor: 'replaced-install',
      })

      it('is returned only when the caller allows replaced keys', async () => {
        const { service, apiKeyModel } = build()
        const stored = marked()
        apiKeyModel.findOne.mockResolvedValueOnce(stored).mockResolvedValueOnce(stored)

        await expect(service.verifyApiKey(raw)).resolves.toBeNull()
        await expect(service.verifyApiKey(raw, { allowReplaced: true })).resolves.toBe(stored)
        expect(apiKeyModel.updateOne).not.toHaveBeenCalled()
      })

      it.each([
        ['without the mark', { revokedFor: undefined }],
        ['of another source', { source: undefined }],
        ['without a device', { linkedDevice: undefined }],
      ])('stays refused for a revoked key %s', async (_name, change) => {
        const { service, apiKeyModel } = build()
        apiKeyModel.findOne.mockResolvedValueOnce({ ...marked(), ...change })

        await expect(service.verifyApiKey(raw, { allowReplaced: true })).resolves.toBeNull()
      })
    })

    it('resolves through the sha256 index without touching bcrypt', async () => {
      const { service, apiKeyModel } = build()
      const stored = { _id: 'key_1', user: 'user_1', revokedAt: null }
      apiKeyModel.findOne.mockResolvedValueOnce(stored)
      const compare = jest.mocked(bcrypt.compare)
      compare.mockClear()

      await expect(service.verifyApiKey(raw)).resolves.toBe(stored)
      expect(apiKeyModel.findOne).toHaveBeenCalledTimes(1)
      expect(apiKeyModel.findOne).toHaveBeenCalledWith({
        hashedApiKeySha256: sha256(raw),
      })
      expect(compare).not.toHaveBeenCalled()
    })

    describe('key tail backfill', () => {
      it('saves the tail once for an older key that has none', async () => {
        const { service, apiKeyModel } = build()
        const stored = { _id: 'key_1', user: 'user_1', revokedAt: null }
        apiKeyModel.findOne.mockResolvedValueOnce(stored)

        await expect(service.verifyApiKey(raw)).resolves.toBe(stored)
        expect(apiKeyModel.updateOne).toHaveBeenCalledTimes(1)
        expect(apiKeyModel.updateOne).toHaveBeenCalledWith(
          { _id: 'key_1', keyTail: { $in: [null, ''] } },
          { $set: { keyTail: raw.slice(-4) } },
        )
      })

      it('does not write when the key already has its tail', async () => {
        const { service, apiKeyModel } = build()
        const stored = { _id: 'key_1', user: 'user_1', revokedAt: null, keyTail: 'aaaa' }
        apiKeyModel.findOne.mockResolvedValueOnce(stored)

        await expect(service.verifyApiKey(raw)).resolves.toBe(stored)
        expect(apiKeyModel.updateOne).not.toHaveBeenCalled()
      })

      it('writes for a stored empty or null tail, but only where it is still empty', async () => {
        for (const keyTail of [null, '']) {
          const { service, apiKeyModel } = build()
          const stored = { _id: 'key_1', user: 'user_1', revokedAt: null, keyTail }
          apiKeyModel.findOne.mockResolvedValueOnce(stored)

          await expect(service.verifyApiKey(raw)).resolves.toBe(stored)
          expect(apiKeyModel.updateOne).toHaveBeenCalledWith(
            { _id: 'key_1', keyTail: { $in: [null, ''] } },
            { $set: { keyTail: raw.slice(-4) } },
          )
        }
      })

      it('never stores a tail for an older UUID key, on either lookup path', async () => {
        const uuidKey = '3f2a9c1e-7b4d-4e8a-9c0f-1a2b3c4d5e6f'

        const byHash = build()
        const stored = { _id: 'key_1', user: 'user_1', revokedAt: null }
        byHash.apiKeyModel.findOne.mockResolvedValueOnce(stored)
        await expect(byHash.service.verifyApiKey(uuidKey)).resolves.toBe(stored)
        expect(byHash.apiKeyModel.updateOne).not.toHaveBeenCalled()

        const legacy = build()
        const doc = {
          _id: 'key_uuid',
          user: 'user_1',
          apiKey: `${uuidKey.substring(0, 17)}${'*'.repeat(18)}`,
          hashedApiKey: bcrypt.hashSync(uuidKey, 4),
        }
        legacy.apiKeyModel.findOne.mockResolvedValueOnce(null).mockResolvedValueOnce(doc)
        await expect(legacy.service.verifyApiKey(uuidKey)).resolves.toBe(doc)
        // Only the sha256 backfill, no tail
        expect(legacy.apiKeyModel.updateOne).toHaveBeenCalledTimes(1)
        expect(legacy.apiKeyModel.updateOne).toHaveBeenCalledWith(
          { _id: 'key_uuid' },
          { $set: { hashedApiKeySha256: sha256(uuidKey) } },
        )
      })

      it('does not write for a revoked key', async () => {
        const { service, apiKeyModel } = build()
        apiKeyModel.findOne.mockResolvedValueOnce({
          _id: 'key_1',
          user: 'user_1',
          revokedAt: new Date(),
        })

        await expect(service.verifyApiKey(raw)).resolves.toBeNull()
        expect(apiKeyModel.updateOne).not.toHaveBeenCalled()
      })

      it('still authenticates when the tail write fails', async () => {
        const { service, apiKeyModel } = build()
        const stored = { _id: 'key_1', user: 'user_1', revokedAt: null }
        apiKeyModel.findOne.mockResolvedValueOnce(stored)
        apiKeyModel.updateOne.mockReturnValueOnce({
          exec: jest.fn().mockRejectedValue(new Error('mongo down')),
        })

        await expect(service.verifyApiKey(raw)).resolves.toBe(stored)
      })

      it('still authenticates when the tail write throws at once', async () => {
        const { service, apiKeyModel } = build()
        const stored = { _id: 'key_1', user: 'user_1', revokedAt: null }
        apiKeyModel.findOne.mockResolvedValueOnce(stored)
        apiKeyModel.updateOne.mockImplementationOnce(() => {
          throw new Error('bad query')
        })

        await expect(service.verifyApiKey(raw)).resolves.toBe(stored)
      })

      it('saves the tail of a legacy key next to its sha256 hash', async () => {
        const { service, apiKeyModel } = build()
        const legacy = {
          _id: 'key_legacy',
          user: 'user_1',
          hashedApiKey: bcrypt.hashSync(raw, 4),
        }
        apiKeyModel.findOne.mockResolvedValueOnce(null).mockResolvedValueOnce(legacy)

        await expect(service.verifyApiKey(raw)).resolves.toBe(legacy)
        expect(apiKeyModel.updateOne).toHaveBeenCalledWith(
          { _id: 'key_legacy', keyTail: { $in: [null, ''] } },
          { $set: { keyTail: raw.slice(-4) } },
        )
      })
    })

    it('rejects a revoked key on the fast path without a legacy lookup', async () => {
      const { service, apiKeyModel } = build()
      apiKeyModel.findOne.mockResolvedValueOnce({
        _id: 'key_1',
        user: 'user_1',
        revokedAt: new Date(),
      })

      await expect(service.verifyApiKey(raw)).resolves.toBeNull()
      // Only the sha256 lookup ran: no masked or regex fallback query.
      expect(apiKeyModel.findOne).toHaveBeenCalledTimes(1)
    })

    it('verifies a legacy bcrypt-only key and backfills its sha256 hash', async () => {
      const { service, apiKeyModel } = build()
      const legacy = {
        _id: 'key_legacy',
        user: 'user_1',
        hashedApiKey: bcrypt.hashSync(raw, 4),
      }
      apiKeyModel.findOne
        .mockResolvedValueOnce(null) // sha256 miss
        .mockResolvedValueOnce(legacy) // masked hit
      const compare = jest.mocked(bcrypt.compare)
      compare.mockClear()

      await expect(service.verifyApiKey(raw)).resolves.toBe(legacy)
      // Proves the bcryptjs mock reaches the service, so the
      // "without touching bcrypt" checks above test something.
      expect(compare).toHaveBeenCalledWith(raw, legacy.hashedApiKey)
      expect(apiKeyModel.updateOne).toHaveBeenCalledWith(
        { _id: 'key_legacy' },
        { $set: { hashedApiKeySha256: sha256(raw) } },
      )
    })

    it('still authenticates when the backfill write fails', async () => {
      const { service, apiKeyModel } = build()
      const legacy = {
        _id: 'key_legacy',
        user: 'user_1',
        hashedApiKey: bcrypt.hashSync(raw, 4),
      }
      apiKeyModel.findOne
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(legacy)
      apiKeyModel.updateOne.mockReturnValueOnce({
        exec: jest.fn().mockRejectedValue(new Error('mongo down')),
      })

      await expect(service.verifyApiKey(raw)).resolves.toBe(legacy)
    })

    it('rejects a key that shares a masked prefix but not the secret body', async () => {
      const { service, apiKeyModel } = build()
      const otherKey = 'txb_' + 'a'.repeat(13) + 'b'.repeat(19)
      const collidingDoc = {
        _id: 'key_other',
        user: 'user_2',
        hashedApiKey: bcrypt.hashSync(otherKey, 4),
      }
      apiKeyModel.findOne
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(collidingDoc)

      // Same first 17 characters, so the masked lookup finds the wrong document.
      expect(otherKey.substring(0, 17)).toBe(raw.substring(0, 17))
      await expect(service.verifyApiKey(raw)).resolves.toBeNull()
      expect(apiKeyModel.updateOne).not.toHaveBeenCalled()
    })

    it('resolves a legacy lookup whose stored mask is already in the new format', async () => {
      const { service, apiKeyModel } = build()
      const legacy = {
        _id: 'key_new_format',
        apiKey: `${raw.substring(0, 17)}${'*'.repeat(18)}`,
        user: 'user_1',
        hashedApiKey: bcrypt.hashSync(raw, 4),
      }
      apiKeyModel.findOne
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(legacy)

      await expect(service.verifyApiKey(raw)).resolves.toBe(legacy)
    })

    it('returns null for an unknown key', async () => {
      const { service, apiKeyModel } = build()
      apiKeyModel.findOne.mockResolvedValue(null)

      await expect(service.verifyApiKey(raw)).resolves.toBeNull()
    })

    it('returns null for a missing or non-string key without querying', async () => {
      const { service, apiKeyModel } = build()

      await expect(service.verifyApiKey(undefined as any)).resolves.toBeNull()
      await expect(service.verifyApiKey('')).resolves.toBeNull()
      expect(apiKeyModel.findOne).not.toHaveBeenCalled()
    })

    // request.query.apiKey is attacker-controlled and need not be a string.
    // Without the type guard these would reach findOne as query operators.
    it.each([
      [{ $ne: null }],
      [{ $gt: '' }],
      [{ $regex: '.*' }],
      [['a', 'b']],
      [[]],
      [{}],
      [0],
      [true],
      [null],
    ])('rejects non-string payload %p without querying', async (payload) => {
      const { service, apiKeyModel } = build()

      await expect(service.verifyApiKey(payload as any)).resolves.toBeNull()
      expect(apiKeyModel.findOne).not.toHaveBeenCalled()
    })

    it('rejects a revoked legacy key and does not backfill it', async () => {
      const { service, apiKeyModel } = build()
      apiKeyModel.findOne.mockResolvedValueOnce(null).mockResolvedValueOnce({
        _id: 'key_legacy',
        user: 'user_1',
        hashedApiKey: bcrypt.hashSync(raw, 4),
        revokedAt: new Date(),
      })

      await expect(service.verifyApiKey(raw)).resolves.toBeNull()
      expect(apiKeyModel.updateOne).not.toHaveBeenCalled()
    })

    describe('legacy lookup', () => {
      const uuidKey = '3f2a9c1e-7b4d-4e8a-9c0f-1a2b3c4d5e6f'

      it('verifies a legacy UUID key and backfills its sha256 hash', async () => {
        const { service, apiKeyModel } = build()
        const legacy = {
          _id: 'key_uuid',
          user: 'user_1',
          apiKey: `${uuidKey.substring(0, 17)}${'*'.repeat(18)}`,
          hashedApiKey: bcrypt.hashSync(uuidKey, 4),
        }
        apiKeyModel.findOne
          .mockResolvedValueOnce(null) // sha256 miss
          .mockResolvedValueOnce(legacy) // masked hit

        await expect(service.verifyApiKey(uuidKey)).resolves.toBe(legacy)
        expect(apiKeyModel.findOne).toHaveBeenNthCalledWith(
          2,
          expect.objectContaining({ apiKey: legacy.apiKey }),
        )
        expect(apiKeyModel.updateOne).toHaveBeenCalledWith(
          { _id: 'key_uuid' },
          { $set: { hashedApiKeySha256: sha256(uuidKey) } },
        )
      })

      it.each([
        ['one character', 'a'],
        ['a short hex string', '3f2a9c1e'],
        ['16 characters of a UUID', uuidKey.substring(0, 16)],
        ['an uppercase UUID', uuidKey.toUpperCase()],
        ['a UUID after a space', ` ${uuidKey}`],
        ['a UUID without dashes', uuidKey.replace(/-/g, '')],
        ['a wrong prefix case', 'TXB_' + 'a'.repeat(32)],
        ['a short current-format key', 'txb_' + 'a'.repeat(12)],
        [
          'a symbol in the first 17 characters',
          'txb_' + 'a'.repeat(12) + '-' + 'a'.repeat(19),
        ],
        ['a scheme in front of the key', `Bearer ${raw}`],
        ['a long string', 'x'.repeat(5000)],
      ])('skips the legacy lookup for %s', async (_name, key) => {
        const { service, apiKeyModel } = build()
        apiKeyModel.findOne.mockResolvedValue(null)
        const compare = jest.mocked(bcrypt.compare)
        compare.mockClear()

        await expect(service.verifyApiKey(key)).resolves.toBeNull()
        // Only the sha256 lookup ran
        expect(apiKeyModel.findOne).toHaveBeenCalledTimes(1)
        expect(apiKeyModel.findOne).toHaveBeenCalledWith({
          hashedApiKeySha256: sha256(key),
        })
        expect(compare).not.toHaveBeenCalled()
      })

      it.each([
        ['one character', 'a'],
        ['a custom format', 'my-own-key-format-0001'],
        ['an uppercase UUID', uuidKey.toUpperCase()],
      ])('still resolves %s through the sha256 index', async (_name, key) => {
        const { service, apiKeyModel } = build()
        const stored = { _id: 'key_1', user: 'user_1', revokedAt: null }
        apiKeyModel.findOne.mockResolvedValueOnce(stored)

        await expect(service.verifyApiKey(key)).resolves.toBe(stored)
        expect(apiKeyModel.findOne).toHaveBeenCalledWith({
          hashedApiKeySha256: sha256(key),
        })
      })

      it('runs the legacy lookup for 17 characters that start like a stored key', async () => {
        const { service, apiKeyModel } = build()
        apiKeyModel.findOne.mockResolvedValue(null)

        await expect(
          service.verifyApiKey(uuidKey.substring(0, 17)),
        ).resolves.toBeNull()
        // sha256, masked and prefix lookups, as before the check existed
        expect(apiKeyModel.findOne).toHaveBeenCalledTimes(3)
      })

      it('tells a key that starts like a stored one from one that does not', () => {
        expect(canUseLegacyKeyLookup('a')).toBe(false)
        expect(canUseLegacyKeyLookup('')).toBe(false)
        expect(canUseLegacyKeyLookup(uuidKey)).toBe(true)
        expect(canUseLegacyKeyLookup(raw)).toBe(true)
      })

      it('accepts every key the service generates', async () => {
        const { service } = build()
        // Each key costs one bcrypt hash, so keep the count small
        for (let i = 0; i < 10; i++) {
          const { apiKey } = await service.generateApiKey({
            _id: 'user_1',
          } as any)
          expect(canUseLegacyKeyLookup(apiKey)).toBe(true)
        }
      })

      it('accepts every character a generated key can hold', () => {
        const alphabet =
          'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'
        for (let i = 0; i + 13 <= alphabet.length; i++) {
          const key = 'txb_' + alphabet.substring(i, i + 13) + 'a'.repeat(19)
          expect(canUseLegacyKeyLookup(key)).toBe(true)
        }
      })

      it('accepts every UUID in the format legacy keys used', () => {
        for (let i = 0; i < 2000; i++) {
          expect(canUseLegacyKeyLookup(randomUUID())).toBe(true)
        }
      })
    })

    afterEach(() => jest.restoreAllMocks())
  })

  describe('getUserApiKeys', () => {
    it('excludes both credential digests from the projection', async () => {
      const { service, apiKeyModel } = build()
      apiKeyModel.find = jest.fn().mockResolvedValue([])

      await service.getUserApiKeys({ _id: 'user_1' } as any)

      const projection = apiKeyModel.find.mock.calls[0][1]
      expect(projection).toContain('-hashedApiKey')
      expect(projection).toContain('-hashedApiKeySha256')
      expect(projection).toContain('-deviceLink')
      expect(projection).toContain('-appConnection')
      expect(projection).not.toContain('keyTail')
    })
  })

  describe('getUserApiKeysWithDevices', () => {
    const ApiKeyModel = mongoose.model(
      'AuthServiceKeyDevicesSpec',
      ApiKeySchema,
    )
    // A stored key as the database returns it
    const stored = (fields: Record<string, unknown>) =>
      ApiKeyModel.hydrate(fields)
    const userId = new mongoose.Types.ObjectId()
    const activeKeyId = new mongoose.Types.ObjectId()
    const otherKeyId = new mongoose.Types.ObjectId()
    const revokedKeyId = new mongoose.Types.ObjectId()
    const keys = () => [
      stored({ _id: activeKeyId, name: 'Phone key', apiKey: 'tb_abc******' }),
      stored({ _id: otherKeyId, name: 'Server key', apiKey: 'tb_def******' }),
      stored({
        _id: revokedKeyId,
        name: 'Old key',
        apiKey: 'tb_ghi******',
        revokedAt: new Date('2026-09-01T00:00:00.000Z'),
      }),
    ]
    const lastHeartbeat = new Date('2026-11-10T00:00:00.000Z')
    // The reply as the client receives it
    const asJson = (value: unknown) => JSON.parse(JSON.stringify(value))

    const setup = (devices: any[], apiKeys = keys()) => {
      const built = build()
      built.apiKeyModel.find = jest.fn().mockResolvedValue(apiKeys)
      built.deviceModel.find = jest
        .fn()
        .mockReturnValue({ lean: jest.fn().mockResolvedValue(devices) })
      return built
    }

    afterEach(() => jest.useRealTimers())

    it('lists the recent devices of each active key in one device query', async () => {
      const { service, deviceModel } = setup([
        {
          _id: 'device_1',
          name: 'Office phone',
          brand: 'google',
          model: 'Pixel 7',
          lastHeartbeat,
          apiKey: activeKeyId,
        },
      ])

      const result = asJson(
        await service.getUserApiKeysWithDevices({ _id: userId } as any, 'all'),
      )

      expect(deviceModel.find).toHaveBeenCalledTimes(1)
      const [filter, projection] = deviceModel.find.mock.calls[0]
      expect(filter.user).toBe(userId)
      expect(filter.apiKey.$in).toEqual([activeKeyId, otherKeyId])
      expect(projection).toContain('apiKey')
      expect(projection).not.toContain('fcmToken')

      expect(result[0].devices).toEqual([
        {
          _id: 'device_1',
          name: 'Office phone',
          brand: 'google',
          model: 'Pixel 7',
          lastHeartbeat: lastHeartbeat.toISOString(),
        },
      ])
      expect(result[1].devices).toEqual([])
      expect(result[2]).not.toHaveProperty('devices')
    })

    it('returns the key tail of active and revoked keys', async () => {
      const { service } = setup(
        [],
        [
          stored({ _id: activeKeyId, apiKey: 'tb_abc******', keyTail: 'Zr4m' }),
          stored({
            _id: revokedKeyId,
            apiKey: 'tb_ghi******',
            keyTail: 'x2Lq',
            revokedAt: new Date('2026-09-01T00:00:00.000Z'),
          }),
        ],
      )

      const result = asJson(
        await service.getUserApiKeysWithDevices({ _id: userId } as any, 'all'),
      )

      expect(result.map((apiKey: any) => apiKey.keyTail)).toEqual(['Zr4m', 'x2Lq'])
    })

    it('counts a device as recent from exactly 7 days before now', async () => {
      const now = new Date('2026-11-12T12:00:00.000Z')
      jest.useFakeTimers({ now })
      const { service, deviceModel } = setup([])

      await service.getUserApiKeysWithDevices({ _id: userId } as any)

      const [filter] = deviceModel.find.mock.calls[0]
      expect(filter.lastHeartbeat).toEqual({
        $gte: new Date('2026-11-05T12:00:00.000Z'),
      })
    })

    it('keeps the schema defaults of an older key', async () => {
      const { service } = setup(
        [],
        [stored({ _id: activeKeyId, apiKey: 'tb_abc******' })],
      )

      const [apiKey] = asJson(
        await service.getUserApiKeysWithDevices({ _id: userId } as any),
      )

      expect(apiKey).toEqual({
        _id: String(activeKeyId),
        apiKey: 'tb_abc******',
        name: 'API Key',
        usageCount: 0,
        devices: [],
      })
    })

    it('answers a hand-made key with exactly the fields it had before sign-in keys', async () => {
      const at = new Date('2026-11-01T00:00:00.000Z')
      const { service } = setup(
        [],
        [
          stored({
            _id: activeKeyId,
            apiKey: 'txb_abc******',
            name: 'Server key',
            user: userId,
            usageCount: 4,
            lastUsedAt: at,
            createdAt: at,
            updatedAt: at,
          }),
        ],
      )

      const [apiKey] = asJson(await service.getUserApiKeysWithDevices({ _id: userId } as any))

      expect(apiKey).toEqual({
        _id: String(activeKeyId),
        apiKey: 'txb_abc******',
        name: 'Server key',
        user: String(userId),
        usageCount: 4,
        lastUsedAt: at.toISOString(),
        createdAt: at.toISOString(),
        updatedAt: at.toISOString(),
        devices: [],
      })
    })

    it('names the device of a phone sign-in key and never the request it came from', async () => {
      const linkedId = new mongoose.Types.ObjectId()
      const signInKey = stored({
        _id: otherKeyId,
        apiKey: 'txb_def******',
        name: 'Device sign-in: Pixel 8',
        source: 'device-link',
        linkedDevice: linkedId,
      })
      const revokedSignIn = stored({
        _id: revokedKeyId,
        apiKey: 'txb_ghi******',
        source: 'device-link',
        linkedDevice: new mongoose.Types.ObjectId(),
        revokedAt: new Date('2026-09-01T00:00:00.000Z'),
      })
      const { service, deviceModel } = setup(
        [
          {
            _id: linkedId,
            name: 'Pixel 8',
            brand: 'Google',
            model: 'Pixel 8',
            lastHeartbeat,
            enabled: true,
            apiKey: otherKeyId,
          },
        ],
        [stored({ _id: activeKeyId, apiKey: 'txb_abc******' }), signInKey, revokedSignIn],
      )

      const [handMade, phone, revoked] = asJson(
        await service.getUserApiKeysWithDevices({ _id: userId } as any, 'all'),
      )

      expect(handMade).not.toHaveProperty('source')
      expect(handMade).not.toHaveProperty('linkedDevice')
      expect(phone.source).toBe('device-link')
      expect(phone.linkedDevice).toEqual({
        _id: String(linkedId),
        name: 'Pixel 8',
        brand: 'Google',
        model: 'Pixel 8',
        lastHeartbeat: lastHeartbeat.toISOString(),
        enabled: true,
      })
      expect(revoked.linkedDevice).toBeNull()
      const [filter, projection] = deviceModel.find.mock.calls[0]
      expect(filter.user).toBe(userId)
      expect(projection).toBe('_id name brand model lastHeartbeat enabled')
      for (const key of [handMade, phone, revoked]) expect(key).not.toHaveProperty('deviceLink')
    })

    it('never returns the recorded key id inside a device entry', async () => {
      const { service } = setup([
        {
          _id: 'device_1',
          model: 'Pixel 7',
          lastHeartbeat,
          apiKey: activeKeyId,
        },
      ])

      const result = asJson(
        await service.getUserApiKeysWithDevices({ _id: userId } as any),
      )

      expect(result[0].devices[0]).not.toHaveProperty('apiKey')
    })

    it('skips the device query when no key is active', async () => {
      const { service, deviceModel } = setup([], [keys()[2]])

      await service.getUserApiKeysWithDevices({ _id: userId } as any, 'revoked')

      expect(deviceModel.find).not.toHaveBeenCalled()
    })

    it('names the app of an app connection key, and hides the connection id', async () => {
      const connectionId = new mongoose.Types.ObjectId()
      const appKey = stored({
        _id: otherKeyId,
        name: 'Cursor',
        apiKey: 'txb_def******',
        source: 'app-connection',
      })
      const lostKey = stored({
        _id: revokedKeyId,
        name: 'Gone (unconfirmed)',
        apiKey: 'txb_ghi******',
        source: 'app-connection',
      })
      const { service, appConnectionModel, apiKeyModel } = setup(
        [],
        [stored({ _id: activeKeyId, apiKey: 'txb_abc******' }), appKey, lostKey],
      )
      appConnectionModel.find = jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue([
          {
            _id: connectionId,
            apiKey: otherKeyId,
            appName: 'Cursor',
            nameConfirmed: false,
            kind: 'app',
            returnHost: 'anysphere.cursor-mcp',
          },
        ]),
      })

      const [handMade, app, lost] = asJson(
        await service.getUserApiKeysWithDevices({ _id: userId } as any, 'all'),
      )

      expect(handMade).not.toHaveProperty('app')
      expect(app.source).toBe('app-connection')
      expect(app.app).toEqual({
        name: 'Cursor',
        confirmed: false,
        kind: 'app',
        returnHost: 'anysphere.cursor-mcp',
        isZapier: false,
      })
      expect(lost.app).toBeNull()
      const [filter, projection] = appConnectionModel.find.mock.calls[0]
      expect(filter).toEqual({ user: userId, apiKey: { $in: [otherKeyId, revokedKeyId] } })
      expect(projection).not.toContain('collectTokenSha256')
      expect(apiKeyModel.find.mock.calls[0][1]).toContain('-appConnection')
      for (const key of [handMade, app, lost]) expect(key).not.toHaveProperty('appConnection')
    })

    it('marks the Zapier app by its clientKey, never by its name', async () => {
      const zapierKey = stored({
        _id: otherKeyId,
        apiKey: 'txb_def******',
        source: 'app-connection',
      })
      const { service, appConnectionModel } = setup([], [zapierKey])
      const isZapier = async (clientKey: string) => {
        appConnectionModel.find = jest.fn().mockReturnValue({
          lean: jest
            .fn()
            .mockResolvedValue([{ apiKey: otherKeyId, appName: 'Zapier', clientKey }]),
        })
        const [key] = asJson(
          await service.getUserApiKeysWithDevices({ _id: userId } as any, 'all'),
        )
        expect(key.app).not.toHaveProperty('clientKey')
        return key.app.isZapier
      }
      await expect(isZapier(ZAPIER_CLIENT_KEY)).resolves.toBe(true)
      await expect(isZapier('another-client-key')).resolves.toBe(false)
    })

    it('skips the app query when no key is an app connection key', async () => {
      const { service, appConnectionModel } = setup([])

      await service.getUserApiKeysWithDevices({ _id: userId } as any, 'all')

      expect(appConnectionModel.find).not.toHaveBeenCalled()
    })
  })

  describe('app connection keys', () => {
    it('stores a key tied to its connection, with hashes only, and no milestone', async () => {
      const { service, apiKeyModel, usersService } = build()
      const id = new mongoose.Types.ObjectId()
      apiKeyModel.create = jest.fn(async (doc: any) => ({ ...doc, _id: id }))
      const userId = new mongoose.Types.ObjectId()
      const connectionId = new mongoose.Types.ObjectId()

      const key = await service.createAppConnectionKey(userId, connectionId, 'Claude')

      expect(key.id).toBe(id)
      expect(key.apiKey).toMatch(/^txb_[A-Za-z0-9]{32}$/)
      const [doc] = apiKeyModel.create.mock.calls[0]
      expect(doc).toMatchObject({
        keyTail: key.apiKey.slice(-4),
        name: 'Claude',
        user: userId,
        source: 'app-connection',
        appConnection: connectionId,
        hashedApiKeySha256: createHash('sha256').update(key.apiKey).digest('hex'),
      })
      expect(doc).not.toHaveProperty('linkedDevice')
      expect(doc).not.toHaveProperty('appScope')
      expect(doc.apiKey).toBe(`${key.apiKey.slice(0, 17)}${'*'.repeat(18)}`)
      expect(JSON.stringify(doc)).not.toContain(key.apiKey)
      expect(usersService.markMilestone).not.toHaveBeenCalled()
    })

    it('stores the scope of a key that has one', async () => {
      const { service, apiKeyModel } = build()
      apiKeyModel.create = jest.fn(async (doc: any) => ({ ...doc, _id: new mongoose.Types.ObjectId() }))
      const id = new mongoose.Types.ObjectId()

      await service.createAppConnectionKey(id, id, 'Google Sheets', 'sheets')

      expect(apiKeyModel.create.mock.calls[0][0]).toMatchObject({
        source: 'app-connection',
        appScope: 'sheets',
      })
    })
  })

  describe('phone sign-in keys', () => {
    it('stores a key tied to its device and request, with hashes only, and no milestone', async () => {
      const { service, apiKeyModel, usersService } = build()
      const id = new mongoose.Types.ObjectId()
      apiKeyModel.create = jest.fn(async (doc: any) => ({ ...doc, _id: id }))
      const userId = new mongoose.Types.ObjectId()
      const deviceId = new mongoose.Types.ObjectId()
      const linkId = new mongoose.Types.ObjectId()

      const key = await service.createSignInKey(userId, deviceId, 'Device sign-in: Pixel 8', linkId)

      expect(key.id).toBe(id)
      expect(key.apiKey).toMatch(/^txb_[A-Za-z0-9]{32}$/)
      const [doc] = apiKeyModel.create.mock.calls[0]
      expect(doc).toMatchObject({
        keyTail: key.apiKey.slice(-4),
        name: 'Device sign-in: Pixel 8',
        user: userId,
        source: 'device-link',
        linkedDevice: deviceId,
        deviceLink: linkId,
        hashedApiKeySha256: createHash('sha256').update(key.apiKey).digest('hex'),
      })
      expect(doc.apiKey).toBe(`${key.apiKey.slice(0, 17)}${'*'.repeat(18)}`)
      expect(JSON.stringify(doc)).not.toContain(key.apiKey)
      expect(usersService.markMilestone).not.toHaveBeenCalled()
    })

    it('revokes the live keys of one request made before the one handed out', async () => {
      const { service, apiKeyModel } = build()
      apiKeyModel.updateMany = jest.fn().mockResolvedValue({})
      const keptAt = new Date('2026-11-26T12:00:00.000Z')
      apiKeyModel.findById = jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue({ createdAt: keptAt }),
      })
      const linkId = new mongoose.Types.ObjectId()
      const keepId = new mongoose.Types.ObjectId()

      await service.revokeOtherLinkKeys(linkId, keepId)

      expect(apiKeyModel.findById).toHaveBeenCalledWith(keepId, 'createdAt')
      const [filter, update] = apiKeyModel.updateMany.mock.calls[0]
      expect(filter).toEqual({
        deviceLink: linkId,
        _id: { $ne: keepId },
        $and: [
          { $or: [{ revokedAt: { $exists: false } }, { revokedAt: null }] },
          // A key made in the same millisecond counts as older only with a lower id
          { $or: [{ createdAt: { $lt: keptAt } }, { createdAt: keptAt, _id: { $lt: keepId } }] },
        ],
      })
      expect(Object.keys(update)).toEqual(['$set'])
      expect(update.$set.revokedAt).toBeInstanceOf(Date)
    })

    it('revokes nothing when the kept key is gone', async () => {
      const { service, apiKeyModel } = build()
      apiKeyModel.updateMany = jest.fn()
      apiKeyModel.findById = jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue(null) })

      await service.revokeOtherLinkKeys(new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId())
      await service.revokeOtherSignInKeys(new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId())

      expect(apiKeyModel.updateMany).not.toHaveBeenCalled()
    })

    it('revokes every other live key of one request, whatever its age', async () => {
      const { service, apiKeyModel } = build()
      apiKeyModel.updateMany = jest.fn().mockResolvedValue({})
      const linkId = new mongoose.Types.ObjectId()
      const keepId = new mongoose.Types.ObjectId()

      await service.revokeAllOtherLinkKeys(linkId, keepId)

      expect(apiKeyModel.updateMany.mock.calls[0][0]).toEqual({
        deviceLink: linkId,
        _id: { $ne: keepId },
        $or: [{ revokedAt: { $exists: false } }, { revokedAt: null }],
      })
    })

    it('lowers the phone id mark of the device when the account revokes its sign-in key', async () => {
      const { service, apiKeyModel, deviceModel } = build()
      const deviceId = new mongoose.Types.ObjectId()
      deviceModel.updateOne = jest.fn().mockResolvedValue({})
      const keyId = new mongoose.Types.ObjectId()
      const signInKey = {
        _id: keyId,
        user: 'user_1',
        source: 'device-link',
        linkedDevice: deviceId,
        save: jest.fn().mockResolvedValue(undefined),
      }
      apiKeyModel.findById = jest.fn().mockResolvedValueOnce(signInKey)

      await service.revokeApiKey(String(new mongoose.Types.ObjectId()))

      expect(signInKey.save).toHaveBeenCalled()
      // Only while the device still names this key
      expect(deviceModel.updateOne).toHaveBeenCalledWith(
        { _id: deviceId, phoneIdSource: 'sign-in', apiKey: keyId },
        { $set: { phoneIdSource: 'heartbeat' } },
        { timestamps: false },
      )
    })

    it('touches no device when the account revokes a hand-made key', async () => {
      const { service, apiKeyModel, deviceModel } = build()
      deviceModel.updateOne = jest.fn()
      apiKeyModel.findById = jest.fn().mockResolvedValueOnce({
        user: 'user_1',
        save: jest.fn().mockResolvedValue(undefined),
      })

      await service.revokeApiKey(String(new mongoose.Types.ObjectId()))

      expect(deviceModel.updateOne).not.toHaveBeenCalled()
    })

    it('tells whether a key is still live', async () => {
      const { service, apiKeyModel } = build()
      const keyId = new mongoose.Types.ObjectId()
      apiKeyModel.exists = jest.fn().mockResolvedValueOnce({ _id: keyId }).mockResolvedValueOnce(null)

      await expect(service.isKeyLive(keyId)).resolves.toBe(true)
      await expect(service.isKeyLive(keyId)).resolves.toBe(false)
      expect(apiKeyModel.exists).toHaveBeenCalledWith({
        _id: keyId,
        $or: [{ revokedAt: { $exists: false } }, { revokedAt: null }],
      })
    })
  })

  describe('findSignInKeyIds', () => {
    it('returns the ids of the user keys that are phone sign-in keys, revoked or not', async () => {
      const { service, apiKeyModel } = build()
      const keyId = new mongoose.Types.ObjectId()
      apiKeyModel.find = jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue([{ _id: keyId }]),
      })

      const ids = await service.findSignInKeyIds('user_1', [keyId, 'other'])

      expect(apiKeyModel.find).toHaveBeenCalledWith(
        { _id: { $in: [keyId, 'other'] }, user: 'user_1', source: 'device-link' },
        '_id',
      )
      expect([...ids]).toEqual([String(keyId)])
    })
  })

  describe('sign-in key revocation', () => {
    it('revokes the live sign-in keys of a device made before the one to keep, or all of them', async () => {
      const { service, apiKeyModel } = build()
      apiKeyModel.updateMany = jest.fn().mockResolvedValue({})
      const keptAt = new Date('2026-11-26T12:00:00.000Z')
      apiKeyModel.findById = jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue({ createdAt: keptAt }),
      })
      const deviceId = new mongoose.Types.ObjectId()
      const keepId = new mongoose.Types.ObjectId()

      await service.revokeOtherSignInKeys(deviceId, keepId)
      await service.revokeSignInKeysOfDevice(deviceId)

      const [[keepFilter, update], [allFilter]] = apiKeyModel.updateMany.mock.calls
      expect(keepFilter).toEqual({
        source: 'device-link',
        linkedDevice: deviceId,
        _id: { $ne: keepId },
        $and: [
          { $or: [{ revokedAt: { $exists: false } }, { revokedAt: null }] },
          { $or: [{ createdAt: { $lt: keptAt } }, { createdAt: keptAt, _id: { $lt: keepId } }] },
        ],
      })
      expect(update.$set.revokedAt).toBeInstanceOf(Date)
      expect(update.$set).not.toHaveProperty('revokedFor')
      expect(allFilter).not.toHaveProperty('_id')
      expect(allFilter).not.toHaveProperty('createdAt')
      expect(allFilter).toMatchObject({ source: 'device-link', linkedDevice: deviceId })
      expect(apiKeyModel.updateMany.mock.calls[1][1].$set).not.toHaveProperty('revokedFor')
    })

    it('revokes with one given time, so a takeover can find the keys it revoked', async () => {
      const { service, apiKeyModel } = build()
      apiKeyModel.updateMany = jest.fn().mockResolvedValue({})
      apiKeyModel.findById = jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue({ createdAt: new Date() }),
      })
      const at = new Date('2026-12-01T00:00:00Z')

      await service.revokeOtherSignInKeys(new mongoose.Types.ObjectId(), new mongoose.Types.ObjectId(), at)

      expect(apiKeyModel.updateMany.mock.calls[0][1]).toEqual({ $set: { revokedAt: at } })
    })

    it('marks only the given keys that the takeover revoked, and clears one mark', async () => {
      const { service, apiKeyModel } = build()
      apiKeyModel.updateMany = jest.fn().mockResolvedValue({})
      apiKeyModel.updateOne = jest.fn().mockResolvedValue({})
      const at = new Date('2026-12-01T00:00:00Z')
      const ids = [new mongoose.Types.ObjectId()]

      await service.markReplacedSignInKeys([], at)
      expect(apiKeyModel.updateMany).not.toHaveBeenCalled()
      await service.markReplacedSignInKeys(ids, at)
      expect(apiKeyModel.updateMany).toHaveBeenCalledWith(
        { _id: { $in: ids }, source: 'device-link', revokedAt: at },
        { $set: { revokedFor: 'replaced-install' } },
      )

      await service.clearReplacedMark(ids[0])
      expect(apiKeyModel.updateOne).toHaveBeenCalledWith(
        { _id: ids[0], revokedFor: 'replaced-install' },
        { $unset: { revokedFor: 1 } },
      )
    })

    it('removes the takeover mark when the account revokes the key itself', async () => {
      const { service, apiKeyModel, deviceModel } = build()
      deviceModel.updateOne = jest.fn().mockResolvedValue({})
      const signInKey: any = {
        user: 'user_1',
        source: 'device-link',
        linkedDevice: new mongoose.Types.ObjectId(),
        revokedAt: new Date('2026-12-01T00:00:00Z'),
        revokedFor: 'replaced-install',
        save: jest.fn().mockResolvedValue(undefined),
      }
      apiKeyModel.findById = jest.fn().mockResolvedValueOnce(signInKey)

      await service.revokeApiKey(String(new mongoose.Types.ObjectId()))

      expect(signInKey.revokedFor).toBeUndefined()
      expect(signInKey.revokedAt).toBeInstanceOf(Date)
      expect(signInKey.save).toHaveBeenCalled()
    })

    describe('serving time of a key revoked by a takeover', () => {
      const DAY = 24 * 60 * 60 * 1000
      const deviceId = new mongoose.Types.ObjectId()
      const key = (daysAgo: number) => ({
        user: 'user_1',
        linkedDevice: deviceId,
        revokedAt: new Date(Date.now() - daysAgo * DAY),
      })
      const withDevice = (device: unknown) => {
        const built = build()
        built.deviceModel.findOne = jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue(device) })
        return built
      }
      afterEach(() => {
        delete process.env.REPLACED_KEY_SERVE_DAYS
        setPlatformValues({})
      })

      it('serves for 90 days by default, then stops', async () => {
        const { service, deviceModel } = withDevice({ _id: deviceId })
        await expect(service.replacedKeyServes(key(89))).resolves.toBe(true)
        await expect(service.replacedKeyServes(key(91))).resolves.toBe(false)
        expect(deviceModel.findOne).toHaveBeenCalledWith({ _id: deviceId, user: 'user_1' }, 'configOverrides')
      })

      it('follows the platform value and a device override', async () => {
        setPlatformValues({ replacedKeyServeDays: 10 })
        await expect(withDevice({ _id: deviceId }).service.replacedKeyServes(key(11))).resolves.toBe(false)
        const override = withDevice({ _id: deviceId, configOverrides: { replacedKeyServeDays: 30 } })
        await expect(override.service.replacedKeyServes(key(11))).resolves.toBe(true)
        const off = withDevice({ _id: deviceId, configOverrides: { replacedKeyServeDays: 0 } })
        await expect(off.service.replacedKeyServes(key(0))).resolves.toBe(false)
      })

      it('stops when the device is gone from the user, or the key has no device', async () => {
        await expect(withDevice(null).service.replacedKeyServes(key(1))).resolves.toBe(false)
        const { service, deviceModel } = withDevice({ _id: deviceId })
        await expect(service.replacedKeyServes({ ...key(1), linkedDevice: 'bad' })).resolves.toBe(false)
        await expect(service.replacedKeyServes({ ...key(1), revokedAt: null })).resolves.toBe(false)
        expect(deviceModel.findOne).not.toHaveBeenCalled()
      })
    })
  })

  describe('findActiveApiKeyIds', () => {
    it('returns the ids of the user keys that are not revoked', async () => {
      const { service, apiKeyModel } = build()
      const activeKeyId = new mongoose.Types.ObjectId()
      const revokedKeyId = new mongoose.Types.ObjectId()
      apiKeyModel.find = jest.fn().mockReturnValue({
        lean: jest.fn().mockResolvedValue([{ _id: activeKeyId }]),
      })

      const result = await service.findActiveApiKeyIds('user_1', [
        activeKeyId,
        revokedKeyId,
      ])

      const [filter] = apiKeyModel.find.mock.calls[0]
      expect(filter._id.$in).toEqual([activeKeyId, revokedKeyId])
      expect(filter.user).toBe('user_1')
      expect(filter.$or).toEqual([
        { revokedAt: { $exists: false } },
        { revokedAt: null },
      ])
      expect(result).toEqual(new Set([String(activeKeyId)]))
    })
  })

  describe('deleteApiKey', () => {
    const apiKeyId = '507f1f77bcf86cd799439011'
    const userId = '507f1f77bcf86cd799439012'
    const revokedKey = {
      _id: apiKeyId,
      user: userId,
      name: 'Server key',
      apiKey: 'txb_abc123******',
      hashedApiKey: 'bcrypt-hash',
      hashedApiKeySha256: 'sha-hash',
      usageCount: 128,
      revokedAt: new Date('2026-09-01T00:00:00.000Z'),
    }
    const leanFindOne = (model: any, value: any) =>
      model.findOne.mockReturnValue({
        lean: jest.fn().mockResolvedValue(value),
      })

    it('keeps the whole key document before deleting it', async () => {
      const { service, apiKeyModel, apiKeyTombstoneModel } = build()
      leanFindOne(apiKeyModel, revokedKey)

      await service.deleteApiKey(apiKeyId)

      const [filter, update, options] =
        apiKeyTombstoneModel.updateOne.mock.calls[0]
      expect(filter.apiKeyId.toString()).toBe(apiKeyId)
      expect(update.$setOnInsert.apiKey).toEqual(revokedKey)
      expect(update.$setOnInsert.userId).toBe(userId)
      expect(update.$setOnInsert.deletedAt).toBeInstanceOf(Date)
      expect(options).toEqual({ upsert: true })
      expect(String(apiKeyModel.deleteOne.mock.calls[0][0]._id)).toBe(apiKeyId)
      expect(apiKeyTombstoneModel.updateOne.mock.invocationCallOrder[0]).toBeLessThan(
        apiKeyModel.deleteOne.mock.invocationCallOrder[0],
      )
    })

    it('takes back the record when the delete fails', async () => {
      const { service, apiKeyModel, apiKeyTombstoneModel } = build()
      leanFindOne(apiKeyModel, revokedKey)
      apiKeyModel.deleteOne.mockRejectedValueOnce(new Error('write failed'))

      await expect(service.deleteApiKey(apiKeyId)).rejects.toThrow('write failed')

      expect(String(apiKeyTombstoneModel.deleteOne.mock.calls[0][0].apiKeyId)).toBe(
        apiKeyId,
      )
    })

    it('keeps the record when the delete landed before the error', async () => {
      const { service, apiKeyModel, apiKeyTombstoneModel } = build()
      leanFindOne(apiKeyModel, revokedKey)
      apiKeyModel.deleteOne.mockRejectedValueOnce(new Error('write failed'))
      // The key is gone, so the record is the only copy left.
      apiKeyModel.exists.mockResolvedValueOnce(null)

      await expect(service.deleteApiKey(apiKeyId)).rejects.toThrow('write failed')
      expect(apiKeyTombstoneModel.deleteOne).not.toHaveBeenCalled()
    })

    it('keeps an earlier record when a retry fails', async () => {
      const { service, apiKeyModel, apiKeyTombstoneModel } = build()
      leanFindOne(apiKeyModel, revokedKey)
      // Matched, not inserted: the record predates this call.
      apiKeyTombstoneModel.updateOne.mockResolvedValueOnce({ upsertedCount: 0 })
      apiKeyModel.deleteOne.mockRejectedValueOnce(new Error('write failed'))

      await expect(service.deleteApiKey(apiKeyId)).rejects.toThrow('write failed')
      expect(apiKeyTombstoneModel.deleteOne).not.toHaveBeenCalled()
    })

    it('records nothing when the key does not exist', async () => {
      const { service, apiKeyModel, apiKeyTombstoneModel } = build()
      leanFindOne(apiKeyModel, null)

      await expect(service.deleteApiKey(apiKeyId)).rejects.toThrow(HttpException)
      expect(apiKeyTombstoneModel.updateOne).not.toHaveBeenCalled()
      expect(apiKeyModel.deleteOne).not.toHaveBeenCalled()
    })

    it('never queries with an id that is not an ObjectId', async () => {
      const { service, apiKeyModel, apiKeyTombstoneModel } = build()

      await expect(service.deleteApiKey('not-an-id')).rejects.toThrow(HttpException)
      expect(apiKeyModel.findOne).not.toHaveBeenCalled()
      expect(apiKeyTombstoneModel.updateOne).not.toHaveBeenCalled()
      expect(apiKeyModel.deleteOne).not.toHaveBeenCalled()
    })

    it('records nothing when the key is still active', async () => {
      const { service, apiKeyModel, apiKeyTombstoneModel } = build()
      leanFindOne(apiKeyModel, { ...revokedKey, revokedAt: undefined })

      await expect(service.deleteApiKey(apiKeyId)).rejects.toThrow(HttpException)
      expect(apiKeyTombstoneModel.updateOne).not.toHaveBeenCalled()
      expect(apiKeyModel.deleteOne).not.toHaveBeenCalled()
    })
  })

  describe('findActiveApiKeyByClientKey', () => {
    const revokedClause = {
      $or: [{ revokedAt: null }, { revokedAt: { $exists: false } }],
    }

    it('resolves via the exact masked match when one exists', async () => {
      const { service, apiKeyModel } = build()
      const hit = { apiKey: 'masked', user: 'user_1' }
      apiKeyModel.findOne.mockResolvedValueOnce(hit)

      const raw = 'abcdefghijklmnopqrstuvwxyz'
      const found = await service.findActiveApiKeyByClientKey(raw)

      expect(found).toBe(hit)
      expect(apiKeyModel.findOne).toHaveBeenCalledTimes(1)
      expect(apiKeyModel.findOne).toHaveBeenCalledWith({
        apiKey: `${raw.substring(0, 17)}${'*'.repeat(18)}`,
        ...revokedClause,
      })
    })

    it('falls back to a prefix regex when there is no masked match', async () => {
      const { service, apiKeyModel } = build()
      const hit = { apiKey: 'legacy', user: 'user_1' }
      apiKeyModel.findOne.mockResolvedValueOnce(null).mockResolvedValueOnce(hit)

      const raw = 'abcdefghijklmnopqrstuvwxyz'
      const found = await service.findActiveApiKeyByClientKey(raw)

      expect(found).toBe(hit)
      expect(apiKeyModel.findOne).toHaveBeenCalledTimes(2)
      const fallbackArg = apiKeyModel.findOne.mock.calls[1][0]
      expect(fallbackArg.apiKey.$regex).toBeInstanceOf(RegExp)
      // A legitimate prefix matches its own masked value.
      expect(fallbackArg.apiKey.$regex.test(raw.substring(0, 17))).toBe(true)
      // The revoked-key exclusion is applied on both lookups.
      expect(fallbackArg.$or).toEqual(revokedClause.$or)
    })

    it('does not throw when the key contains regex metacharacters', async () => {
      const { service, apiKeyModel } = build()
      apiKeyModel.findOne.mockResolvedValue(null) // no masked hit -> regex fallback

      const raw = '((((' + 'x'.repeat(20)
      await expect(service.findActiveApiKeyByClientKey(raw)).resolves.toBeNull()

      // The prefix is escaped before it reaches the RegExp, so the parens are
      // literal and the pattern compiles instead of throwing SyntaxError.
      const fallbackArg = apiKeyModel.findOne.mock.calls[1][0]
      expect(fallbackArg.apiKey.$regex.source).toContain('\\(')
    })
  })

  describe('login', () => {
    const attempt = async (
      stored: Record<string, unknown>,
      password?: string,
    ) => {
      const { service, usersService } = build()
      usersService.findOneWithPassword.mockResolvedValue({
        _id: 'user_1',
        email: 'ada@example.com',
        save: jest.fn().mockResolvedValue(undefined),
        ...stored,
      })
      return service.login({
        email: 'ada@example.com',
        password,
        turnstileToken: 'token',
      })
    }

    it.each([
      ['an account with no stored password', {}, 'any-password'],
      ['a request with no password', { password: bcrypt.hashSync('right', 4) }, undefined],
      ['a wrong password', { password: bcrypt.hashSync('right', 4) }, 'wrong'],
    ])('answers 401 for %s', async (_name, stored, password) => {
      await expect(attempt(stored, password)).rejects.toMatchObject({
        status: 401,
      })
    })
  })

  describe('changePassword', () => {
    it('answers 400 for an account with no stored password', async () => {
      const { service, usersService } = build()
      const stored = { _id: 'user_1', save: jest.fn() }
      usersService.findOneWithPassword.mockResolvedValue(stored)

      await expect(
        service.changePassword(
          { oldPassword: 'any', newPassword: 'a-brand-new-password' },
          { _id: 'user_1' } as any,
        ),
      ).rejects.toMatchObject({ status: 400 })
      expect(stored.save).not.toHaveBeenCalled()
    })

    const withOldPassword = async (old: string) => {
      const ctx = build()
      const stored = {
        _id: 'user_1',
        password: bcrypt.hashSync(old, 10),
        save: jest.fn().mockResolvedValue(undefined),
      }
      ctx.usersService.findOneWithPassword.mockResolvedValue(stored)
      return { ...ctx, stored }
    }

    it('rejects a wrong old password without saving', async () => {
      const { service, stored } = await withOldPassword('correct-old')

      await expect(
        service.changePassword(
          { oldPassword: 'wrong', newPassword: 'a-brand-new-password' },
          { _id: 'user_1' } as any,
        ),
      ).rejects.toThrow(HttpException)
      expect(stored.save).not.toHaveBeenCalled()
    })

    it('updates the hash on success', async () => {
      const { service, stored } = await withOldPassword('correct-old')
      const before = stored.password

      await service.changePassword(
        { oldPassword: 'correct-old', newPassword: 'a-brand-new-password' },
        { _id: 'user_1' } as any,
      )

      expect(stored.save).toHaveBeenCalledTimes(1)
      expect(stored.password).not.toBe(before)
      expect(bcrypt.compareSync('a-brand-new-password', stored.password)).toBe(true)
    })
  })

  describe('register input validation', () => {
    const registerSetup = () => {
      const ctx = build()
      ctx.usersService.findOne.mockResolvedValue(null) // no existing user
      // If validation is (incorrectly) skipped, register would reach create;
      // return a usable doc so the pre-fix path resolves rather than erroring.
      ctx.usersService.create.mockResolvedValue({
        _id: 'user_1',
        email: 'x',
        lastLoginAt: null,
        save: jest.fn().mockResolvedValue(undefined),
        toObject: () => ({ _id: 'user_1' }),
      })
      return ctx
    }

    it('rejects a malformed email and does not create the user', async () => {
      const { service, usersService } = registerSetup()

      await expect(
        service.register({
          name: 'Ada',
          email: 'not-an-email',
          password: 'a-valid-password',
          turnstileToken: 'token',
        }),
      ).rejects.toThrow(HttpException)
      expect(usersService.create).not.toHaveBeenCalled()
    })

    it('rejects a too-short password and does not create the user', async () => {
      const { service, usersService } = registerSetup()

      await expect(
        service.register({
          name: 'Ada',
          email: 'a@b.com',
          password: '123',
          turnstileToken: 'token',
        }),
      ).rejects.toThrow(HttpException)
      expect(usersService.create).not.toHaveBeenCalled()
    })

    it('creates the user when email and password are valid', async () => {
      const { service, usersService } = registerSetup()

      await service.register({
        name: 'Ada',
        email: 'a@b.com',
        password: 'a-valid-password',
        turnstileToken: 'token',
      })
      expect(usersService.create).toHaveBeenCalledTimes(1)
    })
  })

  describe('changePassword input validation', () => {
    it('rejects a too-short new password without saving', async () => {
      const ctx = build()
      const stored = {
        _id: 'user_1',
        password: bcrypt.hashSync('correct-old', 10),
        save: jest.fn().mockResolvedValue(undefined),
      }
      ctx.usersService.findOneWithPassword.mockResolvedValue(stored)

      await expect(
        ctx.service.changePassword(
          { oldPassword: 'correct-old', newPassword: '123' },
          { _id: 'user_1' } as any,
        ),
      ).rejects.toThrow(HttpException)
      expect(stored.save).not.toHaveBeenCalled()
    })
  })

  describe('resetPassword', () => {
    const setup = () => {
      const ctx = build()
      const user = {
        _id: 'user_1',
        email: 'a@b.com',
        name: 'Ada',
        password: 'old-hash',
        save: jest.fn().mockResolvedValue(undefined),
      }
      ctx.usersService.findOne.mockResolvedValue(user)
      return { ...ctx, user }
    }

    const MAX_ATTEMPTS = 5

    const buildReset = (rawOtp: string, attempts = 0) => ({
      _id: 'reset_1',
      otp: bcrypt.hashSync(rawOtp, 10),
      expiresAt: new Date(Date.now() + 60_000),
      attempts,
      save: jest.fn().mockResolvedValue(undefined),
    })

    // The service reads the newest record, then claims an attempt against it
    // with an atomic findOneAndUpdate. This models that server-side guard:
    // no match once the record is at the cap, otherwise increment and return.
    const stageReset = (ctx: ReturnType<typeof setup>, reset: any) => {
      ctx.passwordResetModel.findOne.mockResolvedValue(reset)
      ctx.passwordResetModel.findOneAndUpdate.mockImplementation(async () => {
        if (reset.attempts >= MAX_ATTEMPTS) return null
        reset.attempts += 1
        return reset
      })
    }

    const submit = (ctx: ReturnType<typeof setup>, otp: string) =>
      ctx.service.resetPassword({
        email: 'a@b.com',
        otp,
        newPassword: 'new-password',
      })

    it('rejects when there is no valid reset record', async () => {
      const ctx = setup()
      ctx.passwordResetModel.findOne.mockResolvedValue(null)

      await expect(submit(ctx, '1234')).rejects.toThrow(HttpException)
      expect(ctx.user.save).not.toHaveBeenCalled()
    })

    it('rejects when the OTP does not match', async () => {
      const ctx = setup()
      stageReset(ctx, buildReset('9999'))

      await expect(submit(ctx, '1234')).rejects.toThrow(HttpException)
      expect(ctx.user.save).not.toHaveBeenCalled()
    })

    it('updates the password and expires the reset on success', async () => {
      const ctx = setup()
      const reset = buildReset('1234')
      stageReset(ctx, reset)

      const res = await submit(ctx, '1234')

      expect(ctx.user.save).toHaveBeenCalledTimes(1)
      expect(bcrypt.compareSync('new-password', ctx.user.password)).toBe(true)
      expect(reset.save).toHaveBeenCalledTimes(1)
      // The reset window is closed (expiry moved to now or earlier).
      expect(reset.expiresAt.getTime()).toBeLessThanOrEqual(Date.now())
      expect(res.message).toMatch(/reset/i)
    })

    it('locks the record out after 5 wrong OTPs, including against the correct one', async () => {
      const ctx = setup()
      const reset = buildReset('1234')
      stageReset(ctx, reset)

      for (let i = 0; i < MAX_ATTEMPTS; i++) {
        await expect(submit(ctx, '0000')).rejects.toThrow(HttpException)
      }
      // The correct OTP must not rescue an exhausted record.
      await expect(submit(ctx, '1234')).rejects.toThrow(HttpException)

      expect(ctx.user.save).not.toHaveBeenCalled()
      expect(reset.attempts).toBe(MAX_ATTEMPTS)
    })

    it('rejects the correct OTP when the record is already at the cap', async () => {
      const ctx = setup()
      stageReset(ctx, buildReset('1234', MAX_ATTEMPTS))

      await expect(submit(ctx, '1234')).rejects.toThrow(HttpException)
      expect(ctx.user.save).not.toHaveBeenCalled()
    })

    it('claims each attempt atomically so parallel guesses cannot bypass the cap', async () => {
      const ctx = setup()
      stageReset(ctx, buildReset('1234'))

      await expect(submit(ctx, '0000')).rejects.toThrow(HttpException)

      // A read-modify-write counter would let concurrent requests all observe
      // the same count, so the increment has to happen in the query itself.
      const [filter, update] =
        ctx.passwordResetModel.findOneAndUpdate.mock.calls[0]
      expect(update).toEqual({ $inc: { attempts: 1 } })
      expect(filter._id).toBe('reset_1')
      expect(filter.$or).toEqual([
        { attempts: { $lt: MAX_ATTEMPTS } },
        { attempts: { $exists: false } },
      ])
    })

    it('rejects a record that expired between selection and claim', async () => {
      const ctx = setup()
      const reset = buildReset('1234')
      ctx.passwordResetModel.findOne.mockImplementation(async () => {
        const selected = { ...reset }
        reset.expiresAt = new Date(Date.now() - 1_000)
        return selected
      })
      ctx.passwordResetModel.findOneAndUpdate.mockImplementation(
        async (filter: any) => {
          if (filter.expiresAt && !(reset.expiresAt > filter.expiresAt.$gt)) {
            return null
          }
          reset.attempts += 1
          return reset
        },
      )

      await expect(submit(ctx, '1234')).rejects.toMatchObject({
        response: { error: 'Invalid OTP' },
        status: 400,
      })
      expect(ctx.passwordResetModel.findOneAndUpdate.mock.calls[0][0]).toEqual(
        expect.objectContaining({
          _id: 'reset_1',
          expiresAt: { $gt: expect.any(Date) },
        }),
      )
      expect(ctx.user.password).toBe('old-hash')
      expect(ctx.user.save).not.toHaveBeenCalled()
    })

    it('rejects a code mailed to a previous address', async () => {
      const ctx = setup()
      stageReset(ctx, { ...buildReset('1234'), email: 'old@b.com' })

      await expect(submit(ctx, '1234')).rejects.toMatchObject({
        response: { error: 'Invalid OTP' },
        status: 400,
      })
      expect(ctx.passwordResetModel.findOneAndUpdate).not.toHaveBeenCalled()
      expect(ctx.user.save).not.toHaveBeenCalled()
    })

    it('accepts a code mailed to the current address', async () => {
      const ctx = setup()
      stageReset(ctx, { ...buildReset('1234'), email: 'a@b.com' })

      const res = await submit(ctx, '1234')

      expect(res.message).toMatch(/reset/i)
      expect(ctx.emailHistoryModel.exists).not.toHaveBeenCalled()
    })

    it('accepts a record without an address when the email has not changed since', async () => {
      const ctx = setup()
      const createdAt = new Date(Date.now() - 60_000)
      stageReset(ctx, { ...buildReset('1234'), createdAt })

      const res = await submit(ctx, '1234')

      expect(res.message).toMatch(/reset/i)
      expect(ctx.emailHistoryModel.exists).toHaveBeenCalledWith({
        user: 'user_1',
        changedAt: { $gt: createdAt },
      })
    })

    it('rejects a record without an address when the email changed after it', async () => {
      const ctx = setup()
      stageReset(ctx, {
        ...buildReset('1234'),
        createdAt: new Date(Date.now() - 60_000),
      })
      ctx.emailHistoryModel.exists.mockResolvedValue({ _id: 'history_1' })

      await expect(submit(ctx, '1234')).rejects.toMatchObject({
        response: { error: 'Invalid OTP' },
        status: 400,
      })
      expect(ctx.user.save).not.toHaveBeenCalled()
    })

    it('reports an unknown address the same way as a bad code', async () => {
      const ctx = build()
      ctx.usersService.findOne.mockResolvedValue(null)

      await expect(
        ctx.service.resetPassword({
          email: 'nobody@b.com',
          otp: '123456',
          newPassword: 'Str0ng!pass',
        } as any),
      ).rejects.toMatchObject({
        response: { error: 'Invalid OTP' },
        status: 400,
      })
    })

    it('does not pass a non-string email to the user lookup', async () => {
      const ctx = build()

      await expect(
        ctx.service.resetPassword({
          email: { $ne: null } as any,
          otp: '123456',
          newPassword: 'Str0ng!pass',
        } as any),
      ).rejects.toThrow(HttpException)
      expect(ctx.usersService.findOne).not.toHaveBeenCalled()
    })
  })

  describe('login', () => {
    const credentials = {
      email: 'ada@example.com',
      password: 'correct-password',
      turnstileToken: 'token',
    }

    const setup = () => {
      const ctx = build()
      const stored = {
        _id: 'user_1',
        email: 'ada@example.com',
        password: bcrypt.hashSync('correct-password', 4),
        save: jest.fn().mockResolvedValue(undefined),
        toObject: () => ({ _id: 'user_1', email: 'ada@example.com' }),
      }
      ctx.usersService.findOneWithPassword.mockResolvedValue(stored)
      return { ...ctx, stored }
    }

    it('records the browser in the same write as the login time', async () => {
      const { service, usersService, stored } = setup()

      await service.login(credentials, { userAgent: BROWSER_UA })

      expect(usersService.touchClient).toHaveBeenCalledWith(stored, BROWSER_UA)
      expect(stored.save).toHaveBeenCalledTimes(1)
      expect(usersService.touchClient.mock.invocationCallOrder[0]).toBeLessThan(
        stored.save.mock.invocationCallOrder[0],
      )
    })

    it('still logs in when no browser details were forwarded', async () => {
      const { service, stored } = setup()

      const result = await service.login(credentials)

      expect(result.accessToken).toBe('signed-jwt')
      expect(stored.save).toHaveBeenCalledTimes(1)
    })

    it('records nothing for a wrong password', async () => {
      const { service, usersService } = setup()

      await expect(
        service.login(
          { ...credentials, password: 'wrong-password' },
          { userAgent: BROWSER_UA },
        ),
      ).rejects.toThrow(HttpException)
      expect(usersService.touchClient).not.toHaveBeenCalled()
    })
  })

  // tokeninfo only proves Google signed the token. Without these checks a token
  // minted for any other Google OAuth client would be accepted.
  describe('loginWithGoogle', () => {
    const ORIGINAL_ENV = process.env.GOOGLE_CLIENT_ID
    const OURS = 'our-client-id.apps.googleusercontent.com'

    const stageTokenInfo = (data: any) => {
      jest.spyOn(axios, 'get').mockResolvedValue({ data } as any)
    }

    beforeEach(() => {
      process.env.GOOGLE_CLIENT_ID = OURS
    })

    afterEach(() => {
      process.env.GOOGLE_CLIENT_ID = ORIGINAL_ENV
      jest.restoreAllMocks()
    })

    it('rejects a token minted for a different OAuth client', async () => {
      const ctx = build()
      stageTokenInfo({
        aud: 'someone-elses-client.apps.googleusercontent.com',
        email: 'victim@example.com',
        email_verified: 'true',
        sub: 'g1',
      })

      await expect(ctx.service.loginWithGoogle('tok')).rejects.toThrow(
        HttpException,
      )
      expect(ctx.usersService.findOne).not.toHaveBeenCalled()
    })

    it('rejects a token whose email is not verified', async () => {
      const ctx = build()
      stageTokenInfo({
        aud: OURS,
        email: 'victim@example.com',
        email_verified: 'false',
        sub: 'g1',
      })

      await expect(ctx.service.loginWithGoogle('tok')).rejects.toThrow(
        HttpException,
      )
      expect(ctx.usersService.findOne).not.toHaveBeenCalled()
    })

    it('accepts our own audience with a verified email', async () => {
      const ctx = build()
      stageTokenInfo({
        aud: OURS,
        email: 'ada@example.com',
        email_verified: 'true',
        sub: 'g1',
        name: 'Ada',
      })
      ctx.usersService.find.mockResolvedValue([
        {
          _id: 'user_1',
          email: 'ada@example.com',
          save: jest.fn().mockResolvedValue(undefined),
          toObject: () => ({ _id: 'user_1', email: 'ada@example.com' }),
        },
      ])

      const result = await ctx.service.loginWithGoogle('tok')

      expect(result.accessToken).toBe('signed-jwt')
    })

    it('records the browser for a returning account', async () => {
      const ctx = build()
      stageTokenInfo({
        aud: OURS,
        email: 'ada@example.com',
        email_verified: 'true',
        sub: 'g1',
        name: 'Ada',
      })
      const existing = {
        _id: 'user_1',
        email: 'ada@example.com',
        save: jest.fn().mockResolvedValue(undefined),
        toObject: () => ({ _id: 'user_1', email: 'ada@example.com' }),
      }
      ctx.usersService.find.mockResolvedValue([existing])

      await ctx.service.loginWithGoogle('tok', { userAgent: BROWSER_UA })

      expect(ctx.usersService.touchClient).toHaveBeenCalledWith(
        existing,
        BROWSER_UA,
      )
      expect(existing.save).toHaveBeenCalledTimes(1)
    })

    it('leaves a new account to the client recorded at signup', async () => {
      const ctx = build()
      stageTokenInfo({
        aud: OURS,
        email: 'ada@example.com',
        email_verified: 'true',
        sub: 'g1',
        name: 'Ada',
      })
      ctx.usersService.findOne.mockResolvedValue(null)
      ctx.usersService.create.mockResolvedValue({
        _id: 'user_1',
        email: 'ada@example.com',
        save: jest.fn().mockResolvedValue(undefined),
        toObject: () => ({ _id: 'user_1', email: 'ada@example.com' }),
      })

      await ctx.service.loginWithGoogle('tok', { userAgent: BROWSER_UA })

      expect(ctx.usersService.create).toHaveBeenCalledWith(
        expect.objectContaining({ userAgent: BROWSER_UA }),
      )
      expect(ctx.usersService.touchClient).not.toHaveBeenCalled()
    })

    describe('account lookup', () => {
      const CONFLICT_MESSAGE =
        'This email is linked to another Google account. Sign in with your password or reset it.'

      const token = (overrides: any = {}) => ({
        aud: OURS,
        email: 'ada@example.com',
        email_verified: 'true',
        sub: 'g1',
        name: 'Ada',
        picture: 'https://example.com/ada.png',
        ...overrides,
      })

      const makeUser = (fields: any = {}) => {
        const user: any = {
          _id: 'user_1',
          email: 'ada@example.com',
          ...fields,
        }
        user.save = jest.fn().mockResolvedValue(user)
        user.toObject = () => ({ _id: user._id, email: user.email })
        user.unmarkModified = jest.fn()
        return user
      }

      const GOOGLE_ID_QUERY = {
        googleId: 'g1',
        'meta.mergedInto': { $exists: false },
      }
      const GOOGLE_ID_OPTIONS = { sort: { lastLoginAt: -1 }, limit: 5 }
      const WAIVER_QUERY = {
        _id: 'user_1',
        emailVerificationWaivedAt: { $ne: null },
      }

      // find answers the googleId lookup, findOne the email and waiver lookups.
      const stageUsers = (
        ctx: ReturnType<typeof build>,
        { byGoogleId = null, byEmail = null, waived = false }: any,
      ) => {
        ctx.usersService.find.mockResolvedValue(byGoogleId ? [byGoogleId] : [])
        ctx.usersService.findOne.mockImplementation(async (query: any) => {
          if ('emailVerificationWaivedAt' in query) return waived ? {} : null
          if ('email' in query) return byEmail
          return null
        })
      }

      const duplicateKey = () =>
        Object.assign(new Error('E11000 duplicate key'), { code: 11000 })

      it('signs in the account found by googleId and keeps its email', async () => {
        const ctx = build()
        stageTokenInfo(token({ email: 'other@example.com' }))
        const user = makeUser({ googleId: 'g1', email: 'ada@example.com' })
        stageUsers(ctx, { byGoogleId: user })

        const result = await ctx.service.loginWithGoogle('tok')

        expect(ctx.usersService.find).toHaveBeenCalledTimes(1)
        expect(ctx.usersService.find).toHaveBeenCalledWith(
          GOOGLE_ID_QUERY,
          GOOGLE_ID_OPTIONS,
        )
        expect(ctx.usersService.findOne).not.toHaveBeenCalled()
        expect(user.email).toBe('ada@example.com')
        expect(user.emailVerifiedAt).toBeUndefined()
        expect(user.name).toBe('Ada')
        expect(user.avatar).toBe('https://example.com/ada.png')
        expect(user.lastLoginAt).toBeInstanceOf(Date)
        expect(user.save).toHaveBeenCalledTimes(1)
        expect(ctx.usersService.create).not.toHaveBeenCalled()
        expect(ctx.usersService.linkGoogleAccount).not.toHaveBeenCalled()
        expect(result.isNewUser).toBe(false)
        expect(ctx.analyticsService.userRegistered).not.toHaveBeenCalled()
        expect(ctx.jwtService.sign).toHaveBeenCalledWith({
          email: 'ada@example.com',
          sub: 'user_1',
        })
      })

      it('verifies the email of an account found by googleId when the addresses match', async () => {
        const ctx = build()
        stageTokenInfo(token())
        const user = makeUser({ googleId: 'g1' })
        stageUsers(ctx, { byGoogleId: user })

        const result = await ctx.service.loginWithGoogle('tok')

        expect(user.emailVerifiedAt).toBeInstanceOf(Date)
        expect(ctx.usersService.linkGoogleAccount).not.toHaveBeenCalled()
        expect(result.isNewUser).toBe(false)
      })

      it('keeps an existing verification date on an account found by googleId', async () => {
        const ctx = build()
        stageTokenInfo(token())
        const verifiedAt = new Date('2026-01-01T00:00:00Z')
        const user = makeUser({ googleId: 'g1', emailVerifiedAt: verifiedAt })
        stageUsers(ctx, { byGoogleId: user })

        await ctx.service.loginWithGoogle('tok')

        expect(user.emailVerifiedAt).toBe(verifiedAt)
      })

      it('creates a verified account linked to the Google account when none exists', async () => {
        const ctx = build()
        stageTokenInfo(token())
        stageUsers(ctx, {})
        const created = makeUser({ googleId: 'g1' })
        ctx.usersService.create.mockResolvedValue(created)

        const result = await ctx.service.loginWithGoogle('tok', {
          userAgent: BROWSER_UA,
          country: 'US',
        })

        expect(ctx.usersService.create).toHaveBeenCalledWith(
          expect.objectContaining({
            name: 'Ada',
            email: 'ada@example.com',
            googleId: 'g1',
            emailVerifiedAt: expect.any(Date),
            userAgent: BROWSER_UA,
            country: 'US',
          }),
        )
        expect(created.avatar).toBe('https://example.com/ada.png')
        expect(created.save).toHaveBeenCalledTimes(1)
        expect(result.isNewUser).toBe(true)
        expect(ctx.analyticsService.userRegistered).toHaveBeenCalledTimes(1)
        expect(ctx.analyticsService.userRegistered).toHaveBeenCalledWith(
          created,
          expect.objectContaining({ userAgent: BROWSER_UA }),
        )
      })

      it('links a verified account found by email without touching the password', async () => {
        const ctx = build()
        stageTokenInfo(token())
        const verifiedAt = new Date('2026-01-01T00:00:00Z')
        const user = makeUser({ emailVerifiedAt: verifiedAt })
        stageUsers(ctx, { byEmail: user })

        const result = await ctx.service.loginWithGoogle('tok')

        expect(ctx.usersService.linkGoogleAccount).toHaveBeenCalledTimes(1)
        expect(ctx.usersService.linkGoogleAccount.mock.calls[0]).toEqual([
          'user_1',
          'ada@example.com',
          'g1',
          { verifiedAt: undefined, removePassword: false },
        ])
        expect(ctx.usersService.findOne).not.toHaveBeenCalledWith(WAIVER_QUERY)
        expect(user.googleId).toBe('g1')
        expect(user.emailVerifiedAt).toBe(verifiedAt)
        expect(user.save).toHaveBeenCalledTimes(1)
        expect(ctx.passwordResetModel.updateMany).not.toHaveBeenCalled()
        expect(ctx.emailVerificationModel.updateMany).not.toHaveBeenCalled()
        expect(result.isNewUser).toBe(false)
        expect(ctx.analyticsService.userRegistered).not.toHaveBeenCalled()
      })

      it('links and verifies an unverified account found by email, removes its password in the link and then expires open links', async () => {
        const ctx = build()
        stageTokenInfo(token())
        const user = makeUser()
        stageUsers(ctx, { byEmail: user })

        const result = await ctx.service.loginWithGoogle('tok')

        expect(ctx.usersService.findOne).toHaveBeenCalledWith(WAIVER_QUERY)
        expect(ctx.usersService.linkGoogleAccount).toHaveBeenCalledTimes(1)
        const [, , , options] = ctx.usersService.linkGoogleAccount.mock.calls[0]
        expect(ctx.usersService.linkGoogleAccount.mock.calls[0]).toEqual([
          'user_1',
          'ada@example.com',
          'g1',
          { verifiedAt: expect.any(Date), removePassword: true },
        ])
        expect(user.googleId).toBe('g1')
        expect(user.emailVerifiedAt).toBe(options.verifiedAt)
        expect(ctx.passwordResetModel.updateMany).toHaveBeenCalledWith(
          { user: 'user_1', expiresAt: { $gt: expect.any(Date) } },
          { $set: { expiresAt: expect.any(Date) } },
        )
        expect(ctx.emailVerificationModel.updateMany).toHaveBeenCalledWith(
          { user: 'user_1', expiresAt: { $gt: expect.any(Date) } },
          { $set: { expiresAt: expect.any(Date) } },
        )
        const linkedAt =
          ctx.usersService.linkGoogleAccount.mock.invocationCallOrder[0]
        expect(linkedAt).toBeLessThan(
          ctx.passwordResetModel.updateMany.mock.invocationCallOrder[0],
        )
        expect(linkedAt).toBeLessThan(
          ctx.emailVerificationModel.updateMany.mock.invocationCallOrder[0],
        )
        expect(
          ctx.emailVerificationModel.updateMany.mock.invocationCallOrder[0],
        ).toBeLessThan(user.save.mock.invocationCallOrder[0])
        expect(result.isNewUser).toBe(false)
        expect(ctx.analyticsService.userRegistered).not.toHaveBeenCalled()
      })

      it('links and verifies an unverified account with a verification waiver and keeps its password and open links', async () => {
        const ctx = build()
        stageTokenInfo(token())
        const user = makeUser()
        stageUsers(ctx, { byEmail: user, waived: true })

        const result = await ctx.service.loginWithGoogle('tok')

        expect(ctx.usersService.findOne).toHaveBeenCalledWith(WAIVER_QUERY)
        expect(ctx.usersService.linkGoogleAccount).toHaveBeenCalledTimes(1)
        expect(ctx.usersService.linkGoogleAccount.mock.calls[0]).toEqual([
          'user_1',
          'ada@example.com',
          'g1',
          { verifiedAt: expect.any(Date), removePassword: false },
        ])
        expect(user.googleId).toBe('g1')
        expect(user.emailVerifiedAt).toBeInstanceOf(Date)
        expect(user.save).toHaveBeenCalledTimes(1)
        expect(ctx.passwordResetModel.updateMany).not.toHaveBeenCalled()
        expect(ctx.emailVerificationModel.updateMany).not.toHaveBeenCalled()
        expect(result.accessToken).toBe('signed-jwt')
        expect(result.isNewUser).toBe(false)
      })

      it('saves only the profile fields after the link on a real document', async () => {
        const ctx = build()
        stageTokenInfo(token())
        const user: any = UserModel.hydrate({
          _id: new mongoose.Types.ObjectId(),
          email: 'ada@example.com',
          name: 'Old name',
        })
        let changes: any
        user.save = jest.fn(async () => {
          changes = user.$getChanges()
          return user
        })
        stageUsers(ctx, { byEmail: user })

        await ctx.service.loginWithGoogle('tok', { userAgent: BROWSER_UA })

        const [, , , options] = ctx.usersService.linkGoogleAccount.mock.calls[0]
        expect(options).toEqual({
          verifiedAt: expect.any(Date),
          removePassword: true,
        })
        expect(user.googleId).toBe('g1')
        expect(user.emailVerifiedAt).toBe(options.verifiedAt)
        expect(user.save).toHaveBeenCalledTimes(1)
        expect(changes.$set).toMatchObject({
          name: 'Ada',
          avatar: 'https://example.com/ada.png',
          lastLoginAt: expect.any(Date),
        })
        expect(changes.$set).not.toHaveProperty('googleId')
        expect(changes.$set).not.toHaveProperty('emailVerifiedAt')
        expect(changes.$set).not.toHaveProperty('password')
        expect(changes.$unset ?? {}).not.toHaveProperty('password')
      })

      describe('when the link does not match', () => {
        it('looks up again once and signs in the account now linked to this Google account', async () => {
          const ctx = build()
          stageTokenInfo(token())
          const byEmail = makeUser()
          const linkedNow = makeUser({ googleId: 'g1' })
          stageUsers(ctx, { byEmail })
          ctx.usersService.find
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce([linkedNow])
          ctx.usersService.linkGoogleAccount.mockResolvedValue(false)

          const result = await ctx.service.loginWithGoogle('tok')

          expect(ctx.usersService.find).toHaveBeenCalledTimes(2)
          expect(ctx.usersService.linkGoogleAccount).toHaveBeenCalledTimes(1)
          expect(linkedNow.save).toHaveBeenCalledTimes(1)
          expect(byEmail.save).not.toHaveBeenCalled()
          expect(ctx.passwordResetModel.updateMany).not.toHaveBeenCalled()
          expect(ctx.emailVerificationModel.updateMany).not.toHaveBeenCalled()
          expect(ctx.jwtService.sign).toHaveBeenCalledWith({
            email: 'ada@example.com',
            sub: 'user_1',
          })
          expect(result.isNewUser).toBe(false)
        })

        it('returns 409 when the account is now linked to another Google account', async () => {
          const ctx = build()
          stageTokenInfo(token())
          const user = makeUser()
          stageUsers(ctx, { byEmail: user })
          ctx.usersService.linkGoogleAccount.mockImplementation(async () => {
            user.googleId = 'g-other'
            return false
          })

          const error = await ctx.service
            .loginWithGoogle('tok')
            .catch((e) => e)

          expect(error).toBeInstanceOf(HttpException)
          expect(error.getStatus()).toBe(409)
          expect(error.getResponse()).toEqual({ error: CONFLICT_MESSAGE })
          expect(ctx.usersService.find).toHaveBeenCalledTimes(2)
          expect(ctx.usersService.linkGoogleAccount).toHaveBeenCalledTimes(1)
          expect(user.save).not.toHaveBeenCalled()
          expect(ctx.passwordResetModel.updateMany).not.toHaveBeenCalled()
          expect(ctx.emailVerificationModel.updateMany).not.toHaveBeenCalled()
          expect(ctx.jwtService.sign).not.toHaveBeenCalled()
        })

        it('does not verify an account whose email changed before the link', async () => {
          const ctx = build()
          stageTokenInfo(token())
          const user = makeUser()
          ctx.usersService.findOne.mockImplementation(async (query: any) => {
            if ('emailVerificationWaivedAt' in query) return null
            return query.email === user.email ? user : null
          })
          ctx.usersService.linkGoogleAccount.mockImplementation(async () => {
            user.email = 'new@example.com'
            return false
          })
          const created = makeUser({ _id: 'user_2', googleId: 'g1' })
          ctx.usersService.create.mockResolvedValue(created)

          const result = await ctx.service.loginWithGoogle('tok')

          expect(ctx.usersService.linkGoogleAccount).toHaveBeenCalledTimes(1)
          expect(user.emailVerifiedAt).toBeUndefined()
          expect(user.googleId).toBeUndefined()
          expect(user.save).not.toHaveBeenCalled()
          expect(ctx.usersService.markEmailVerified).not.toHaveBeenCalled()
          expect(ctx.passwordResetModel.updateMany).not.toHaveBeenCalled()
          expect(ctx.emailVerificationModel.updateMany).not.toHaveBeenCalled()
          expect(ctx.usersService.create).toHaveBeenCalledWith(
            expect.objectContaining({
              email: 'ada@example.com',
              googleId: 'g1',
            }),
          )
          expect(created.save).toHaveBeenCalledTimes(1)
          expect(result.isNewUser).toBe(true)
        })

        it('returns 409 when the second lookup cannot link either', async () => {
          const ctx = build()
          stageTokenInfo(token())
          const user = makeUser()
          stageUsers(ctx, { byEmail: user })
          ctx.usersService.linkGoogleAccount.mockResolvedValue(false)

          await expect(ctx.service.loginWithGoogle('tok')).rejects.toMatchObject(
            { status: 409, response: { error: CONFLICT_MESSAGE } },
          )
          expect(ctx.usersService.find).toHaveBeenCalledTimes(2)
          expect(ctx.usersService.linkGoogleAccount).toHaveBeenCalledTimes(2)
          expect(user.save).not.toHaveBeenCalled()
          expect(ctx.passwordResetModel.updateMany).not.toHaveBeenCalled()
          expect(ctx.emailVerificationModel.updateMany).not.toHaveBeenCalled()
          expect(ctx.jwtService.sign).not.toHaveBeenCalled()
        })
      })

      it('links an account found by email whose googleId is null', async () => {
        const ctx = build()
        stageTokenInfo(token())
        const user = makeUser({ googleId: null })
        stageUsers(ctx, { byEmail: user })

        const result = await ctx.service.loginWithGoogle('tok')

        expect(user.googleId).toBe('g1')
        expect(user.emailVerifiedAt).toBeInstanceOf(Date)
        expect(user.save).toHaveBeenCalledTimes(1)
        expect(ctx.usersService.create).not.toHaveBeenCalled()
        expect(result.accessToken).toBe('signed-jwt')
        expect(result.isNewUser).toBe(false)
      })

      describe('several accounts with the same googleId', () => {
        const stageLinked = (
          ctx: ReturnType<typeof build>,
          accounts: any[],
        ) => {
          ctx.usersService.find.mockImplementation(async (query: any) =>
            accounts.filter(
              (account) =>
                account.googleId === query.googleId &&
                !(
                  query['meta.mergedInto']?.$exists === false &&
                  account.meta?.mergedInto
                ),
            ),
          )
        }

        it('signs in the account whose email matches the Google email', async () => {
          const ctx = build()
          stageTokenInfo(token())
          const recent = makeUser({
            _id: 'user_1',
            googleId: 'g1',
            email: 'other@example.com',
          })
          const matching = makeUser({ _id: 'user_2', googleId: 'g1' })
          stageLinked(ctx, [recent, matching])

          const result = await ctx.service.loginWithGoogle('tok')

          expect(matching.save).toHaveBeenCalledTimes(1)
          expect(recent.save).not.toHaveBeenCalled()
          expect(ctx.jwtService.sign).toHaveBeenCalledWith({
            email: 'ada@example.com',
            sub: 'user_2',
          })
          expect(result.isNewUser).toBe(false)
          expect(ctx.usersService.findOne).not.toHaveBeenCalled()
        })

        it('signs in the most recently signed-in account when no email matches', async () => {
          const ctx = build()
          stageTokenInfo(token({ email: 'new@example.com' }))
          const recent = makeUser({ _id: 'user_1', googleId: 'g1' })
          const older = makeUser({
            _id: 'user_2',
            googleId: 'g1',
            email: 'old@example.com',
          })
          stageLinked(ctx, [recent, older])

          await ctx.service.loginWithGoogle('tok')

          expect(ctx.usersService.find).toHaveBeenCalledWith(
            GOOGLE_ID_QUERY,
            GOOGLE_ID_OPTIONS,
          )
          expect(recent.save).toHaveBeenCalledTimes(1)
          expect(older.save).not.toHaveBeenCalled()
          expect(ctx.jwtService.sign).toHaveBeenCalledWith({
            email: 'ada@example.com',
            sub: 'user_1',
          })
        })

        it('ignores an account merged into another one', async () => {
          const ctx = build()
          stageTokenInfo(token())
          const merged = makeUser({
            _id: 'user_1',
            googleId: 'g1',
            meta: { mergedInto: 'user_2' },
          })
          const kept = makeUser({
            _id: 'user_2',
            googleId: 'g1',
            email: 'other@example.com',
          })
          stageLinked(ctx, [merged, kept])

          await ctx.service.loginWithGoogle('tok')

          expect(ctx.usersService.find).toHaveBeenCalledWith(
            GOOGLE_ID_QUERY,
            GOOGLE_ID_OPTIONS,
          )
          expect(kept.save).toHaveBeenCalledTimes(1)
          expect(merged.save).not.toHaveBeenCalled()
          expect(ctx.jwtService.sign).toHaveBeenCalledWith({
            email: 'other@example.com',
            sub: 'user_2',
          })
        })
      })

      it('returns 409 and writes nothing when the email is linked to another Google account', async () => {
        const ctx = build()
        stageTokenInfo(token())
        const user = makeUser({ googleId: 'g-other' })
        stageUsers(ctx, { byEmail: user })

        const error = await ctx.service
          .loginWithGoogle('tok')
          .catch((e) => e)

        expect(error).toBeInstanceOf(HttpException)
        expect(error.getStatus()).toBe(409)
        expect(error.getResponse()).toEqual({ error: CONFLICT_MESSAGE })
        expect(user.googleId).toBe('g-other')
        expect(user.name).toBeUndefined()
        expect(user.lastLoginAt).toBeUndefined()
        expect(user.save).not.toHaveBeenCalled()
        expect(ctx.usersService.create).not.toHaveBeenCalled()
        expect(ctx.usersService.linkGoogleAccount).not.toHaveBeenCalled()
        expect(ctx.usersService.touchClient).not.toHaveBeenCalled()
        expect(ctx.passwordResetModel.updateMany).not.toHaveBeenCalled()
        expect(ctx.emailVerificationModel.updateMany).not.toHaveBeenCalled()
        expect(ctx.jwtService.sign).not.toHaveBeenCalled()
      })

      it('signs in when the email match already holds this Google id', async () => {
        const ctx = build()
        const tokenInfo = token()
        stageTokenInfo(tokenInfo)
        const user = makeUser({
          googleId: tokenInfo.sub,
          emailVerifiedAt: new Date('2026-01-01'),
        })
        stageUsers(ctx, { byEmail: user })

        const result = await ctx.service.loginWithGoogle('tok')

        expect(result.isNewUser).toBe(false)
        expect(user.save).toHaveBeenCalledTimes(1)
        expect(ctx.usersService.create).not.toHaveBeenCalled()
        expect(ctx.usersService.linkGoogleAccount).not.toHaveBeenCalled()
        expect(ctx.passwordResetModel.updateMany).not.toHaveBeenCalled()
        expect(ctx.emailVerificationModel.updateMany).not.toHaveBeenCalled()
      })

      it('normalizes an uppercase, padded Google email before the lookup', async () => {
        const ctx = build()
        stageTokenInfo(token({ email: '  Ada@Example.COM ' }))
        const user = makeUser()
        ctx.usersService.findOne.mockImplementation(async (query: any) =>
          query.email === 'ada@example.com' ? user : null,
        )

        await ctx.service.loginWithGoogle('tok')

        expect(ctx.usersService.findOne).toHaveBeenCalledWith({
          email: 'ada@example.com',
        })
        expect(user.googleId).toBe('g1')
      })

      it('verifies an account found by googleId when only case and spacing differ', async () => {
        const ctx = build()
        stageTokenInfo(token({ email: ' ADA@example.com' }))
        const user = makeUser({ googleId: 'g1' })
        stageUsers(ctx, { byGoogleId: user })

        await ctx.service.loginWithGoogle('tok')

        expect(user.emailVerifiedAt).toBeInstanceOf(Date)
      })

      it.each([
        ['a missing sub', { sub: undefined }],
        ['a non-string sub', { sub: 123 }],
        ['a missing email', { email: undefined }],
        ['a non-string email', { email: ['ada@example.com'] }],
      ])('rejects a token with %s', async (_label, overrides) => {
        const ctx = build()
        stageTokenInfo(token(overrides))

        const error = await ctx.service
          .loginWithGoogle('tok')
          .catch((e) => e)

        expect(error).toBeInstanceOf(HttpException)
        expect(error.getStatus()).toBe(401)
        expect(ctx.usersService.findOne).not.toHaveBeenCalled()
        expect(ctx.usersService.create).not.toHaveBeenCalled()
      })

      it('signs in the account created by a concurrent sign-in when create hits a duplicate key', async () => {
        const ctx = build()
        stageTokenInfo(token())
        const winner = makeUser({ googleId: 'g1' })
        stageUsers(ctx, {})
        ctx.usersService.find
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([winner])
        ctx.usersService.create.mockRejectedValue(duplicateKey())

        const result = await ctx.service.loginWithGoogle('tok')

        expect(ctx.usersService.create).toHaveBeenCalledTimes(1)
        expect(winner.save).toHaveBeenCalledTimes(1)
        expect(result.user).toEqual({ _id: 'user_1', email: 'ada@example.com' })
        expect(result.isNewUser).toBe(false)
        expect(ctx.analyticsService.userRegistered).not.toHaveBeenCalled()
      })

      it('signs in the existing account when create reports the email as taken', async () => {
        const ctx = build()
        stageTokenInfo(token())
        const winner = makeUser({ googleId: 'g1' })
        stageUsers(ctx, {})
        ctx.usersService.find
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([winner])
        ctx.usersService.create.mockRejectedValue(
          new HttpException({ error: USER_EMAIL_EXISTS_ERROR }, 400),
        )

        const result = await ctx.service.loginWithGoogle('tok')

        expect(result.isNewUser).toBe(false)
        expect(winner.save).toHaveBeenCalledTimes(1)
        expect(ctx.analyticsService.userRegistered).not.toHaveBeenCalled()
      })

      it('signs in the account holding the googleId when linking hits a duplicate key', async () => {
        const ctx = build()
        stageTokenInfo(token())
        const byEmail = makeUser({
          _id: 'user_2',
          emailVerifiedAt: new Date('2026-01-01T00:00:00Z'),
        })
        const holder = makeUser({ googleId: 'g1' })
        stageUsers(ctx, { byEmail })
        ctx.usersService.find
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([holder])
        ctx.usersService.linkGoogleAccount.mockRejectedValue(duplicateKey())

        const result = await ctx.service.loginWithGoogle('tok')

        expect(ctx.usersService.linkGoogleAccount).toHaveBeenCalledTimes(1)
        expect(byEmail.save).not.toHaveBeenCalled()
        expect(holder.save).toHaveBeenCalledTimes(1)
        expect(result.user).toEqual({ _id: 'user_1', email: 'ada@example.com' })
        expect(result.isNewUser).toBe(false)
      })

      it('retries only once', async () => {
        const ctx = build()
        stageTokenInfo(token())
        stageUsers(ctx, {})
        ctx.usersService.create.mockRejectedValue(duplicateKey())

        await expect(ctx.service.loginWithGoogle('tok')).rejects.toMatchObject({
          code: 11000,
        })
        expect(ctx.usersService.create).toHaveBeenCalledTimes(2)
        expect(ctx.analyticsService.userRegistered).not.toHaveBeenCalled()
      })

      it('rethrows a different 400 from create without a second lookup', async () => {
        const ctx = build()
        stageTokenInfo(token())
        stageUsers(ctx, {})
        const invalid = new HttpException({ error: 'Invalid email' }, 400)
        ctx.usersService.create.mockRejectedValue(invalid)

        await expect(ctx.service.loginWithGoogle('tok')).rejects.toBe(invalid)
        expect(ctx.usersService.find).toHaveBeenCalledTimes(1)
        expect(ctx.usersService.create).toHaveBeenCalledTimes(1)
      })

      it('rethrows a plain error from save without a retry', async () => {
        const ctx = build()
        stageTokenInfo(token())
        const user = makeUser({ googleId: 'g1' })
        const failure = new Error('write failed')
        user.save.mockRejectedValue(failure)
        stageUsers(ctx, { byGoogleId: user })

        await expect(ctx.service.loginWithGoogle('tok')).rejects.toBe(failure)
        expect(ctx.usersService.find).toHaveBeenCalledTimes(1)
        expect(user.save).toHaveBeenCalledTimes(1)
      })

      it('does not retry the 409 for an email linked to another Google account', async () => {
        const ctx = build()
        stageTokenInfo(token())
        stageUsers(ctx, { byEmail: makeUser({ googleId: 'g-other' }) })

        await expect(ctx.service.loginWithGoogle('tok')).rejects.toMatchObject({
          status: 409,
        })
        expect(ctx.usersService.find).toHaveBeenCalledTimes(1)
        expect(ctx.usersService.findOne).toHaveBeenCalledTimes(1)
      })
    })
  })
})

describe('AuthService account emails', () => {
  const setup = () => {
    const saved: any[] = []
    const emailVerificationModel: any = jest.fn().mockImplementation((doc) => ({
      ...doc,
      save: jest.fn(async () => saved.push(doc)),
    }))
    const query: any = {
      sort: () => query,
      select: () => query,
      lean: async () => [],
    }
    emailVerificationModel.find = jest.fn(() => query)
    const mailService = { sendTemplated: jest.fn().mockResolvedValue('sent') }
    const service = new AuthService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      emailVerificationModel,
      mailService as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any, // deviceModel
      {} as any, // appConnectionModel
    )
    return { service, emailVerificationModel, mailService, saved }
  }
  const user: any = { _id: '507f1f77bcf86cd799439011', email: 'a@example.com' }

  it('sends T1 with a 24 hour link and leaves reminders out of the resend waits', async () => {
    const { service, emailVerificationModel, mailService, saved } = setup()

    await service.sendEmailVerificationEmail(user)

    expect(emailVerificationModel.find).toHaveBeenCalledWith(
      expect.objectContaining({ source: { $ne: 'reminder' } }),
    )
    const expiresIn = saved[0].expiresAt.getTime() - Date.now()
    expect(expiresIn).toBeGreaterThan(23 * 3600 * 1000)
    expect(expiresIn).toBeLessThanOrEqual(24 * 3600 * 1000)
    expect(saved[0].source).toBeUndefined()
    expect(mailService.sendTemplated).toHaveBeenCalledWith(
      expect.objectContaining({
        key: 'T1',
        vars: expect.objectContaining({ linkTtl: '24 hours' }),
        redactVars: ['verificationUrl'],
      }),
    )
  })

  it('mints a reminder link with its own lifetime and marker', async () => {
    const { service, saved } = setup()

    const url = await service.mintEmailVerificationLink(user, user.email, {
      lifetimeMs: 24 * 3600 * 1000,
      source: 'reminder',
    })

    expect(url).toContain(`/verify-email?userId=${user._id}&verificationCode=`)
    expect(saved[0].source).toBe('reminder')
    expect(saved[0].email).toBe(user.email)
    expect(saved[0].expiresAt.getTime() - Date.now()).toBeGreaterThan(23 * 3600 * 1000)
  })
})

describe('AuthService requestResetPassword', () => {
  it('stores the address the code is mailed to', async () => {
    const saved: any[] = []
    const passwordResetModel: any = jest.fn().mockImplementation((doc) => ({
      ...doc,
      save: jest.fn(async () => saved.push(doc)),
    }))
    passwordResetModel.countDocuments = jest.fn().mockResolvedValue(0)
    const usersService = {
      findOne: jest.fn().mockResolvedValue({ _id: 'user_1', email: 'a@b.com' }),
    }
    const mailService = { sendTemplated: jest.fn().mockResolvedValue('sent') }
    const service = new AuthService(
      usersService as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      passwordResetModel,
      {} as any,
      {} as any,
      mailService as any,
      { verify: jest.fn().mockResolvedValue(undefined) } as any,
      {} as any,
      {} as any,
      {} as any, // deviceModel
      {} as any, // appConnectionModel
    )

    await service.requestResetPassword({
      email: 'a@b.com',
      turnstileToken: 'token',
    } as any)

    expect(saved[0].email).toBe('a@b.com')
    expect(mailService.sendTemplated).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'a@b.com' }),
    )
  })
})

describe('AuthService email trimming', () => {
  const newUserDoc = () => ({
    _id: 'user_1',
    email: 'ada@example.com',
    save: jest.fn().mockResolvedValue(undefined),
    toObject: () => ({ _id: 'user_1', email: 'ada@example.com' }),
  })

  const signup = {
    name: 'Ada',
    email: '  ada@example.com  ',
    password: 'a-valid-password',
    turnstileToken: 'token',
  }

  it('register uses the trimmed email for the lookup and the stored value', async () => {
    const ctx = build()
    ctx.usersService.findOne.mockResolvedValue(null)
    ctx.usersService.create.mockResolvedValue(newUserDoc())
    jest.spyOn(ctx.service, 'sendEmailVerificationEmail').mockResolvedValue({
      message: 'Email verification email sent',
    })

    await ctx.service.register(signup)

    expect(ctx.usersService.findOne).toHaveBeenCalledWith({
      email: 'ada@example.com',
    })
    expect(ctx.usersService.create).toHaveBeenCalledWith(
      expect.objectContaining({ email: 'ada@example.com' }),
    )
  })

  it('register answers the normal 400 for an existing address with surrounding spaces', async () => {
    const ctx = build()
    ctx.usersService.findOne.mockImplementation(async ({ email }) =>
      email === 'ada@example.com' ? newUserDoc() : null,
    )

    await expect(ctx.service.register(signup)).rejects.toMatchObject({
      status: 400,
      response: { error: 'User already exists, please login instead' },
    })
    expect(ctx.usersService.create).not.toHaveBeenCalled()
  })

  it.each([
    ['an object', { $ne: null }],
    ['a number', 42],
    ['a missing value', undefined],
  ])('login answers 401 for %s as the email without a lookup', async (_n, email) => {
    const ctx = build()

    await expect(
      ctx.service.login({ email, password: 'right', turnstileToken: 'token' }),
    ).rejects.toMatchObject({
      status: 401,
      response: { error: 'Invalid credentials' },
    })
    expect(ctx.usersService.findOneWithPassword).not.toHaveBeenCalled()
  })

  it.each([
    ['an object', { $ne: null }],
    ['a number', 42],
    ['a missing value', undefined],
  ])('register answers 400 for %s as the email without a lookup', async (_n, email) => {
    const ctx = build()

    await expect(ctx.service.register({ ...signup, email })).rejects.toMatchObject({
      status: 400,
      response: { error: 'Invalid email' },
    })
    expect(ctx.usersService.findOne).not.toHaveBeenCalled()
    expect(ctx.usersService.create).not.toHaveBeenCalled()
  })

  it('login looks the account up by the trimmed email', async () => {
    const ctx = build()
    ctx.usersService.findOneWithPassword.mockResolvedValue({
      ...newUserDoc(),
      password: bcrypt.hashSync('right', 4),
    })

    await ctx.service.login({
      email: ' ada@example.com ',
      password: 'right',
      turnstileToken: 'token',
    })

    expect(ctx.usersService.findOneWithPassword).toHaveBeenCalledWith({
      email: 'ada@example.com',
    })
  })
})

describe('AuthService verifyEmail', () => {
  const USER_ID = '507f1f77bcf86cd799439011'
  const ROW_ID = '507f191e810c19729de860ea'
  const CODE = 'the-code'
  const HASH = bcrypt.hashSync(CODE, 4)
  const STALE = {
    status: 400,
    response: {
      error: 'This link is for a previous email address. Request a new link.',
    },
  }

  const setup = ({
    link,
    user = {},
    laterChange = false,
  }: {
    link: Record<string, unknown>
    user?: Record<string, unknown>
    laterChange?: boolean
  }) => {
    const ctx = build()
    ctx.usersService.findOne.mockResolvedValue({
      _id: USER_ID,
      email: 'new@example.com',
      emailVerifiedAt: undefined,
      save: jest.fn(),
      ...user,
    })
    ctx.emailVerificationModel.findOne.mockReturnValue({
      sort: jest.fn().mockResolvedValue({
        verificationCode: HASH,
        createdAt: new Date('2026-11-11T10:00:00Z'),
        ...link,
      }),
    })
    ctx.emailHistoryModel.exists.mockResolvedValue(
      laterChange ? { _id: 'h1' } : null,
    )
    return ctx
  }

  const verify = (ctx: ReturnType<typeof build>, code = CODE) =>
    ctx.service.verifyEmail({ userId: USER_ID, verificationCode: code })

  it('verifies with a link for the current address, conditional on that address', async () => {
    const ctx = setup({ link: { email: 'new@example.com' } })

    await expect(verify(ctx)).resolves.toEqual({
      message: 'Email verified successfully',
    })
    expect(ctx.usersService.markEmailVerified).toHaveBeenCalledWith(
      USER_ID,
      'new@example.com',
    )
  })

  it('rejects a wrong code', async () => {
    const ctx = setup({ link: { email: 'new@example.com' } })

    await expect(verify(ctx, 'wrong')).rejects.toMatchObject({
      status: 400,
      response: { error: 'Invalid verification code' },
    })
    expect(ctx.usersService.markEmailVerified).not.toHaveBeenCalled()
  })

  it('looks up the row named in the code, so an earlier open link still works', async () => {
    const code = `${ROW_ID}.the-code`
    const ctx = setup({
      link: {
        email: 'new@example.com',
        verificationCode: bcrypt.hashSync(code, 4),
      },
    })

    await expect(verify(ctx, code)).resolves.toEqual({
      message: 'Email verified successfully',
    })
    expect(ctx.emailVerificationModel.findOne).toHaveBeenCalledWith({
      _id: ROW_ID,
      user: USER_ID,
      expiresAt: { $gt: expect.any(Date) },
    })
  })

  it('matches a code without a row id against the newest open row', async () => {
    const ctx = setup({ link: { email: 'new@example.com' } })

    await verify(ctx)
    expect(ctx.emailVerificationModel.findOne).toHaveBeenCalledWith({
      user: USER_ID,
      expiresAt: { $gt: expect.any(Date) },
    })
  })

  it('answers already verified for a verified account', async () => {
    const ctx = setup({
      link: { email: 'new@example.com' },
      user: { emailVerifiedAt: new Date() },
    })

    await expect(verify(ctx)).resolves.toEqual({
      message: 'Email already verified',
    })
    expect(ctx.usersService.markEmailVerified).not.toHaveBeenCalled()
  })

  it('rejects a link bound to a previous address', async () => {
    const ctx = setup({ link: { email: 'old@example.con' } })

    await expect(verify(ctx)).rejects.toMatchObject(STALE)
    expect(ctx.usersService.markEmailVerified).not.toHaveBeenCalled()
  })

  it('accepts a link without an address when the email has not changed since', async () => {
    const ctx = setup({ link: {} })

    await expect(verify(ctx)).resolves.toEqual({
      message: 'Email verified successfully',
    })
    expect(ctx.emailHistoryModel.exists).toHaveBeenCalledWith({
      user: USER_ID,
      changedAt: { $gt: new Date('2026-11-11T10:00:00Z') },
    })
    expect(ctx.usersService.markEmailVerified).toHaveBeenCalledWith(
      USER_ID,
      'new@example.com',
    )
  })

  it('rejects a link without an address when the email changed after it was made', async () => {
    const ctx = setup({ link: {}, laterChange: true })

    await expect(verify(ctx)).rejects.toMatchObject(STALE)
    expect(ctx.usersService.markEmailVerified).not.toHaveBeenCalled()
  })

  it('does not verify when the email changed between the read and the write', async () => {
    const ctx = setup({ link: { email: 'new@example.com' } })
    ctx.usersService.markEmailVerified.mockResolvedValue(false)
    ctx.usersService.findOne
      .mockResolvedValueOnce({
        _id: USER_ID,
        email: 'new@example.com',
        save: jest.fn(),
      })
      .mockResolvedValueOnce({
        _id: USER_ID,
        email: 'other@example.com',
        emailVerifiedAt: undefined,
      })

    await expect(verify(ctx)).rejects.toMatchObject(STALE)
  })

  it('answers already verified when the account was verified before the write', async () => {
    const ctx = setup({ link: { email: 'new@example.com' } })
    ctx.usersService.markEmailVerified.mockResolvedValue(false)
    ctx.usersService.findOne
      .mockResolvedValueOnce({
        _id: USER_ID,
        email: 'new@example.com',
        save: jest.fn(),
      })
      .mockResolvedValueOnce({
        _id: USER_ID,
        email: 'new@example.com',
        emailVerifiedAt: new Date(),
      })

    await expect(verify(ctx)).resolves.toEqual({
      message: 'Email already verified',
    })
  })
})

describe('AuthService verification resend waits', () => {
  const MINUTE = 60 * 1000
  const HOUR = 60 * MINUTE
  const DAY = 24 * HOUR
  const START = new Date('2026-12-01T10:00:00Z').getTime()
  type Row = { email?: string; source?: string; createdAt: Date }

  beforeEach(() => jest.useFakeTimers({ now: START, doNotFake: ['nextTick'] }))
  afterEach(() => jest.useRealTimers())

  // Applies the window and source filters the service sends.
  const setup = (rows: Row[] = []) => {
    const emailVerificationModel: any = jest.fn().mockImplementation((doc) => ({
      save: async () => rows.push({ ...doc, createdAt: new Date() }),
    }))
    emailVerificationModel.updateOne = jest.fn(async ({ _id }, { $set }) => {
      Object.assign(
        rows.find((row: any) => row._id === _id),
        $set,
      )
    })
    emailVerificationModel.find = jest.fn((filter) => {
      const found = rows
        .filter(
          (row) =>
            row.createdAt >= filter.createdAt.$gte &&
            row.source !== filter.source.$ne,
        )
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      const query: any = {
        sort: () => query,
        select: () => query,
        lean: async () => found,
      }
      return query
    })
    const mailService = {
      sendTemplated: jest.fn().mockResolvedValue('sent'),
      notificationsAddress: () => 'notifications@example.com',
    }
    const service = new AuthService(
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any,
      emailVerificationModel,
      mailService as any,
      {} as any,
      {} as any,
      {} as any,
      {} as any, // deviceModel
      {} as any, // appConnectionModel
    )
    return { service, rows, mailService, emailVerificationModel }
  }
  const ago = (ms: number, email?: string, source?: string): Row => ({
    email,
    source,
    createdAt: new Date(START - ms),
  })
  const pass = (ms: number) => jest.setSystemTime(Date.now() + ms)
  const old: any = { _id: 'user_1', email: 'bob@gmail.con' }
  const fixed: any = { _id: 'user_1', email: 'bob@gmail.com' }
  const refused = (wait: string) => ({
    status: 429,
    response: {
      error: `You can request another verification email in ${wait}.`,
    },
  })

  it('waits 1, 3, 5, 30, then 60 minutes between emails', async () => {
    const { service, mailService } = setup()
    await service.sendEmailVerificationEmail(old)

    for (const minutes of [1, 3, 5, 30, 60, 60]) {
      pass(minutes * MINUTE - 1000)
      await expect(
        service.sendEmailVerificationEmail(old),
      ).rejects.toMatchObject(refused('1 second'))
      pass(1000)
      await service.sendEmailVerificationEmail(old)
    }
    expect(mailService.sendTemplated).toHaveBeenCalledTimes(7)
  })

  it('refuses the eleventh email in a day, until the first one is a day old', async () => {
    const rows = Array.from({ length: 10 }, (_, i) =>
      ago((i + 2) * HOUR, 'bob@gmail.con'),
    )
    const { service, mailService } = setup(rows)

    // The oldest is 11 hours old.
    await expect(service.sendEmailVerificationEmail(old)).rejects.toMatchObject(
      refused('13 hours'),
    )
    pass(13 * HOUR + 1000)
    await service.sendEmailVerificationEmail(old)
    expect(mailService.sendTemplated).toHaveBeenCalledTimes(1)
  })

  it.each([
    [1, 30 * 1000, '30 seconds'],
    [3, 30 * 1000, '5 minutes'],
    [5, 30 * 1000, '60 minutes'],
  ])('says how long to wait after %i emails', async (count, last, wait) => {
    const { service } = setup(
      Array.from({ length: count }, (_, i) =>
        ago(last + i * MINUTE, 'bob@gmail.con'),
      ),
    )

    await expect(service.sendEmailVerificationEmail(old)).rejects.toMatchObject(
      refused(wait),
    )
  })

  it('counts rows without an address for the current address', async () => {
    const { service } = setup([ago(MINUTE), ago(2 * MINUTE, 'bob@gmail.con')])

    await expect(service.verificationResendStatus(old)).resolves.toEqual({
      sentCount: 2,
      retryAfterSeconds: 120,
    })
  })

  it('leaves reminder links and rows older than a day out', async () => {
    const { service, mailService } = setup([
      ...Array.from({ length: 10 }, () => ago(1000, 'bob@gmail.con', 'reminder')),
      ...Array.from({ length: 10 }, () => ago(DAY + 1000, 'bob@gmail.con')),
    ])

    await expect(service.verificationResendStatus(old)).resolves.toEqual({
      sentCount: 0,
      retryAfterSeconds: 0,
    })
    await service.sendEmailVerificationEmail(old)
    expect(mailService.sendTemplated).toHaveBeenCalledTimes(1)
  })

  it('starts the waits again for a new address, within the daily maximum', async () => {
    const { service, rows, mailService } = setup(
      Array.from({ length: 8 }, (_, i) => ago((i + 1) * 1000, 'bob@gmail.con')),
    )

    await expect(service.sendVerificationLink(old, 'bob@gmail.com')).resolves.toBe(
      'sent',
    )
    expect(rows[8].email).toBe('bob@gmail.com')
    expect(mailService.sendTemplated).toHaveBeenLastCalledWith(
      expect.objectContaining({ key: 'T1', to: 'bob@gmail.com' }),
    )

    pass(MINUTE)
    await service.sendEmailVerificationEmail(fixed)
    pass(HOUR)
    await expect(service.sendEmailVerificationEmail(fixed)).rejects.toMatchObject(
      refused('23 hours'),
    )
  })

  it('reports the count, the wait and the sender', async () => {
    const { service } = setup([ago(15 * 1000, 'bob@gmail.con')])

    await expect(service.verificationEmailStatus(old)).resolves.toEqual({
      sentCount: 1,
      retryAfterSeconds: 45,
      sender: 'notifications@example.com',
    })
  })

  it('reads only the rows of this account', async () => {
    const { service, emailVerificationModel } = setup()

    await service.verificationResendStatus(old)
    expect(emailVerificationModel.find).toHaveBeenCalledWith(
      expect.objectContaining({ user: 'user_1' }),
    )
  })

  it.each(['failed', 'skipped'])(
    'answers 422 and waits only a minute when the email is %s',
    async (result) => {
      const { service, mailService } = setup([
        ago(4 * MINUTE, 'bob@gmail.con'),
        ago(5 * MINUTE, 'bob@gmail.con'),
      ])
      mailService.sendTemplated.mockResolvedValue(result)

      await expect(
        service.sendEmailVerificationEmail(old),
      ).rejects.toMatchObject({ status: 422 })
      await expect(service.verificationResendStatus(old)).resolves.toEqual({
        sentCount: 2,
        retryAfterSeconds: 60,
      })
    },
  )

  it('adds no growing wait when the send throws', async () => {
    const { service, rows, mailService } = setup()
    mailService.sendTemplated.mockRejectedValue(new Error('down'))

    await expect(service.sendEmailVerificationEmail(old)).rejects.toThrow('down')
    expect((rows[0] as any).sendFailed).toBe(true)
  })

  it('names the row in each link', async () => {
    const { service, rows, mailService } = setup()

    await service.sendEmailVerificationEmail(old)
    const { verificationUrl } = mailService.sendTemplated.mock.calls[0][0].vars
    const code = new URL(verificationUrl).searchParams.get('verificationCode')
    const row = rows[0] as any
    expect(code.startsWith(`${row._id}.`)).toBe(true)
    expect(bcrypt.compareSync(code, row.verificationCode)).toBe(true)
  })
})
