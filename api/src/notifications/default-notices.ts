import type {
  Candidate,
  Variant,
  VariantAction,
} from './rules/notification-ranker'
import type { ConditionNode } from './rules/types'

// The notifications of a new install, stored once while the collection is empty
// (see NotificationsService.insertDefaultNotices). A change here does not reach
// an install that has records. A notice added later goes in
// ADDED_DEFAULT_NOTICES with a new DEFAULT_NOTICES_VERSION: an install that
// stored the defaults then gets it once. Only types are imported, so other code
// can read this file alone.

/** The version of this list. Raise it with each entry in ADDED_DEFAULT_NOTICES. */
export const DEFAULT_NOTICES_VERSION = 2

/** Keys added after the first version, with the version that added them. */
export const ADDED_DEFAULT_NOTICES: Record<string, number> = {
  'device-offline': 2,
}

export interface DefaultNotice extends Omit<
  Candidate,
  'id' | 'stats' | 'createdAt'
> {
  status: 'active'
  /** Browser keys of the built-in message this one replaces. */
  legacyDismissalKeys?: string[]
}

const is = (
  attr: string,
  value: string | number | boolean,
  op: 'eq' | 'ne' | 'gte' | 'lt' | 'contains' = 'eq',
): ConditionNode => ({ attr, op, value })

const all = (...nodes: ConditionNode[]): ConditionNode => ({ all: nodes })

const PRO: Partial<VariantAction> = {
  type: 'checkout',
  plan: 'pro',
  style: 'primary',
}
const SCALE: Partial<VariantAction> = {
  type: 'checkout',
  plan: 'scale',
  style: 'primary',
}
const LEARN_MORE: VariantAction = {
  label: 'Learn More',
  href: 'https://textbee.dev/pricing',
  target: 'blank',
  style: 'secondary',
}
const DOWNLOAD = 'https://textbee.dev/download'
const DISCORD = 'https://textbee.dev/discord'

const verifyEmail = (id: string, title: string, label: string): Variant => ({
  id,
  title,
  actions: [{ label, type: 'verify_email', style: 'primary', icon: 'mail' }],
})

const upgradeToPro = (id: string, title: string, label: string): Variant => ({
  id,
  when: is('promo.proActive', false),
  title,
  body: 'Unlock premium features, priority support, and advanced capabilities with Pro!',
  actions: [{ ...PRO, label }, LEARN_MORE],
})

const USED_OF_LIMIT =
  "You've used {{usage.used}} of {{usage.limit}} SMS this month."
const PERCENT_OF_LIMIT =
  "You've used {{usage.percent}}% of your monthly SMS limit ({{usage.used}}/{{usage.limit}})."
const PROMO_LINE = '\n**{{promo.line}}**'

const BAR = {
  kind: 'system',
  placement: 'tile',
  size: 'regular',
  status: 'active',
} as const

const POP_UP = {
  kind: 'campaign',
  placement: 'modal',
  size: 'regular',
  status: 'active',
} as const

export const DEFAULT_NOTICES: DefaultNotice[] = [
  {
    ...BAR,
    key: 'outdated-app',
    priority: 110,
    tone: 'promo',
    icon: 'bell-ring',
    sticky: true,
    audience: is('stats.hasOutdatedApp', true),
    variants: [
      {
        id: 'v1',
        title: '{{devices.outdatedNames}}',
        body: '{{devices.outdatedVerb}} running an older app version. Update to version {{app.latestVersion}} for improved reliability, bug fixes, and more.',
        actions: [
          {
            label: 'Update app',
            href: DOWNLOAD,
            target: 'self',
            style: 'primary',
            icon: 'arrow-up-right',
          },
        ],
      },
    ],
  },
  {
    ...BAR,
    key: 'verify-email',
    priority: 100,
    tone: 'critical',
    icon: 'shield-alert',
    audience: all(
      is('user.emailVerified', false),
      is('user.verificationWaived', false),
    ),
    variants: [
      verifyEmail(
        'v1',
        'Hey there! Verify your email to keep your service running smoothly.',
        'Verify Email',
      ),
      verifyEmail(
        'v2',
        'Quick heads up - we need to verify your email to prevent any interruptions.',
        "Let's Do This",
      ),
      verifyEmail(
        'v3',
        'Just a friendly reminder to verify your email and avoid service disruptions.',
        'Verify Now',
      ),
      verifyEmail(
        'v4',
        'Your account needs email verification to ensure uninterrupted service.',
        'Complete Verification',
      ),
      verifyEmail(
        'v5',
        'One small step to go - verify your email to keep your account active and running.',
        'Verify Email',
      ),
    ],
  },
  {
    ...BAR,
    key: 'past-due-billing',
    priority: 95,
    tone: 'warning',
    icon: 'alert-triangle',
    audience: all(
      is('subscription.status', 'past_due'),
      is('subscription.planName', 'free', 'ne'),
      is('subscription.hasAmount', true),
    ),
    variants: [
      {
        id: 'v1',
        when: is('subscription.paymentHold', false),
        title:
          'Your subscription payment failed and your account is past due. Update your payment method to avoid losing access.',
      },
      {
        id: 'v2',
        when: is('subscription.paymentHold', true),
        title:
          'Your subscription payment failed, so your message limits are reduced. Update your payment method to restore them.',
      },
    ].map((variant) => ({
      ...variant,
      actions: [
        {
          label: 'Update payment',
          type: 'payment_portal',
          style: 'primary',
          icon: 'credit-card',
        },
      ],
    })),
  },
  {
    ...BAR,
    key: 'device-offline',
    priority: 93,
    tone: 'warning',
    icon: 'wifi-off',
    audience: is('devices.offlineCount', 1, 'gte'),
    // Comes back after a day while the device is still offline
    dismiss: { enabled: true, mode: 'snooze', snoozeHours: 24 },
    variants: [
      {
        id: 'v1',
        title: '{{devices.offlineName}} is offline.',
        body: 'It last connected on {{devices.offlineSince}}. Messages wait until it reconnects.',
        actions: [
          {
            label: 'Show devices',
            href: '/dashboard',
            target: 'self',
            style: 'primary',
          },
        ],
      },
    ],
  },
  {
    ...BAR,
    key: 'sms-permission-missing',
    priority: 92,
    tone: 'critical',
    icon: 'shield-alert',
    audience: is('sending.needsSmsPermission', true),
    variants: [
      {
        id: 'v1',
        when: is('sending.permissionSource', 'heartbeat', 'ne'),
        title: 'Your phone cannot send SMS.',
        body: 'The textbee app{{device.onName}} does not have SMS permission, so your last message failed. Open Settings > Apps > textbee > Permissions and set SMS to Allow. On Android 15 and newer, tap the menu (⋮) and choose Allow restricted settings first.',
      },
      {
        id: 'v2',
        when: is('sending.permissionSource', 'heartbeat'),
        title: 'Your phone cannot send SMS yet.',
        body: 'The textbee app{{device.onName}} reports that the SMS permission is off, so every message will fail until it is allowed. Open Settings > Apps > textbee > Permissions and set SMS to Allow. On Android 15 and newer, tap the menu (⋮) and choose Allow restricted settings first.',
      },
    ].map((variant) => ({
      ...variant,
      actions: [
        {
          label: 'Show me how',
          href: 'https://textbee.dev/blog/android-15-send-sms-permission-guide?utm_source=dashboard&utm_medium=app&utm_campaign=sms_permission',
          target: 'blank',
          style: 'primary',
          icon: 'book-open',
        },
        {
          label: 'View messages',
          href: '/dashboard/messaging/history',
          target: 'self',
          style: 'secondary',
        },
      ],
    })),
  },
  {
    ...BAR,
    key: 'account-deletion-pending',
    priority: 90,
    tone: 'critical',
    icon: 'alert-triangle',
    audience: is('user.deletionRequested', true),
    variants: [
      {
        id: 'v1',
        title: 'Your account is pending deletion.',
        body: 'Your data will be permanently deleted {{account.deletionIn}} If you would like to cancel this request, please email **support@textbee.dev**.',
      },
    ],
  },
  {
    ...BAR,
    key: 'quota-exceeded-pro',
    priority: 85,
    tone: 'critical',
    group: 'quota',
    audience: all(
      is('subscription.planName', 'free'),
      is('usage.limitReached', true),
    ),
    variants: [
      {
        id: 'v1',
        title:
          '⚠️ Monthly limit reached! Sending is stopped until {{usage.resetAt|your limit resets}}. Upgrade to keep sending now.',
        body: USED_OF_LIMIT + PROMO_LINE,
        actions: [{ ...PRO, label: 'Upgrade Now!' }],
      },
    ],
  },
  {
    ...BAR,
    key: 'quota-approaching-pro',
    priority: 85,
    tone: 'warning',
    group: 'quota',
    audience: all(
      is('subscription.planName', 'free'),
      is('usage.planPercent', 80, 'gte'),
      is('usage.limitReached', false),
    ),
    variants: [
      {
        id: 'v1',
        title:
          '⚠️ Approaching limit! Upgrade to Pro to avoid service interruption.',
        body: PERCENT_OF_LIMIT + PROMO_LINE,
        actions: [{ ...PRO, label: 'Upgrade Before Limit!' }],
      },
    ],
  },
  {
    ...BAR,
    key: 'upgrade-to-pro',
    priority: 85,
    tone: 'promo',
    group: 'quota',
    audience: all(
      is('subscription.planName', 'free'),
      is('usage.planPercent', 80, 'lt'),
      is('usage.limitReached', false),
    ),
    variants: [
      upgradeToPro(
        'v1',
        'Upgrade to Pro for exclusive features and benefits!',
        'Get Pro Now!',
      ),
      upgradeToPro(
        'v2',
        'Unlock premium features with our Pro plan today!',
        'Upgrade Today!',
      ),
      upgradeToPro(
        'v3',
        'Take your experience to the next level with Pro!',
        'Go Pro!',
      ),
      upgradeToPro(
        'v4',
        'Pro users get priority support and advanced features!',
        'Unlock Pro!',
      ),
      {
        id: 'v5',
        when: is('promo.proActive', true),
        title: '{{promo.headline}}',
        body: '{{promo.detail}}',
        actions: [{ ...PRO, label: '{{promo.button}}' }, LEARN_MORE],
      },
    ],
  },
  {
    ...BAR,
    key: 'quota-exceeded-scale',
    priority: 85,
    tone: 'critical',
    group: 'quota-scale',
    audience: all(
      is('subscription.planName', 'pro'),
      is('usage.limitReached', true),
      is('subscription.paymentHold', false),
    ),
    variants: [
      {
        id: 'v1',
        when: is('subscription.hasPaymentIssue', false),
        title: '⚠️ Monthly limit exceeded! Upgrade to Scale for 25,000 SMS/mo.',
        body: USED_OF_LIMIT,
        actions: [{ ...SCALE, label: 'Upgrade to Scale!' }, LEARN_MORE],
      },
      {
        // A plan change is refused until the payment is fixed.
        id: 'v2',
        when: is('subscription.hasPaymentIssue', true),
        title: '⚠️ Monthly limit exceeded!',
        body: USED_OF_LIMIT,
      },
    ],
  },
  {
    ...BAR,
    key: 'quota-approaching-scale',
    priority: 85,
    tone: 'warning',
    group: 'quota-scale',
    audience: all(
      is('subscription.planName', 'pro'),
      is('usage.planPercent', 80, 'gte'),
      is('usage.limitReached', false),
      is('subscription.paymentHold', false),
    ),
    variants: [
      {
        id: 'v1',
        when: is('subscription.hasPaymentIssue', false),
        title: '⚠️ Approaching Pro limit! Scale up to 25,000 SMS/mo.',
        body: PERCENT_OF_LIMIT,
        actions: [{ ...SCALE, label: 'Upgrade to Scale' }, LEARN_MORE],
      },
      {
        id: 'v2',
        when: is('subscription.hasPaymentIssue', true),
        title: '⚠️ Approaching Pro limit!',
        body: PERCENT_OF_LIMIT,
      },
    ],
  },
  {
    ...BAR,
    key: 'join-discord',
    priority: 10,
    tone: 'info',
    audience: {
      any: [
        is('onboarding.completed', true),
        is('user.accountAgeDays', 3, 'gte'),
      ],
    },
    dismiss: { enabled: true, mode: 'permanent' },
    legacyDismissalKeys: [
      'discord_banner_dismissed',
      'discord_modal_has_joined',
    ],
    variants: [
      {
        id: 'v1',
        title:
          'Questions or feedback? Get quick answers from the textbee community on Discord.',
        actions: [
          {
            label: 'Join Discord',
            href: DISCORD,
            target: 'blank',
            style: 'secondary',
            icon: 'message-square',
            closeOnClick: true,
          },
        ],
      },
    ],
  },
  {
    ...POP_UP,
    key: 'outdated-app-modal',
    priority: 60,
    tone: 'promo',
    icon: 'smartphone',
    showAfterSeconds: 1,
    audience: is('stats.hasOutdatedApp', true),
    dismiss: { enabled: true, mode: 'snooze', snoozeHours: 6 },
    legacyDismissalKeys: ['update_app_prompt_snooze_until'],
    variants: [
      {
        id: 'v1',
        title: 'You are using an older version of the textbee mobile app',
        body: [
          '**{{devices.outdatedNames}}** is ready for an update. Install version {{app.latestVersion}} to get improved reliability, bug fixes, and more.',
          '**Update highlights**\nImproved reliability, bug fixes, and more.',
          '**Recommended action**\nDownload the latest Android app build and update your device.',
        ].join('\n\n'),
        actions: [
          {
            label: 'Update now',
            href: DOWNLOAD,
            target: 'self',
            style: 'primary',
            // Not a "remind later": the prompt comes back until the app is new.
            closeOnClick: false,
          },
          {
            label: 'Remind later',
            type: 'snooze',
            hours: 6,
            style: 'secondary',
          },
          {
            label: "Don't ask again",
            type: 'snooze',
            hours: 720,
            style: 'secondary',
          },
        ],
      },
    ],
  },
  {
    ...POP_UP,
    key: 'join-community-modal',
    priority: 10,
    tone: 'info',
    audience: all(
      is('notices.dismissed', 'join-discord', 'contains'),
      { not: is('notices.clicked', 'join-discord', 'contains') },
      { not: is('notices.clicked', 'join-community-modal', 'contains') },
    ),
    dismiss: { enabled: true, mode: 'snooze', snoozeHours: 24 },
    frequency: { minHoursBetweenImpressions: 24, chance: 0.2 },
    legacyDismissalKeys: ['discord_modal_has_joined'],
    variants: [
      {
        id: 'v1',
        title: 'Join Our Discord Community!',
        body: 'Join our Discord community to connect with other users, get help, and stay updated with the latest announcements!',
        actions: [
          {
            label: 'Join Discord',
            href: DISCORD,
            target: 'blank',
            style: 'primary',
            closeOnClick: true,
          },
          { label: "I've Already Joined", type: 'done', style: 'secondary' },
          {
            label: 'Remind Me Later',
            type: 'snooze',
            hours: 24,
            style: 'secondary',
          },
        ],
      },
    ],
  },
  {
    ...POP_UP,
    key: 'survey-invite',
    priority: 5,
    tone: 'info',
    showAfterSeconds: 1,
    embedUrl:
      'https://docs.google.com/forms/d/e/1FAIpQLSe8Vd6bDvJYxwWFaWHyMYrTrrij0cSquteQiYlvggQLzLJxAw/viewform?usp=pp_url&entry.2069418346={{user.name}}&entry.292129827={{user.email}}',
    audience: is('user.accountAgeDays', 3, 'gte'),
    dismiss: { enabled: true, mode: 'snooze', snoozeHours: 1 },
    frequency: { minHoursBetweenImpressions: 1, chance: 0.5 },
    legacyDismissalKeys: ['survey_modal_has_submitted'],
    variants: [
      {
        id: 'v1',
        title: 'Help us improve textbee',
        actions: [
          {
            label: 'Remind Me Later',
            type: 'snooze',
            hours: 1,
            style: 'secondary',
          },
          { label: 'Already Submitted', type: 'done', style: 'secondary' },
        ],
      },
    ],
  },
]
