import {
  DEFAULT_IDLE_DAYS,
  DEFAULT_RETURN_URL,
  allowedReturnUrls,
  connectionKeyName,
  connectionRef,
  emailKeyName,
  idleDays,
  isPublicId,
  newPublicId,
  newSecret,
  parseCollectBody,
  parseCreateBody,
  secretMatches,
  sha256,
} from './app-connection-input'

describe('app connection input', () => {
  const env = { ...process.env }
  afterEach(() => {
    process.env = { ...env }
  })

  it('makes ids of 22 and secrets of 43 base64url characters', () => {
    expect(newPublicId()).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect(newSecret()).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(isPublicId(newPublicId())).toBe(true)
    expect(isPublicId('../../etc')).toBe(false)
    expect(isPublicId({ $ne: null })).toBe(false)
  })

  it('compares a secret with its stored hash', () => {
    const secret = newSecret()
    expect(secretMatches(secret, sha256(secret))).toBe(true)
    expect(secretMatches(newSecret(), sha256(secret))).toBe(false)
    expect(secretMatches(secret, undefined)).toBe(false)
    expect(secretMatches(secret, 'short')).toBe(false)
  })

  it('reads the return pages from the env, with the hosted server as default', () => {
    delete process.env.APP_CONNECTIONS_RETURN_URLS
    expect([...allowedReturnUrls()]).toEqual([DEFAULT_RETURN_URL])
    process.env.APP_CONNECTIONS_RETURN_URLS =
      ' https://a.example/r ,, https://b.example/r '
    expect([...allowedReturnUrls()]).toEqual([
      'https://a.example/r',
      'https://b.example/r',
    ])
  })

  it('keeps only absolute https return pages, and http on this machine', () => {
    process.env.APP_CONNECTIONS_RETURN_URLS = [
      'mcp.example/oauth/return',
      '/oauth/return',
      'http://mcp.example/oauth/return',
      'javascript:alert(1)',
      'https://mcp.example/oauth/return',
      'http://localhost:3001/oauth/return',
    ].join(',')
    expect([...allowedReturnUrls()]).toEqual([
      'https://mcp.example/oauth/return',
      'http://localhost:3001/oauth/return',
    ])
  })

  it('reads the idle limit, and keeps the default for a bad value', () => {
    delete process.env.APP_CONNECTION_IDLE_DAYS
    expect(idleDays()).toBe(DEFAULT_IDLE_DAYS)
    for (const bad of ['', '0', '-5', 'ninety']) {
      process.env.APP_CONNECTION_IDLE_DAYS = bad
      expect(idleDays()).toBe(90)
    }
    process.env.APP_CONNECTION_IDLE_DAYS = '30'
    expect(idleDays()).toBe(30)
  })

  describe('parseCreateBody', () => {
    const body = {
      appName: 'Claude',
      nameConfirmed: true,
      kind: 'known',
      returnHost: 'claude.ai',
      returnUrl: DEFAULT_RETURN_URL,
      clientKey: '5b1f0c2e9a7d4c3b8e6f1a2d',
    }

    it('accepts the plan example and every return host form', () => {
      for (const returnHost of [
        'anysphere.cursor-mcp',
        'localhost:8787',
        '127.0.0.1',
        '[::1]:3000',
        'com.example.app',
        'vscode',
      ]) {
        expect(parseCreateBody({ ...body, returnHost }).ok).toBe(true)
      }
    })

    it('accepts names of exactly 60 characters, counted as characters', () => {
      expect(parseCreateBody({ ...body, appName: 'x'.repeat(60) }).ok).toBe(
        true,
      )
      expect(
        parseCreateBody({ ...body, appName: '\u{1F41D}'.repeat(60) }).ok,
      ).toBe(true)
      expect(parseCreateBody({ ...body, claimedName: 'y'.repeat(60) }).ok).toBe(
        true,
      )
    })

    it('refuses control characters and line separators in names', () => {
      for (const appName of ['a\u0000b', 'a\u007fb', 'a\u0085b', 'a b']) {
        expect(parseCreateBody({ ...body, appName })).toEqual({
          ok: false,
          field: 'appName',
        })
      }
    })

    it('drops an empty claimed name and lowercases the identity host', () => {
      const result = parseCreateBody({
        ...body,
        claimedName: '  ',
        identityHost: 'N8N.Example.com',
      })
      expect(result).toEqual({
        ok: true,
        value: { ...body, identityHost: 'n8n.example.com' },
      })
    })

    it('ignores fields it does not know', () => {
      const result = parseCreateBody({ ...body, status: 'approved', user: 'x' })
      expect(result.ok && result.value).not.toHaveProperty('status')
      expect(result.ok && result.value).not.toHaveProperty('user')
    })
  })

  it('reads the two collect secrets only in their exact form', () => {
    const secrets = { collectToken: newSecret(), approvalSecret: newSecret() }
    expect(parseCollectBody(secrets)).toEqual(secrets)
    expect(
      parseCollectBody({ ...secrets, approvalSecret: undefined }),
    ).toBeNull()
    expect(
      parseCollectBody({ ...secrets, collectToken: { $ne: '' } }),
    ).toBeNull()
    expect(parseCollectBody(null)).toBeNull()
  })

  describe('connectionRef', () => {
    const ref = (appName: string, rest = {}) =>
      connectionRef({ appName, nameConfirmed: true, kind: 'known', ...rest })

    it('uses the known name', () => {
      expect(ref('Claude')).toBe('connect-claude')
      expect(ref('VS Code')).toBe('connect-vs-code')
    })

    it('uses the own name of an app textbee does not know', () => {
      expect(
        ref('127.0.0.1', {
          nameConfirmed: false,
          claimedName: 'Claude Code (textbee)',
          kind: 'app',
        }),
      ).toBe('connect-claude-code-textbee')
      expect(
        ref('librechat.example.com', { nameConfirmed: false, kind: 'web' }),
      ).toBe('connect-librechat-example-com')
    })

    it('is safe in a link for any name', () => {
      expect(ref('a&ref=x#"<b>')).toBe('connect-a-ref-x-b')
      expect(ref('\u{1F41D}')).toBe('connect')
      expect(ref('x'.repeat(100))).toBe(`connect-${'x'.repeat(40)}`)
    })
  })

  describe('connectionKeyName', () => {
    it('uses the known name for a confirmed app or a known scheme', () => {
      expect(
        connectionKeyName({
          appName: 'Claude',
          nameConfirmed: true,
          kind: 'known',
        }),
      ).toBe('Claude')
      expect(
        connectionKeyName({
          appName: 'Cursor',
          nameConfirmed: false,
          kind: 'app',
        }),
      ).toBe('Cursor')
    })

    it('marks a name the app chose as unconfirmed', () => {
      expect(
        connectionKeyName({
          appName: 'n8n.example.com',
          nameConfirmed: false,
          claimedName: 'n8n',
          kind: 'web',
        }),
      ).toBe('n8n (unconfirmed)')
      expect(
        connectionKeyName({
          appName: 'Some App',
          nameConfirmed: false,
          claimedName: 'Some App',
          kind: 'app',
        }),
      ).toBe('Some App (unconfirmed)')
      expect(
        connectionKeyName({
          appName: 'librechat.example.com',
          nameConfirmed: false,
          kind: 'web',
        }),
      ).toBe('librechat.example.com (unconfirmed)')
    })

    it('cuts to 60 characters and never cuts off the mark', () => {
      const long = connectionKeyName({
        appName: 'a'.repeat(60),
        nameConfirmed: false,
        claimedName: 'b'.repeat(60),
        kind: 'local',
      })
      expect(long).toHaveLength(60)
      expect(long.endsWith(' (unconfirmed)')).toBe(true)
      expect(
        connectionKeyName({
          appName: 'c'.repeat(60),
          nameConfirmed: true,
          kind: 'known',
        }),
      ).toHaveLength(60)
    })
  })

  describe('emailKeyName', () => {
    it('keeps a known name as it is', () => {
      expect(
        emailKeyName({
          appName: 'VS Code',
          nameConfirmed: true,
          kind: 'known',
        }),
      ).toBe('VS Code')
      expect(
        emailKeyName({
          appName: 'n8n.cloud',
          nameConfirmed: true,
          kind: 'known',
        }),
      ).toBe('n8n.cloud')
      expect(
        emailKeyName({ appName: 'Cursor', nameConfirmed: false, kind: 'app' }),
      ).toBe('Cursor')
    })

    it('puts spaces in place of dots and slashes in a name textbee does not know', () => {
      expect(
        emailKeyName({
          appName: 'librechat.example.com',
          nameConfirmed: false,
          kind: 'web',
        }),
      ).toBe('librechat example com (unconfirmed)')
      expect(
        emailKeyName({
          appName: 'x.example.com',
          nameConfirmed: false,
          claimedName: 'https://evil.example/login\\now',
          kind: 'web',
        }),
      ).toBe('https: evil example login now (unconfirmed)')
      expect(
        emailKeyName({
          appName: 'a',
          nameConfirmed: false,
          claimedName: 'Gemini CLI',
          kind: 'local',
        }),
      ).toBe('Gemini CLI (unconfirmed)')
    })

    it('leaves the key name itself unchanged', () => {
      expect(
        connectionKeyName({
          appName: 'librechat.example.com',
          nameConfirmed: false,
          kind: 'web',
        }),
      ).toBe('librechat.example.com (unconfirmed)')
    })
  })
})
