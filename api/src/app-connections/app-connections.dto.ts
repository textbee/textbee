import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { APP_SCOPES } from '../auth/schemas/api-key.schema'
import { APP_CONNECTION_KINDS } from './schemas/app-connection.schema'

const KIND_TEXT =
  "How textbee knows the app. known: an app textbee knows by its published identity or return host. web: an https app textbee does not know. local: an app on the user's computer, reached on a local address. app: a desktop app reached by its own address scheme."

// The body of POST /auth/app-connections
export class CreateAppConnectionDTO {
  @ApiProperty({
    type: String,
    minLength: 1,
    maxLength: 60,
    description:
      'The name the page, the key and the email use for the app. No control characters. Leading and trailing spaces are removed.',
    example: 'Cursor',
  })
  appName: string

  @ApiProperty({
    type: Boolean,
    description:
      'True only when textbee knows who the app is. The page then shows a "Verified" tag.',
    example: true,
  })
  nameConfirmed: boolean

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: 60,
    description:
      'The name the app gave itself, when textbee cannot confirm it. No control characters. Empty or null means none.',
    example: 'Cursor',
  })
  claimedName?: string | null

  @ApiProperty({
    type: String,
    enum: APP_CONNECTION_KINDS,
    description: KIND_TEXT,
    example: 'known',
  })
  kind: string

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: 253,
    description:
      "The host of the app's published identity, for an identity textbee does not know. A plain host name without a port.",
    example: 'n8n.example.com',
  })
  identityHost?: string | null

  @ApiProperty({
    type: String,
    minLength: 1,
    maxLength: 253,
    description:
      'The host or address scheme the user returns to after a decision, as the page shows it. Letters, digits and . _ ~ : + - [ ] only.',
    example: 'anysphere.cursor-mcp',
  })
  returnHost: string

  @ApiProperty({
    type: String,
    format: 'uri',
    description:
      'The MCP server page the browser goes to after Allow or Cancel. Must be one of the addresses this server allows (APP_CONNECTIONS_RETURN_URLS).',
    example: 'https://mcp.textbee.dev/oauth/return',
  })
  returnUrl: string

  @ApiProperty({
    type: String,
    pattern: '^[0-9a-f]{24}$',
    description:
      "A hash of the app's client id from the MCP server: 24 lowercase hex characters. Used to count connections per app.",
    example: '5b1f0c2e9a7d4c3b8e6f1a2d',
  })
  clientKey: string
}

// The answer to POST /auth/app-connections
export class AppConnectionCreatedDTO {
  @ApiProperty({
    type: String,
    description:
      'The random id of the request: 16 random bytes in base64url, 22 characters.',
    example: 'q3Jx0sV8n2LwYbE5aT7cKw',
  })
  id: string

  @ApiProperty({
    type: String,
    description:
      'The secret for the collect call: 32 random bytes in base64url, 43 characters. Only the MCP server holds it; textbee stores its SHA-256 hash.',
    example: 'q3Jx0sV8n2LwYbE5aT7cK1mP9dR4uH6gZfNi8oWlCeA',
  })
  collectToken: string

  @ApiProperty({
    type: String,
    format: 'uri',
    description:
      'The dashboard page where the user signs in and allows the app.',
    example:
      'https://app.textbee.dev/connect-app?id=q3Jx0sV8n2LwYbE5aT7cKw&ref=connect-claude',
  })
  approveUrl: string

  @ApiProperty({
    type: String,
    format: 'date-time',
    description:
      'When the request ends if it is not collected: 30 minutes after it was made.',
    example: '2026-12-07T12:30:00.000Z',
  })
  expiresAt: string

  @ApiProperty({
    type: String,
    enum: APP_SCOPES,
    nullable: true,
    description:
      'sheets when the key of this request will be limited to what textbee for Google Sheets needs. Null for every other app.',
    example: null,
  })
  appScope: string | null
}

export class AppConnectionAccountDTO {
  @ApiProperty({
    type: String,
    description: 'The email of the signed-in account.',
    example: 'sam@example.com',
  })
  email: string

  @ApiProperty({
    type: Boolean,
    description:
      'Whether the account verified its email. An unverified account cannot send SMS.',
    example: true,
  })
  emailVerified: boolean

  @ApiProperty({
    type: Number,
    description:
      'How many devices the account has. With none, the app cannot send SMS yet.',
    example: 1,
  })
  deviceCount: number
}

// The answer to GET /auth/app-connections/:id
export class AppConnectionViewDTO {
  @ApiProperty({
    type: String,
    enum: ['pending', 'approved', 'denied'],
    description:
      'pending: nobody decided yet. approved or denied: this account decided and the MCP server has not collected the decision yet. The page shows the buttons again in each case.',
    example: 'pending',
  })
  status: string

  @ApiProperty({
    type: String,
    description: 'The name the page uses for the app.',
    example: 'Cursor',
  })
  appName: string

  @ApiProperty({
    type: Boolean,
    description: 'True only when textbee knows who the app is.',
    example: true,
  })
  nameConfirmed: boolean

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'The name the app gave itself, when textbee cannot confirm it. Null when none.',
    example: null,
  })
  claimedName: string | null

  @ApiProperty({
    type: String,
    enum: APP_CONNECTION_KINDS,
    description: KIND_TEXT,
    example: 'known',
  })
  kind: string

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      "The host of the app's published identity, for an identity textbee does not know. Null when none.",
    example: null,
  })
  identityHost: string | null

  @ApiProperty({
    type: String,
    description:
      'The host or address scheme the user returns to after a decision.',
    example: 'anysphere.cursor-mcp',
  })
  returnHost: string

  @ApiProperty({
    type: String,
    enum: APP_SCOPES,
    nullable: true,
    description:
      'What the key of this app may do, when it differs from other apps. sheets: textbee for Google Sheets. Its key works only for bulk sends, messages, devices, templates and plan usage. Null for every other app.',
    example: null,
  })
  appScope: string | null

  @ApiProperty({
    type: String,
    format: 'date-time',
    description: 'When the request ends.',
    example: '2026-12-07T12:30:00.000Z',
  })
  expiresAt: string

  @ApiProperty({
    type: AppConnectionAccountDTO,
    description: 'Facts about the signed-in account for the page notes.',
  })
  account: AppConnectionAccountDTO
}

// The answer to POST /auth/app-connections/:id/approve and /deny
export class AppConnectionDecisionDTO {
  @ApiProperty({
    type: String,
    enum: ['approved', 'denied'],
    description: 'The decision that was stored.',
    example: 'approved',
  })
  status: string

  @ApiProperty({
    type: String,
    format: 'uri',
    description:
      'The MCP server page to open next. It carries the request id and a new approval secret (43 characters). Each click makes a new secret, and the earlier one stops working.',
    example:
      'https://mcp.textbee.dev/oauth/return?id=q3Jx0sV8n2LwYbE5aT7cKw&approval=Zx81mP9dR4uH6gZfNi8oWlCeAq3Jx0sV8n2LwYbE5aT',
  })
  returnUrl: string
}

// The body of POST /auth/app-connections/:id/collect
export class CollectAppConnectionDTO {
  @ApiProperty({
    type: String,
    pattern: '^[A-Za-z0-9_-]{43}$',
    description: 'The collect token from the create answer.',
    example: 'q3Jx0sV8n2LwYbE5aT7cK1mP9dR4uH6gZfNi8oWlCeA',
  })
  collectToken: string

  @ApiProperty({
    type: String,
    pattern: '^[A-Za-z0-9_-]{43}$',
    description:
      'The approval secret from the address the browser opened after the decision.',
    example: 'Zx81mP9dR4uH6gZfNi8oWlCeAq3Jx0sV8n2LwYbE5aT',
  })
  approvalSecret: string
}

export class ConnectedAccountDTO {
  @ApiProperty({
    type: String,
    description: 'The id of the account.',
    example: '6751c2ab3d4e5f6a7b8c9d0f',
  })
  id: string

  @ApiPropertyOptional({
    type: String,
    format: 'email',
    description: 'The email address of the account.',
    example: 'ada@example.com',
  })
  email?: string
}

// The answer to POST /auth/app-connections/:id/collect
export class AppConnectionCollectedDTO {
  @ApiProperty({
    type: String,
    enum: ['approved', 'denied'],
    description:
      'approved: the user allowed the app, and the key is in apiKey. denied: the user cancelled; there is no key.',
    example: 'approved',
  })
  status: string

  @ApiPropertyOptional({
    type: String,
    description:
      'Only when approved. The new key, shown this one time. It works only for sending SMS, reading messages and conversations, seeing, pausing and cancelling bulk sends, listing devices, account totals, templates, plan usage and webhooks. The key of textbee for Google Sheets works only for bulk sends, messages, devices, templates and plan usage.',
    example: 'txb_4fKq9ZxT2mPa7LsW1nVb8CyR3dHe6JuQ',
  })
  apiKey?: string

  @ApiPropertyOptional({
    type: String,
    description:
      'Only when approved. The id of the new key, as GET /auth/api-keys lists it.',
    example: '6751c2ab3d4e5f6a7b8c9d0e',
  })
  keyId?: string

  @ApiPropertyOptional({
    type: ConnectedAccountDTO,
    description:
      'Only when approved. The account that allowed the app, so the app can show who is connected.',
  })
  account?: ConnectedAccountDTO
}

// The answer to POST /auth/app-connections/revoke-older
export class AppConnectionsRevokedDTO {
  @ApiProperty({
    type: Number,
    description: 'How many older keys of this app stopped working.',
    example: 1,
  })
  revoked: number
}

// The body of every error answer of these routes
export class AppConnectionErrorDTO {
  @ApiProperty({
    type: String,
    description:
      'A fixed code: invalid_request, unauthorized, app_connections_off, not_found, other_account, expired, used, pending, account_blocked, app_key_required.',
    example: 'expired',
  })
  error: string

  @ApiPropertyOptional({
    type: String,
    description:
      'Only with invalid_request: the first field that broke its rule, or body when the body is not an object.',
    example: 'appName',
  })
  field?: string
}
