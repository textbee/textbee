import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { NOTIFICATION_ICONS } from './rules/icons'
import { CHECKOUT_INTERVALS } from './rules/notification-ranker'
import {
  ACTION_TYPES,
  CHECKOUT_PLANS,
  MAX_SNOOZE_HOURS,
  NOTIFICATION_SIZES,
} from './schemas/dashboard-notification.schema'

// Response and input shapes for the dashboard feed. Note this app has no global
// ValidationPipe, so the class-validator style used elsewhere would be
// decorative here: the controller checks these bodies by hand.

export class NotificationActionDTO {
  @ApiProperty({
    example: 'Upgrade to Pro',
    description: 'Can hold a {{name}} date token, see values.',
  })
  label: string

  @ApiProperty({
    enum: ACTION_TYPES,
    required: false,
    description:
      'What the button does. Absent means link. checkout opens the checkout of plan, payment_portal the customer portal, verify_email the verification page. snooze and done close the message through the dismiss endpoint. Do not show an unknown type.',
  })
  type?: string

  @ApiProperty({
    example: '/dashboard/messaging/history',
    required: false,
    description: 'Only for link. Do not show a link without it.',
  })
  href?: string

  @ApiProperty({ example: 'primary', required: false })
  style?: string

  @ApiProperty({
    example: 'self',
    required: false,
    description: 'Only for link: self, or blank for a new tab.',
  })
  target?: string

  @ApiProperty({
    enum: CHECKOUT_PLANS,
    required: false,
    description: 'Only for checkout: the plan to sell.',
  })
  plan?: string

  @ApiProperty({
    enum: CHECKOUT_INTERVALS,
    required: false,
    description:
      'Only for checkout: the billing interval to select. A live promotion for the plan decides it first, then the notification. Absent means the default interval of the dashboard.',
  })
  interval?: string

  @ApiProperty({
    example: 6,
    minimum: 1,
    maximum: MAX_SNOOZE_HOURS,
    required: false,
    description:
      'Only for snooze: hours until the message comes back. For display, the server uses its own value.',
  })
  hours?: number

  @ApiProperty({
    enum: NOTIFICATION_ICONS,
    required: false,
    description: 'Icon on the button.',
  })
  icon?: string

  @ApiProperty({
    required: false,
    description:
      'Whether a click also closes the message. Absent means true in a modal and false in a tile.',
  })
  closeOnClick?: boolean
}

export class ServedNotificationDTO {
  @ApiProperty({ description: 'Identifier to send back with events.' })
  id: string

  @ApiProperty({
    description: 'Stable slug. Selects a bespoke renderer where one exists.',
    example: 'upgrade-to-pro',
  })
  key: string

  @ApiProperty({ enum: ['system', 'campaign'] })
  kind: string

  @ApiProperty({ enum: ['tile', 'modal'] })
  placement: string

  @ApiProperty({ enum: ['info', 'success', 'warning', 'critical', 'promo'] })
  tone: string

  @ApiProperty({ example: 'standard' })
  renderer: string

  @ApiProperty({ description: 'Position in the stack, starting at one.' })
  rank: number

  @ApiProperty({ description: 'Which copy was chosen, for reporting.' })
  variantId: string

  @ApiProperty({ description: 'Can hold a {{name}} date token, see values.' })
  title: string

  @ApiProperty({
    required: false,
    description:
      'Can hold a {{name}} date token, see values. Accepts **bold**, [label](link), lines that start with "- " for a list, and line breaks. No HTML. A backslash before a character means that character as plain text.',
  })
  body?: string

  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: { type: 'string', format: 'date-time' },
    example: { 'usage.resetAt': '2030-04-17T09:30:00.000Z' },
    description:
      'Dates for the {{name}} tokens in title, body and labels, to print in the time zone of the reader. Every other value is already filled in. Absent when there is no date.',
  })
  values?: Record<string, string>

  @ApiProperty({
    enum: NOTIFICATION_ICONS,
    required: false,
    description: 'Icon of the message.',
  })
  icon?: string

  @ApiProperty({
    enum: NOTIFICATION_SIZES,
    required: false,
    description: 'Absent means compact.',
  })
  size?: string

  @ApiProperty({
    required: false,
    description: 'Whether a tile stays at the top while the page scrolls.',
  })
  sticky?: boolean

  @ApiProperty({
    required: false,
    example: 'https://docs.google.com/forms/d/e/example/viewform',
    description:
      'Only for a modal: a Google Form to show inside it. Always starts with https://docs.google.com/forms/.',
  })
  embedUrl?: string

  @ApiProperty({
    required: false,
    example: 'https://example.com/image.png',
    description:
      'Only for a modal: an image to show inside it. Always starts with https://.',
  })
  imageUrl?: string

  @ApiProperty({
    type: [String],
    required: false,
    example: ['/dashboard/messaging/*'],
    description:
      'Dashboard paths that show the message. A * at the end matches everything below. Absent means every page. Filter by page before applying the limits.',
  })
  pages?: string[]

  @ApiProperty({
    required: false,
    minimum: 0,
    example: 5,
    description: 'Seconds to wait before the message shows. Absent means 0.',
  })
  showAfterSeconds?: number

  @ApiProperty({
    required: false,
    description:
      'True for a tile that shows even when maxTilesAtOnce is reached. It still takes a place.',
  })
  skipsLimit?: boolean

  @ApiProperty({
    required: false,
    example: 'quota',
    description:
      'One page shows only the first message of a group. Apply it after the pages filter.',
  })
  group?: string

  @ApiProperty({
    required: false,
    description:
      'True when the text holds a value that gets old fast, such as a message count. Do not show it from a stored answer.',
  })
  volatile?: boolean

  @ApiProperty({
    type: [NotificationActionDTO],
    description:
      'At most 4. The position of an action is its actionIndex in a dismissal.',
  })
  actions: NotificationActionDTO[]

  @ApiProperty()
  dismissible: boolean

  @ApiProperty({
    required: false,
    description: 'Leave the close control inert for this many seconds.',
  })
  dismissAfterSeconds?: number
}

export class NotificationFeedSettingsDTO {
  @ApiProperty({
    description:
      'The most tiles on one page. The dashboard applies it, after the pages filter. See skipsLimit.',
  })
  maxTilesAtOnce: number

  @ApiProperty({
    minimum: 0,
    maximum: 1,
    description:
      'The most modals in one page load. The dashboard applies it, after the pages filter, and opens the first one.',
  })
  maxModalsPerLoad: number
}

export class DismissalMigrationDTO {
  @ApiProperty({
    example: 'discord_banner_dismissed',
    description:
      'One entry per key. A notification can have several keys, and a key can belong to several notifications.',
  })
  storageKey: string

  @ApiProperty({ description: 'The notification id to dismiss.' })
  notificationId: string
}

export class NotificationFeedResponseDTO {
  @ApiProperty({
    description:
      'False means this account should render the dashboard’s original built-in messages instead. The list is then empty.',
  })
  engineEnabled: boolean

  @ApiProperty({ type: NotificationFeedSettingsDTO, nullable: true })
  settings: NotificationFeedSettingsDTO | null

  @ApiProperty({
    type: [ServedNotificationDTO],
    description:
      'Every message that matches the account, in order, also the ones for other pages. At most 50.',
  })
  notifications: ServedNotificationDTO[]

  @ApiProperty({
    type: [DismissalMigrationDTO],
    required: false,
    description:
      'Browser storage keys of older built-in messages, each paired with the notification that replaces it. Present only when engineEnabled is true.',
  })
  dismissalMigrations?: DismissalMigrationDTO[]

  @ApiProperty({
    type: [String],
    required: false,
    example: ['507f1f77bcf86cd799439011'],
    description:
      'Ids of active notifications that are not in the list only because the server could not read a fact, a value or the closed state they need for this answer. Keep one that is on screen, and do not add one that is not. An id that is in neither list no longer applies. Left out when there is none.',
  })
  uncertain?: string[]
}

export class NotificationEventDTO {
  @ApiProperty({ description: 'The id from the feed.' })
  notificationId: string

  @ApiProperty({ enum: ['impression', 'click', 'dismiss'] })
  type: 'impression' | 'click' | 'dismiss'

  @ApiProperty({ required: false, description: 'The variantId from the feed.' })
  variantId?: string
}

export class NotificationEventsInputDTO {
  @ApiProperty({ type: [NotificationEventDTO] })
  events: NotificationEventDTO[]
}

export class NotificationEventsResponseDTO {
  @ApiProperty({ description: 'How many events were accepted.' })
  recorded: number
}

export class DismissNotificationInputDTO {
  @ApiProperty({
    required: false,
    minimum: 0,
    example: 1,
    description:
      'Position of the pressed action in the actions of the feed. Needs variantId. Leave it out for the close button.',
  })
  actionIndex?: number

  @ApiProperty({
    required: false,
    example: 'v1',
    description: 'The variantId from the feed.',
  })
  variantId?: string

  @ApiProperty({
    required: false,
    minimum: 1,
    maximum: MAX_SNOOZE_HOURS,
    description:
      'Only used with source migration: the hours left of the stored snooze. Leave it out for a stored flag without a time, which closes the message for good. Otherwise the hours come from the notification.',
  })
  snoozeHours?: number

  @ApiProperty({
    required: false,
    enum: ['migration'],
    description:
      'Set to migration when carrying over a dismissal the browser stored for an older built-in message. The notification may then be one the feed did not serve.',
  })
  source?: 'migration'
}

export class DismissNotificationResponseDTO {
  @ApiProperty()
  success: boolean
}
