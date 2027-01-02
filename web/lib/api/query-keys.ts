import type { ApiKeyStatusFilter } from './types'

// Single source of truth for react-query cache keys. Values intentionally match
// the ad-hoc string keys used across the app before this refactor (e.g.
// ['devices'], ['currentSubscription'], ['apiKeys', 'active']) so migrated and
// not-yet-migrated components still share the same cache entries.
export const queryKeys = {
  currentUser: ['currentUser'] as const,
  correctEmailEligibility: ['correctEmailEligibility'] as const,
  verificationEmailStatus: ['verificationEmailStatus'] as const,
  subscription: ['currentSubscription'] as const,
  stats: ['stats'] as const,
  devices: ['devices'] as const,
  smsPermissionStatus: ['smsPermissionStatus'] as const,
  webhooks: ['webhooks'] as const,
  billingPlans: ['billingPlans'] as const,
  messageTemplates: ['messageTemplates'] as const,
  // Per account: a tab that outlives a sign-out never reuses another
  // account's answer
  notificationFeed: (userId: string) => ['notificationFeed', userId] as const,
  // Prefix covering the feed of any account. Use this to invalidate.
  notificationFeedAll: ['notificationFeed'] as const,
  deviceLinkSettings: (userId: string) => ['deviceLinkSettings', userId] as const,
  apiKeys: (status: ApiKeyStatusFilter = 'active') =>
    ['apiKeys', status] as const,
  // Prefix covering every apiKeys list regardless of status filter. Use this
  // to invalidate: a new or revoked key changes the active, revoked and all
  // lists at once, and invalidating only apiKeys('active') leaves the other
  // two serving stale data.
  apiKeysAll: ['apiKeys'] as const,
  // selection is the normalized device scope: sorted ids joined with a comma,
  // or 'all' when no filter is applied.
  deviceMessages: (selection: string, filters?: Record<string, unknown>) =>
    filters
      ? (['messages', selection, filters] as const)
      : (['messages', selection] as const),
  // Prefix covering every message list regardless of device selection or
  // filters. A send must invalidate this: the sending device may not be part
  // of the selection key currently on screen (e.g. the 'all' view).
  messagesAll: ['messages'] as const,
  // Prefix covering the recent list and every single job
  bulkJobs: ['bulkJobs'] as const,
  bulkJobsPage: (page: number, status: string) =>
    ['bulkJobs', 'page', page, status] as const,
  bulkJob: (id: string) => ['bulkJobs', id] as const,
  // Under the messages prefix, so a send refreshes the open thread too
  conversationThread: (contact: string) =>
    ['messages', 'conversation', contact] as const,
  conversations: (selection: string, search: string) =>
    ['conversations', 'list', selection, search] as const,
  conversationUnreadCount: ['conversations', 'unread-count'] as const,
  // The polled newest page of an infinite query. Outside the list prefixes,
  // so a change to every cached list skips it.
  newestPage: (key: readonly unknown[]) => ['newest-page', ...key] as const,
  // Prefix covering the conversation lists and the unread count
  conversationsAll: ['conversations'] as const,
  // start/end must be part of the key: they are sent on the request URL, and
  // react-query only refetches when the key changes (see issue #256).
  webhookNotifications: (filters: {
    eventType?: string
    status?: string
    deviceId?: string
    webhookSubscriptionId?: string
    start?: string
    end?: string
    page?: number
    limit?: number
  }) =>
    [
      'webhook-notification',
      filters.eventType ?? '',
      filters.page ?? 1,
      filters.limit ?? 10,
      filters.deviceId ?? '',
      filters.webhookSubscriptionId ?? '',
      filters.status ?? '',
      filters.start ?? '',
      filters.end ?? '',
    ] as const,
}
