import { describe, expect, it } from 'vitest'
import {
  appLabel,
  appLabelStart,
  cleanConnectionId,
  connectedAppLabel,
  connectedAppLabelStart,
  connectedAppName,
  connectionErrorOf,
  nameLine,
  needsWarning,
  readView,
  returnLine,
  returnTarget,
  safeReturnUrl,
  type AppConnectionView,
} from './app-connection'

const ID = 'q3Jx0sV8n2LwYbE5aT7cKw'

const view = (over: Partial<AppConnectionView> = {}): AppConnectionView => ({
  status: 'pending',
  appName: 'Claude',
  nameConfirmed: true,
  claimedName: null,
  kind: 'known',
  identityHost: null,
  returnHost: 'claude.ai',
  appScope: null,
  expiresAt: '2026-12-07T12:30:00.000Z',
  account: { email: 'sam@example.com', emailVerified: true, deviceCount: 1 },
  ...over,
})

// The cases of the naming table, as the hosted MCP server sends them
const KNOWN = view()
const IDENTITY = view({
  appName: 'n8n.example.com',
  nameConfirmed: false,
  claimedName: 'n8n',
  kind: 'web',
  identityHost: 'n8n.example.com',
  returnHost: 'n8n.example.com',
})
const SCHEME = view({
  appName: 'Cursor',
  nameConfirmed: false,
  kind: 'app',
  returnHost: 'cursor',
})
const LOCAL_NAMED = view({
  appName: 'Gemini CLI MCP Client',
  nameConfirmed: false,
  claimedName: 'Gemini CLI MCP Client',
  kind: 'local',
  returnHost: 'localhost',
})
const LOCAL_UNNAMED = view({
  appName: 'an app on your computer',
  nameConfirmed: false,
  kind: 'local',
  returnHost: 'localhost',
})
const WEB = view({
  appName: 'librechat.example.com',
  nameConfirmed: false,
  claimedName: 'LibreChat MCP Client',
  kind: 'web',
  returnHost: 'librechat.example.com',
})

describe('cleanConnectionId', () => {
  it('keeps a 22 character base64url id', () => {
    expect(cleanConnectionId(ID)).toBe(ID)
    expect(cleanConnectionId('A-_b'.repeat(5) + 'zz')).toBe('A-_bA-_bA-_bA-_bA-_bzz')
  })

  it('refuses anything else', () => {
    expect(cleanConnectionId(undefined)).toBeUndefined()
    expect(cleanConnectionId('')).toBeUndefined()
    expect(cleanConnectionId(ID.slice(1))).toBeUndefined()
    expect(cleanConnectionId(`${ID}x`)).toBeUndefined()
    expect(cleanConnectionId('q3Jx0sV8n2LwYbE5aT7c/w')).toBeUndefined()
    expect(cleanConnectionId(['a'])).toBeUndefined()
  })
})

describe('readView', () => {
  it('reads a full answer', () => {
    expect(readView(KNOWN)).toEqual(KNOWN)
  })

  it('turns empty names into null and fills missing account facts safely', () => {
    const read = readView({
      ...KNOWN,
      claimedName: '',
      identityHost: '  ',
      account: { email: 'sam@example.com' },
    })
    expect(read?.claimedName).toBeNull()
    expect(read?.identityHost).toBeNull()
    expect(read?.account).toEqual({
      email: 'sam@example.com',
      emailVerified: true,
      deviceCount: 1,
    })
  })

  it('keeps a scope it knows and reads anything else as none', () => {
    expect(readView({ ...KNOWN, appScope: 'sheets' })?.appScope).toBe('sheets')
    for (const appScope of [undefined, null, '', 'Sheets', 'other', ['sheets']]) {
      expect(readView({ ...KNOWN, appScope })?.appScope).toBeNull()
    }
  })

  it('refuses an answer it cannot show', () => {
    expect(readView(null)).toBeNull()
    expect(readView('pending')).toBeNull()
    expect(readView({ ...KNOWN, status: 'collected' })).toBeNull()
    expect(readView({ ...KNOWN, appName: ' ' })).toBeNull()
    expect(readView({ ...KNOWN, kind: 'other' })).toBeNull()
    expect(readView({ ...KNOWN, account: null })).toBeNull()
  })
})

describe('safeReturnUrl', () => {
  it('allows https, and http only on this computer', () => {
    expect(safeReturnUrl('https://mcp.textbee.dev/oauth/return?id=a&approval=b')).toBe(
      'https://mcp.textbee.dev/oauth/return?id=a&approval=b'
    )
    expect(safeReturnUrl('http://localhost:3005/oauth/return?id=a')).toBe(
      'http://localhost:3005/oauth/return?id=a'
    )
    expect(safeReturnUrl('http://127.0.0.1:3005/oauth/return')).toBe(
      'http://127.0.0.1:3005/oauth/return'
    )
    expect(safeReturnUrl('http://mcp.textbee.dev/oauth/return')).toBeNull()
    expect(safeReturnUrl('javascript:alert(1)')).toBeNull()
    expect(safeReturnUrl('/oauth/return')).toBeNull()
    expect(safeReturnUrl(undefined)).toBeNull()
  })
})

describe('connectionErrorOf', () => {
  it('maps each error answer to its state', () => {
    expect(connectionErrorOf(404, { error: 'not_found' })).toBe('not_found')
    expect(connectionErrorOf(409, { error: 'other_account' })).toBe('other_account')
    expect(connectionErrorOf(410, { error: 'expired' })).toBe('expired')
    expect(connectionErrorOf(410, { error: 'used' })).toBe('used')
    expect(connectionErrorOf(410, undefined)).toBe('expired')
    expect(connectionErrorOf(403, { error: 'account_blocked' })).toBe('account_blocked')
  })

  it('leaves errors that may pass on a retry', () => {
    expect(connectionErrorOf(undefined, undefined)).toBeNull()
    expect(connectionErrorOf(500, { error: 'server_error' })).toBeNull()
    expect(connectionErrorOf(429, { error: 'too_many_requests' })).toBeNull()
    expect(connectionErrorOf(409, { error: 'conflict' })).toBeNull()
    expect(connectionErrorOf(403, { error: 'forbidden' })).toBeNull()
  })
})

describe('app names on the connect page', () => {
  it('quotes only a name the app gave itself', () => {
    expect(appLabel(KNOWN)).toBe('Claude')
    expect(appLabel(IDENTITY)).toBe('n8n.example.com')
    expect(appLabel(SCHEME)).toBe('Cursor')
    expect(appLabel(LOCAL_NAMED)).toBe('"Gemini CLI MCP Client"')
    expect(appLabel(LOCAL_UNNAMED)).toBe('an app on your computer')
    expect(appLabel(WEB)).toBe('librechat.example.com')
  })

  it('starts a sentence with a capital only for the generic name', () => {
    expect(appLabelStart(LOCAL_UNNAMED)).toBe('An app on your computer')
    expect(appLabelStart(view({ appName: 'goose' }))).toBe('goose')
  })

  it('says "your app" for the way back unless textbee knows the app', () => {
    expect(returnTarget(KNOWN)).toBe('Claude')
    expect(returnTarget(SCHEME)).toBe('your app')
    expect(returnTarget(LOCAL_NAMED)).toBe('your app')
    expect(returnTarget(null)).toBe('your app')
  })

  it('writes the name line for each case', () => {
    expect(nameLine(KNOWN)).toBeNull()
    expect(nameLine(IDENTITY)).toBe(
      'It calls itself n8n. textbee confirmed only that it comes from n8n.example.com.'
    )
    expect(nameLine({ ...IDENTITY, claimedName: null })).toBe(
      'textbee confirmed only that it comes from n8n.example.com.'
    )
    expect(nameLine(SCHEME)).toBeNull()
    expect(nameLine(LOCAL_NAMED)).toBe('textbee cannot confirm this name.')
    expect(nameLine(LOCAL_UNNAMED)).toBeNull()
    expect(nameLine(WEB)).toBe('textbee cannot confirm this name.')
  })

  it('writes the return line for each kind', () => {
    expect(returnLine(LOCAL_NAMED)).toBe(
      'After you allow, you return to the app on your computer.'
    )
    expect(returnLine(view({ kind: 'app', returnHost: 'com.example.app' }))).toBe(
      'After you allow, you return to an app on your computer (com.example.app).'
    )
    expect(returnLine(KNOWN)).toBe('After you allow, you return to claude.ai.')
    expect(returnLine(WEB)).toBe('After you allow, you return to librechat.example.com.')
  })

  it('warns only for a web app textbee does not know', () => {
    expect(needsWarning(WEB)).toBe(true)
    expect(needsWarning(IDENTITY)).toBe(true)
    expect(needsWarning(KNOWN)).toBe(false)
    expect(needsWarning(LOCAL_NAMED)).toBe(false)
    expect(needsWarning(SCHEME)).toBe(false)
  })
})

describe('app names on the API keys page', () => {
  const app = (name: string, confirmed: boolean) => ({
    name,
    confirmed,
    kind: confirmed ? 'known' : 'local',
    returnHost: 'localhost',
  })

  it('keeps the unconfirmed mark for a web app and a desktop app scheme', () => {
    for (const kind of ['web', 'app']) {
      expect(
        connectedAppName({
          name: 'Some App (unconfirmed)',
          app: { name: 'app.example.com', confirmed: false, kind, returnHost: 'app.example.com' },
        })
      ).toBe('Some App (unconfirmed)')
    }
    expect(connectedAppName({ name: 'Old App (unconfirmed)', app: null })).toBe(
      'Old App (unconfirmed)'
    )
  })

  it('shows the known name, and a local app without the unconfirmed mark', () => {
    expect(connectedAppName({ name: 'Claude', app: app('Claude', true) })).toBe('Claude')
    expect(
      connectedAppName({
        name: 'Gemini CLI MCP Client (unconfirmed)',
        app: app('Gemini CLI MCP Client', false),
      })
    ).toBe('Gemini CLI MCP Client')
    expect(
      connectedAppName({
        name: 'an app on your computer (unconfirmed)',
        app: app('an app on your computer', false),
      })
    ).toBe('An app on your computer')
    expect(connectedAppName({ name: '', app: null })).toBe('Connected app')
  })

  it('names the app in sentences, quoted when textbee cannot vouch for it', () => {
    expect(connectedAppLabel({ app: app('Claude', true) })).toBe('Claude')
    expect(connectedAppLabel({ app: app('Cline', false) })).toBe('"Cline"')
    expect(connectedAppLabel({ app: app('an app on your computer', false) })).toBe('this app')
    expect(connectedAppLabelStart({ app: null, name: 'x' })).toBe('This app')
  })
})
