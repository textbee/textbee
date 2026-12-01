import { ApiProperty } from '@nestjs/swagger'

// The answer to POST /auth/device-links
export class DeviceLinkCreatedDTO {
  @ApiProperty({
    type: String,
    description: 'The code to approve in the browser, shown with a hyphen.',
    example: 'K7QX-2M9P',
  })
  displayCode: string

  @ApiProperty({
    type: String,
    description: 'The approve page with the code filled in, to open on this phone or show as a QR code.',
    example: 'https://app.textbee.dev/link-device?code=K7QX-2M9P',
  })
  linkUrl: string

  @ApiProperty({
    type: String,
    description: 'The approve page without the scheme, to type on another device.',
    example: 'app.textbee.dev/link-device',
  })
  manualUrl: string

  @ApiProperty({
    type: String,
    description:
      'The secret for POST /auth/device-links/poll. Only the phone holds it; the server stores its hash.',
    example: 'q3Jx0sV8n2LwYbE5aT7cK1mP9dR4uH6gZfNi8oWlCeA',
  })
  pollToken: string

  @ApiProperty({
    type: String,
    format: 'date-time',
    description: 'When the code expires if nobody approves it.',
    example: '2026-11-26T12:10:00.000Z',
  })
  expiresAt: string

  @ApiProperty({
    type: Number,
    description:
      'Whole seconds until expiresAt, counted on the server clock, so a wrong phone clock does not change a countdown.',
    example: 600,
  })
  secondsLeft: number

  @ApiProperty({
    type: Number,
    description: 'How many seconds the app waits between polls.',
    example: 3,
  })
  pollIntervalSeconds: number

  @ApiProperty({
    type: Boolean,
    description: 'True when the app should open linkUrl in the browser by itself.',
    example: false,
  })
  autoOpenBrowser: boolean
}

export class DeviceLinkCreatedResponseDTO {
  @ApiProperty({ type: DeviceLinkCreatedDTO, description: 'The new sign-in request.' })
  data: DeviceLinkCreatedDTO
}
