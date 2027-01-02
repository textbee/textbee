import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
  type QueryClient,
  type UseMutationOptions,
  type UseQueryOptions,
} from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import axios, { type AxiosError } from 'axios'
import { useSession } from 'next-auth/react'
import httpBrowserClient from '@/lib/httpBrowserClient'
import { toast } from '@/hooks/use-toast'
import { ApiEndpoints } from '@/config/api'
import { apiErrorMessage } from '@/lib/utils/errorHandler'
import { readFeedCopy } from '@/lib/notices/feed-copy'
import { withUncertain } from '@/lib/notices/uncertain'
import { queryKeys } from './query-keys'
import type {
  ApiKey,
  ApiKeyStatusFilter,
  ConversationPage,
  Device,
  DeviceLinkSettings,
  GatewayStats,
  MessageTemplate,
  MessageTemplatePage,
  NotificationEvent,
  NotificationFeed,
  NotificationPreferencesUpdate,
  Plan,
  ServedNotification,
  SimNumber,
  SmsPermissionStatus,
  Subscription,
  User,
  WebhookNotification,
  WebhookSubscription,
} from './types'

// Most endpoints wrap their payload as { data: ... }; a few (subscription)
// return the object directly. These helpers keep the unwrapping in one place.
const unwrapData = <T>(res: { data: { data: T } }) => res.data.data
const unwrapBody = <T>(res: { data: T }) => res.data

type QueryOpts<T> = Omit<UseQueryOptions<T>, 'queryKey' | 'queryFn'>

// List endpoints return { data: T[] }. Legacy (not-yet-migrated) components
// cache that raw envelope under the same query key, so these hooks must keep
// the raw shape in the cache and unwrap per-observer via `select` to avoid a
// cache-shape collision on shared keys like ['devices'] and ['webhooks'].
type ListEnvelope<T> = { data: T[] }
type ListQueryOpts<T> = Omit<
  UseQueryOptions<ListEnvelope<T>, Error, T[]>,
  'queryKey' | 'queryFn' | 'select'
>
const selectList = <T>(raw: ListEnvelope<T> | undefined): T[] => raw?.data ?? []

type MutationOpts<TData, TVars> = Omit<
  UseMutationOptions<TData, Error, TVars>,
  'mutationFn'
>

// ---------- account ----------

export function useCurrentUser(options?: QueryOpts<User>) {
  return useQuery({
    queryKey: queryKeys.currentUser,
    queryFn: () =>
      httpBrowserClient.get(ApiEndpoints.auth.whoAmI()).then(unwrapData<User>),
    ...options,
  })
}

// ---------- billing ----------

export function useSubscription(options?: QueryOpts<Subscription>) {
  return useQuery({
    queryKey: queryKeys.subscription,
    queryFn: () =>
      httpBrowserClient
        .get(ApiEndpoints.billing.currentSubscription())
        .then(unwrapBody<Subscription>),
    ...options,
  })
}

// /billing/plans returns a bare array, not a { data } envelope. It carries the
// live checkout promotion, which the API refreshes every minute, so a sale UI
// ends within about a minute of the promotion.
export function useBillingPlans(options?: QueryOpts<Plan[]>) {
  return useQuery({
    queryKey: queryKeys.billingPlans,
    queryFn: () =>
      httpBrowserClient
        .get(ApiEndpoints.billing.plans())
        .then(unwrapBody<Plan[]>),
    staleTime: 60 * 1000,
    ...options,
  })
}

// ---------- gateway ----------

export function useGatewayStats(options?: QueryOpts<GatewayStats>) {
  return useQuery({
    queryKey: queryKeys.stats,
    queryFn: () =>
      httpBrowserClient
        .get(ApiEndpoints.gateway.getStats())
        .then(unwrapData<GatewayStats>),
    ...options,
  })
}

export function useDevices(options?: ListQueryOpts<Device>) {
  return useQuery({
    queryKey: queryKeys.devices,
    queryFn: () =>
      httpBrowserClient
        .get(ApiEndpoints.gateway.listDevices())
        .then((r) => r.data as ListEnvelope<Device>),
    select: selectList<Device>,
    ...options,
  })
}

// Polled so the alert clears within a minute of the fix on the phone.
export function useSmsPermissionStatus(options?: {
  refetchInterval?: QueryOpts<SmsPermissionStatus>['refetchInterval']
  enabled?: boolean
}) {
  return useQuery({
    queryKey: queryKeys.smsPermissionStatus,
    queryFn: () =>
      httpBrowserClient
        .get(ApiEndpoints.gateway.smsPermissionStatus())
        .then(unwrapData<SmsPermissionStatus>),
    refetchInterval: options?.refetchInterval ?? 60_000,
    enabled: options?.enabled ?? true,
  })
}

const FAST_POLL_INTERVAL_MS = 3_000
const FAST_POLL_WINDOW_MS = 90_000
// A failure long after the send belongs to another message.
const SEND_FAILURE_WINDOW_MS = 10 * 60_000
// failedAt is server time; allow for a browser clock that runs a little fast.
const CLOCK_SKEW_MS = 2 * 60_000

// Call start() right before a send to poll fast until the phone reports the outcome.
export function useSmsPermissionFastPoll() {
  const queryClient = useQueryClient()
  const [pollWindow, setPollWindow] = useState<{
    startedAt: number
    until: number
    baselineFailedAt: string | null
  } | null>(null)

  const query = useSmsPermissionStatus({
    refetchInterval: () =>
      pollWindow && Date.now() < pollWindow.until ? FAST_POLL_INTERVAL_MS : 60_000,
  })

  const start = useCallback(() => {
    const current = queryClient.getQueryData<SmsPermissionStatus>(
      queryKeys.smsPermissionStatus
    )
    const startedAt = Date.now()
    setPollWindow({
      startedAt,
      until: startedAt + FAST_POLL_WINDOW_MS,
      baselineFailedAt: current?.failedAt ?? null,
    })
  }, [queryClient])

  const status = query.data
  // A failure already on screen before the send does not count as this send's.
  const sendFailedForPermission =
    pollWindow !== null &&
    status?.needsSmsPermission === true &&
    status.source === 'failure' &&
    !!status.failedAt &&
    status.failedAt !== pollWindow.baselineFailedAt &&
    new Date(status.failedAt).getTime() >=
      pollWindow.startedAt - CLOCK_SKEW_MS &&
    new Date(status.failedAt).getTime() <
      pollWindow.until + SEND_FAILURE_WINDOW_MS

  return { status, start, sendFailedForPermission }
}

export function useDeleteDevice() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) =>
      httpBrowserClient.delete(ApiEndpoints.gateway.deleteDevice(id)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.devices })
    },
  })
}

export function useSetDefaultDevice() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) =>
      httpBrowserClient.post(ApiEndpoints.gateway.setDefaultDevice(id)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.devices })
    },
  })
}

export function useSetOfflineAlerts() {
  const queryClient = useQueryClient()
  return useMutation({
    // A null afterMinutes goes back to the default
    mutationFn: ({
      id,
      ...change
    }: {
      id: string
      enabled?: boolean
      afterMinutes?: number | null
    }) =>
      httpBrowserClient.patch(
        ApiEndpoints.gateway.setOfflineAlerts(id),
        change
      ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.devices })
      // Turning alerts off removes the offline notice of the device
      void queryClient.invalidateQueries({
        queryKey: queryKeys.notificationFeedAll,
      })
    },
  })
}

// An empty phoneNumber removes that slot's label.
export function useUpdateSimNumbers() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, simNumbers }: { id: string; simNumbers: SimNumber[] }) =>
      httpBrowserClient.patch(ApiEndpoints.gateway.updateDevice(id), {
        simNumbers,
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.devices })
    },
  })
}

// ---------- phone sign-in ----------

// The dashboard waits this long for the settings, then offers sign-in without them
export const DEVICE_LINK_SETTINGS_TIMEOUT_MS = 3000

// Asked once per page session, when the dashboard loads. Only the add-device
// dialog asks again, when it opens without an answer that says sign-in is on.

export function useDeviceLinkSettings(options?: QueryOpts<DeviceLinkSettings>) {
  const { data: session } = useSession()
  const userId = session?.user?.id ?? ''
  return useQuery({
    queryKey: queryKeys.deviceLinkSettings(userId),
    queryFn: async () => {
      // A timer of its own, so a slow answer ends the wait in every browser
      const controller = new AbortController()
      const timer = setTimeout(
        () => controller.abort(),
        DEVICE_LINK_SETTINGS_TIMEOUT_MS
      )
      try {
        const res = await httpBrowserClient.get(
          ApiEndpoints.auth.deviceLinkSettings(),
          { signal: controller.signal }
        )
        return res.data.data as DeviceLinkSettings
      } catch (error) {
        // A server without the route: sign-in is off
        if (axios.isAxiosError(error) && error.response?.status === 404) {
          return { enabled: false }
        }
        throw error
      } finally {
        clearTimeout(timer)
      }
    },
    retry: false,
    retryOnMount: false,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    staleTime: Infinity,
    gcTime: Infinity,
    ...options,
    enabled: !!userId && (options?.enabled ?? true),
  })
}

// ---------- api keys ----------

export function useApiKeys(
  status: ApiKeyStatusFilter = 'active',
  options?: ListQueryOpts<ApiKey>
) {
  return useQuery({
    queryKey: queryKeys.apiKeys(status),
    queryFn: () =>
      httpBrowserClient
        .get(ApiEndpoints.auth.listApiKeys(status))
        .then((r) => r.data as ListEnvelope<ApiKey>),
    select: selectList<ApiKey>,
    ...options,
  })
}

export function useRevokeApiKey() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) =>
      httpBrowserClient.post(ApiEndpoints.auth.revokeApiKey(id)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.apiKeysAll })
      // Devices that used the key now show it as revoked.
      void queryClient.invalidateQueries({ queryKey: queryKeys.devices })
      // Disconnecting an app can also delete the webhooks it added.
      void queryClient.invalidateQueries({ queryKey: queryKeys.webhooks })
    },
  })
}

export function useDeleteApiKey() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) =>
      httpBrowserClient.delete(ApiEndpoints.auth.deleteApiKey(id)),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.apiKeysAll })
    },
  })
}

export function useRenameApiKey() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) =>
      httpBrowserClient.patch(ApiEndpoints.auth.renameApiKey(id), { name }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.apiKeysAll })
    },
  })
}

// A new key changes the list, the dashboard counts and the device pairing
// state, so all three refresh together.
export function useGenerateApiKey() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () =>
      httpBrowserClient
        .post(ApiEndpoints.auth.generateApiKey())
        .then((res) => res.data as { data: string }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.apiKeysAll })
      void queryClient.invalidateQueries({ queryKey: queryKeys.stats })
      void queryClient.invalidateQueries({ queryKey: queryKeys.devices })
    },
  })
}

// ---------- account ----------

export type UpdateProfilePayload = { name?: string; phone?: string }

export function useUpdateProfile(
  options?: MutationOpts<unknown, UpdateProfilePayload>
) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (data: UpdateProfilePayload) =>
      httpBrowserClient.patch(ApiEndpoints.auth.updateProfile(), data),
    ...options,
    // Composed, not overridden: a caller passing onSuccess must not silently
    // drop the invalidation this hook exists to guarantee.
    onSuccess: (...args) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.currentUser })
      options?.onSuccess?.(...args)
    },
  })
}

export function useUpdateNotificationPreferences() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (data: NotificationPreferencesUpdate) =>
      httpBrowserClient.patch(ApiEndpoints.auth.notificationPreferences(), data),
    // Returned, so the save stays pending until the account is read again
    // and the switch shows the saved value
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: queryKeys.currentUser }),
  })
}

export type ChangePasswordPayload = {
  oldPassword: string
  newPassword: string
  confirmPassword?: string
}

export function useChangePassword(
  options?: MutationOpts<unknown, ChangePasswordPayload>
) {
  return useMutation({
    mutationFn: (data: ChangePasswordPayload) =>
      httpBrowserClient.post(ApiEndpoints.auth.changePassword(), data),
    ...options,
  })
}

export type VerificationEmailStatus = {
  sentCount: number
  retryAfterSeconds: number
  sender?: string
}

export function useVerificationEmailStatus(
  options?: QueryOpts<VerificationEmailStatus>
) {
  return useQuery({
    queryKey: queryKeys.verificationEmailStatus,
    queryFn: () =>
      httpBrowserClient
        // A resend waits for this answer, so it must not hang.
        .get(ApiEndpoints.auth.sendEmailVerificationEmail(), { timeout: 10_000 })
        .then(unwrapBody<VerificationEmailStatus>),
    // Older APIs answer 404: then there is no countdown.
    retry: false,
    refetchOnMount: 'always',
    ...options,
  })
}

export function useSendEmailVerification() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () =>
      httpBrowserClient.post(ApiEndpoints.auth.sendEmailVerificationEmail()),
    // Also after a refusal, which means the wait on screen was out of date.
    // Returned, so the button stays busy until the new wait is known.
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: queryKeys.verificationEmailStatus,
      }),
  })
}

export function useVerifyEmail() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (payload: { userId: string; verificationCode: string }) =>
      httpBrowserClient.post(ApiEndpoints.auth.verifyEmail(), payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.currentUser })
    },
  })
}

export type CorrectEmailEligibility = {
  eligible: boolean
  reason?: 'verified' | 'has_activity' | 'not_available'
}

export function useCorrectEmailEligibility(
  options?: QueryOpts<CorrectEmailEligibility>
) {
  return useQuery({
    queryKey: queryKeys.correctEmailEligibility,
    queryFn: () =>
      httpBrowserClient
        .get(ApiEndpoints.auth.correctEmail())
        .then(unwrapBody<CorrectEmailEligibility>),
    ...options,
  })
}

export type CorrectEmailPayload = { newEmail: string; currentPassword: string }

export type CorrectEmailResult = { message: string; email: string; sent: boolean }

// Writes the new address into the cache at once, then refetches the user.
export function useCorrectEmail() {
  const queryClient = useQueryClient()
  const refetchState = () => {
    void queryClient.invalidateQueries({ queryKey: queryKeys.currentUser })
    void queryClient.invalidateQueries({
      queryKey: queryKeys.correctEmailEligibility,
    })
    void queryClient.invalidateQueries({
      queryKey: queryKeys.verificationEmailStatus,
    })
  }
  return useMutation({
    mutationFn: (payload: CorrectEmailPayload) =>
      httpBrowserClient
        .post(ApiEndpoints.auth.correctEmail(), payload)
        .then(unwrapBody<CorrectEmailResult>),
    onSuccess: ({ email }) => {
      queryClient.setQueryData<User>(queryKeys.currentUser, (user) =>
        user ? { ...user, email } : user
      )
      refetchState()
    },
    // A 403 means the account is no longer eligible, so the form must update.
    onError: (error) => {
      if ((error as AxiosError)?.response?.status === 403) refetchState()
    },
  })
}

export type UpdateOnboardingPayload = {
  skipStepId?: string
  complete?: boolean
  currentStepId?: string
}

export function useUpdateOnboarding() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (body: UpdateOnboardingPayload) =>
      httpBrowserClient
        .patch(ApiEndpoints.auth.updateOnboarding(), body)
        .then((r) => r.data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.currentUser })
      void queryClient.invalidateQueries({ queryKey: queryKeys.stats })
      void queryClient.invalidateQueries({ queryKey: queryKeys.subscription })
    },
    // A failed skip or step change must not look like nothing happened
    onError: () => {
      toast({
        variant: 'destructive',
        title: 'Could not update setup. Try again.',
      })
    },
  })
}

// ---------- webhooks ----------

export function useWebhooks(options?: ListQueryOpts<WebhookSubscription>) {
  return useQuery({
    queryKey: queryKeys.webhooks,
    queryFn: () =>
      httpBrowserClient
        .get(ApiEndpoints.gateway.getWebhooks())
        .then((r) => r.data as ListEnvelope<WebhookSubscription>),
    select: selectList<WebhookSubscription>,
    ...options,
  })
}

export type WebhookInput = {
  name?: string
  deliveryUrl: string
  events: string[]
  // Empty or omitted means every device. On update, [] clears the list.
  deviceIds?: string[]
  isActive: boolean
  signingSecret: string
}

// All four webhook mutations invalidate the same list, so the key lives here
// once rather than being retyped in each dialog.
const invalidateWebhooks = (queryClient: ReturnType<typeof useQueryClient>) =>
  void queryClient.invalidateQueries({ queryKey: queryKeys.webhooks })

export function useCreateWebhook() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (values: WebhookInput) =>
      httpBrowserClient.post(ApiEndpoints.gateway.createWebhook(), values),
    onSuccess: () => invalidateWebhooks(queryClient),
  })
}

export function useUpdateWebhook(id: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (values: Partial<WebhookInput>) =>
      httpBrowserClient.patch(ApiEndpoints.gateway.updateWebhook(id), values),
    onSuccess: () => invalidateWebhooks(queryClient),
  })
}

export function useDeleteWebhook(id: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () =>
      httpBrowserClient.delete(ApiEndpoints.gateway.deleteWebhook(id)),
    onSuccess: () => invalidateWebhooks(queryClient),
  })
}

export type WebhookNotificationFilters = {
  eventType?: string
  status?: string
  deviceId?: string
  webhookSubscriptionId?: string
  start?: string
  end?: string
  page?: number
  limit?: number
}

// Raw body: { data: { data: rows[], meta: { totalPages, ... } } }
export type WebhookNotificationsEnvelope = {
  data?: {
    data?: WebhookNotification[]
    meta?: { totalPages?: number; total?: number }
  }
}

export function useWebhookNotifications(filters: WebhookNotificationFilters) {
  const {
    eventType = '',
    status = '',
    deviceId = '',
    webhookSubscriptionId = '',
    start = '',
    end = '',
    page = 1,
    limit = 10,
  } = filters
  return useQuery({
    queryKey: queryKeys.webhookNotifications({
      eventType,
      status,
      deviceId,
      webhookSubscriptionId,
      start,
      end,
      page,
      limit,
    }),
    queryFn: () =>
      httpBrowserClient
        .get(
          `${ApiEndpoints.gateway.getWebhookNotifications()}?eventType=${eventType}&page=${page}&limit=${limit}&status=${status}&start=${start}&end=${end}&deviceId=${deviceId}&webhookSubscriptionId=${webhookSubscriptionId}`
        )
        .then(unwrapBody<WebhookNotificationsEnvelope>),
    // Deliveries arrive from outside the tab, so stay fresher than the 60s
    // client-wide default.
    staleTime: 15_000,
  })
}

// ---------- message templates ----------

const fetchTemplatePage = (params: { page: number; limit: number; search?: string }) =>
  httpBrowserClient
    .get(ApiEndpoints.gateway.messageTemplates(), {
      params: { ...params, search: params.search || undefined },
    })
    .then((r) => r.data as MessageTemplatePage)

/** Templates page by page, last used first; search matches the name. */
export function useMessageTemplatePages(
  { search = '', limit }: { search?: string; limit: number },
  options?: { enabled?: boolean }
) {
  return useInfiniteQuery({
    queryKey: [...queryKeys.messageTemplates, 'pages', search, limit],
    queryFn: ({ pageParam }) => fetchTemplatePage({ page: pageParam, limit, search }),
    initialPageParam: 1,
    getNextPageParam: (last) =>
      last?.meta && last.meta.page < last.meta.totalPages ? last.meta.page + 1 : undefined,
    ...options,
  })
}

/** How many templates the account has, from one row of the list. */
export function useMessageTemplateCount(options?: { enabled?: boolean }) {
  return useQuery({
    queryKey: [...queryKeys.messageTemplates, 'count'],
    queryFn: () => fetchTemplatePage({ page: 1, limit: 1 }),
    select: (page: MessageTemplatePage) => page.meta?.total ?? page.data.length,
    ...options,
  })
}

export type MessageTemplateInput = { name: string; body: string }

const invalidateTemplates = (queryClient: QueryClient) =>
  void queryClient.invalidateQueries({ queryKey: queryKeys.messageTemplates })

export function useCreateMessageTemplate() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (values: MessageTemplateInput) =>
      httpBrowserClient
        .post(ApiEndpoints.gateway.messageTemplates(), values)
        .then(unwrapData<MessageTemplate>),
    onSuccess: () => invalidateTemplates(queryClient),
    // The limit changed since the page loaded: reload it and the count
    onError: (error) => {
      const body = (error as { response?: { data?: { hasReachedLimit?: boolean } } })
        ?.response?.data
      if (!body?.hasReachedLimit) return
      queryClient.invalidateQueries({ queryKey: queryKeys.subscription })
      invalidateTemplates(queryClient)
    },
  })
}

export function useUpdateMessageTemplate() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ id, ...values }: Partial<MessageTemplateInput> & { id: string }) =>
      httpBrowserClient
        .patch(ApiEndpoints.gateway.messageTemplate(id), values)
        .then(unwrapData<MessageTemplate>),
    onSuccess: () => invalidateTemplates(queryClient),
  })
}

export function useDeleteMessageTemplate() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) =>
      httpBrowserClient.delete(ApiEndpoints.gateway.messageTemplate(id)),
    onSuccess: () => invalidateTemplates(queryClient),
  })
}

// ---------- messaging ----------

// Matches the zod-inferred SendSmsFormData shape; validation happens via the
// schema before the payload reaches here.
export type SendSmsPayload = {
  // Optional to the API, which falls back to the default device, but required
  // here: the dashboard always has an explicit selection, and the invalidation
  // below keys the message list off it.
  deviceId: string
  recipients?: string[]
  message?: string
  // In place of message: the server fills the saved text and counts a use
  templateId?: string
  variables?: Record<string, string>
  // Zero-based slot: 0 is SIM 1. Never sent with simSubscriptionId.
  simSlotIndex?: number
  simSubscriptionId?: number
}

// A send adds to the device's history and consumes quota, so it has to refresh
// the message list, the dashboard stats, the subscription usage and the SMS
// permission status. Exported because the bulk sender posts its own mutation
// and must invalidate the same keys (issue #261).
export function invalidateAfterSend(queryClient: QueryClient) {
  // Whole prefix, not one device key: the visible list may be the 'all' view
  // or a multi-device selection that does not key on the sending device.
  void queryClient.invalidateQueries({ queryKey: queryKeys.messagesAll })
  void queryClient.invalidateQueries({ queryKey: queryKeys.conversationsAll })
  void queryClient.invalidateQueries({ queryKey: queryKeys.stats })
  void queryClient.invalidateQueries({ queryKey: queryKeys.subscription })
  void queryClient.invalidateQueries({
    queryKey: queryKeys.smsPermissionStatus,
  })
}

export function useSendSms() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['send-sms'],
    mutationFn: (data: SendSmsPayload) =>
      httpBrowserClient.post(ApiEndpoints.gateway.sendSMS(), data),
    onSuccess: (_res, data) => {
      invalidateAfterSend(queryClient)
      // The list sorts by last use
      if (data.templateId) invalidateTemplates(queryClient)
    },
  })
}

export type DeviceMessagesParams = {
  type?: string
  page?: number
  limit?: number
  search?: string
  status?: string
  // ISO timestamps: from is inclusive, to is exclusive.
  from?: string
  to?: string
  order?: 'desc' | 'asc'
  smsBatchId?: string
}

export type DeviceMessagesEnvelope = {
  data: unknown[]
  meta?: { page?: number; limit?: number; total?: number; totalPages?: number }
}

// Returns the raw { data, meta } message-history envelope for the account.
// `deviceIds` narrows to a selection of devices; empty means every device.
// `search` is handled server-side (it matches the message body, recipient and
// sender), so it searches all history rather than only the page loaded.
export function useDeviceMessages(
  deviceIds: string[],
  params: DeviceMessagesParams = {},
  options?: QueryOpts<DeviceMessagesEnvelope>
) {
  const {
    type = 'all',
    page = 1,
    limit = 20,
    search = '',
    status = '',
    from = '',
    to = '',
    order = 'desc',
    smsBatchId = '',
  } = params
  // Sorted so [a,b] and [b,a] share a cache entry.
  const selection = deviceIds.length ? [...deviceIds].sort().join(',') : 'all'
  return useQuery({
    // search joins the key so each term caches separately.
    queryKey: queryKeys.deviceMessages(selection, {
      type,
      page,
      limit,
      search,
      status,
      from,
      to,
      order,
      smsBatchId,
    }),
    queryFn: () => {
      const query = new URLSearchParams({
        direction: type,
        page: String(page),
        limit: String(limit),
      })
      if (selection !== 'all') query.set('deviceIds', selection)
      if (search) query.set('search', search)
      if (status) query.set('status', status)
      if (from) query.set('from', from)
      if (to) query.set('to', to)
      if (order !== 'desc') query.set('order', order)
      if (smsBatchId) query.set('smsBatchId', smsBatchId)

      return httpBrowserClient
        .get(`${ApiEndpoints.gateway.getMessages()}?${query}`)
        .then(unwrapBody<DeviceMessagesEnvelope>)
    },
    // Inbound messages arrive from outside the tab, so stay fresher than the
    // 60s client-wide default. Before ...options so callers can override.
    staleTime: 15_000,
    ...options,
  })
}

// ---------- conversations ----------

// The open list and thread refresh this often while the tab is visible.
// react-query pauses interval refetches while the document is hidden.
export const CONVERSATION_REFRESH_MS = 15_000
const CONVERSATION_PAGE_SIZE = 30
export const THREAD_PAGE_SIZE = 30

export type ThreadPage = {
  data: unknown[]
  meta?: { nextCursor?: string | null; hasMore?: boolean }
}

/**
 * Polls only the newest page of an infinite query, every 15 seconds while
 * the tab is visible, so a long scroll costs one request per tick. When the
 * newest page changes, it replaces the cached first page. With more pages
 * loaded, the query then loads once more, so no row is lost between the
 * new first page and the old second one.
 */
export function useNewestPagePoll<Page>(
  queryKey: readonly unknown[],
  data: InfiniteData<Page, unknown> | undefined,
  fetchNewest: () => Promise<Page>,
  signature: (page: Page | undefined) => string,
  enabled: boolean
) {
  const queryClient = useQueryClient()
  const newestKey = queryKeys.newestPage(queryKey)
  const keyText = JSON.stringify(queryKey)
  const seeded = queryClient.getQueryData(newestKey) !== undefined
  const newest = useQuery({
    queryKey: newestKey,
    queryFn: fetchNewest,
    enabled: enabled && seeded,
    staleTime: CONVERSATION_REFRESH_MS,
    refetchInterval: CONVERSATION_REFRESH_MS,
    refetchIntervalInBackground: false,
  })

  // Starts from the page the list just loaded, so the first poll waits a
  // full tick instead of loading that page twice
  useEffect(() => {
    if (!data || queryClient.getQueryData(newestKey) !== undefined) return
    queryClient.setQueryData(newestKey, data.pages[0], {
      updatedAt: queryClient.getQueryState(queryKey)?.dataUpdatedAt,
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, keyText])

  // The last newest page seen for this key
  const seenRef = useRef<{ key: string; signature: string } | null>(null)
  useEffect(() => {
    const cached = queryClient.getQueryData<InfiniteData<Page, unknown>>(queryKey)
    if (!newest.data || !cached) return
    const next = signature(newest.data)
    const seen = seenRef.current
    seenRef.current = { key: keyText, signature: next }
    if (!seen || seen.key !== keyText || seen.signature === next) return
    // A refetch or a local edit already brought the cache this far
    if (signature(cached.pages[0]) === next) return
    queryClient.setQueryData<InfiniteData<Page, unknown>>(queryKey, {
      ...cached,
      pages: [newest.data, ...cached.pages.slice(1)],
    })
    if (cached.pages.length > 1) {
      void queryClient.refetchQueries({ queryKey, exact: true })
    }
    // Runs once per poll result
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [newest.dataUpdatedAt, keyText])
}

const conversationPageSignature = (page: ConversationPage | undefined) =>
  JSON.stringify(
    (page?.data ?? []).map((row) => [
      row.contact,
      row.lastMessage.id,
      row.lastMessage.status,
      row.unread,
    ])
  )

const threadPageSignature = (page: ThreadPage | undefined) =>
  JSON.stringify(
    ((page?.data ?? []) as Array<{ _id?: string; status?: string }>).map(
      (message) => [message?._id, message?.status]
    )
  )

// One row per contact, newest first. "Load more" follows nextCursor.
export function useConversations(deviceIds: string[], search: string) {
  const selection = deviceIds.length ? [...deviceIds].sort().join(',') : 'all'
  const queryKey = queryKeys.conversations(selection, search)
  const fetchPage = (cursor: string) => {
    const query = new URLSearchParams({ limit: String(CONVERSATION_PAGE_SIZE) })
    if (selection !== 'all') query.set('deviceIds', selection)
    if (search) query.set('search', search)
    if (cursor) query.set('cursor', cursor)
    return httpBrowserClient
      .get(`${ApiEndpoints.gateway.getConversations()}?${query}`)
      .then(unwrapBody<ConversationPage>)
  }
  const list = useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam }) => fetchPage(pageParam),
    initialPageParam: '',
    getNextPageParam: (last) =>
      last?.hasMore && last.nextCursor ? last.nextCursor : undefined,
    staleTime: CONVERSATION_REFRESH_MS,
  })
  useNewestPagePoll(
    queryKey,
    list.data,
    () => fetchPage(''),
    conversationPageSignature,
    true
  )
  return list
}

// Messages with one contact, newest page first. Older pages follow the
// cursor, so the thread loads backwards as the user scrolls up.
export function useConversationThread(contact: string | null) {
  const queryKey = queryKeys.conversationThread(contact ?? '')
  const fetchPage = (cursor: string) => {
    const query = new URLSearchParams({
      contact: contact ?? '',
      limit: String(THREAD_PAGE_SIZE),
    })
    if (cursor) query.set('cursor', cursor)
    return httpBrowserClient
      .get(`${ApiEndpoints.gateway.getMessages()}?${query}`)
      .then(unwrapBody<ThreadPage>)
  }
  const thread = useInfiniteQuery({
    queryKey,
    queryFn: ({ pageParam }) => fetchPage(pageParam),
    initialPageParam: '',
    getNextPageParam: (last) =>
      last?.meta?.hasMore && last.meta.nextCursor ? last.meta.nextCursor : undefined,
    enabled: Boolean(contact),
    staleTime: CONVERSATION_REFRESH_MS,
  })
  useNewestPagePoll(
    queryKey,
    thread.data,
    () => fetchPage(''),
    threadPageSignature,
    Boolean(contact)
  )
  return thread
}

// Counted up to 100 by the API; the tab shows 99+ above 99
export function useUnreadConversationCount(refetchInterval: number) {
  return useQuery({
    queryKey: queryKeys.conversationUnreadCount,
    queryFn: () =>
      httpBrowserClient
        .get(ApiEndpoints.gateway.getUnreadConversationCount())
        .then(unwrapData<{ count: number }>),
    refetchInterval,
    refetchIntervalInBackground: false,
    staleTime: CONVERSATION_REFRESH_MS,
    // A missing count only hides the badge, so do not retry hard
    retry: 1,
  })
}

export function useMarkConversationRead() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationKey: ['mark-conversation-read'],
    // readAt: createdAt of the newest message shown. A message that came in
    // after it keeps the conversation unread.
    mutationFn: ({ contact, readAt }: { contact: string; readAt?: string }) =>
      httpBrowserClient.post(ApiEndpoints.gateway.markConversationRead(), {
        contact,
        ...(readAt && { readAt }),
      }),
    onSuccess: (_res, { contact, readAt }) => {
      const readTime = readAt ? new Date(readAt).getTime() : Date.now()
      // Clear the dot in every cached list without refetching the lists
      queryClient.setQueriesData<{ pages: ConversationPage[] }>(
        { queryKey: [...queryKeys.conversationsAll, 'list'] },
        (cached) =>
          cached && {
            ...cached,
            pages: cached.pages.map((page) => ({
              ...page,
              data: page.data.map((row) =>
                row.contact === contact &&
                new Date(row.lastMessage.createdAt).getTime() <= readTime
                  ? { ...row, unread: false }
                  : row
              ),
            })),
          }
      )
      void queryClient.invalidateQueries({
        queryKey: queryKeys.conversationUnreadCount,
      })
    },
  })
}

// ---------- dashboard notifications ----------

// A hung request becomes an error, so the dashboard falls back to the built-in
// messages instead of leaving the slot empty.
export const NOTIFICATION_FEED_TIMEOUT_MS = 8000

/** What this dashboard can render. An older one sends none. */
const NOTIFICATION_FEED_VERSION = 2

export interface NotificationFeedRequest {
  /** Random per page load. The server draws texts and pop-ups with it. */
  load: string
  /** Ids on screen now. The server does not apply frequency limits to them. */
  showing: string[]
}

/**
 * `request` is read for each call and is not part of the key, so what is on
 * screen never starts a second cache entry.
 */
export function useNotificationFeed(
  userId: string,
  {
    request,
    mayUseCopy,
    ...options
  }: QueryOpts<NotificationFeed> & {
    request: () => NotificationFeedRequest
    /** Whether a failed request can be answered from the stored copy. */
    mayUseCopy: () => boolean
  },
) {
  const queryClient = useQueryClient()
  const queryKey = queryKeys.notificationFeed(userId)
  return useQuery({
    queryKey,
    queryFn: async () => {
      const { load, showing } = request()
      try {
        const res = await httpBrowserClient.get(
          ApiEndpoints.notifications.feed(),
          {
            timeout: NOTIFICATION_FEED_TIMEOUT_MS,
            params: {
              v: NOTIFICATION_FEED_VERSION,
              load,
              ...(showing.length && { showing: showing.join(',') }),
            },
          }
        )
        return withUncertain(
          res.data as NotificationFeed,
          queryClient.getQueryData<NotificationFeed>(queryKey),
        )
      } catch (error) {
        // What is on screen stays. Only an empty page gets the stored answer.
        const copy =
          queryClient.getQueryData(queryKey) || !mayUseCopy()
            ? null
            : readFeedCopy(userId)
        if (copy) return copy
        throw error
      }
    },
    // The feed is cheap and the flag on it decides which implementation the
    // dashboard renders, so it should not be served from a long-stale cache.
    staleTime: 30_000,
    // The off button reaches an open tab when the reader comes back to it.
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
    // Offline is a failed request, not a wait.
    networkMode: 'always',
    // No retry. On failure the caller shows the built-in messages, so failing
    // fast is better than sitting on an empty slot.
    retry: 0,
    ...options,
  })
}

/**
 * Impressions, clicks and dismissals, sent as a batch. Deliberately separate
 * from the feed: a refetch or a prefetch would otherwise count as another view.
 */
export function useTrackNotificationEvents(
  options?: MutationOpts<{ recorded: number }, NotificationEvent[]>,
) {
  return useMutation({
    mutationFn: (events: NotificationEvent[]) =>
      httpBrowserClient
        .post(ApiEndpoints.notifications.events(), { events })
        .then(unwrapBody<{ recorded: number }>),
    ...options,
  })
}

// actionIndex is the pressed button. Without it this is the close control. The
// server reads the hours from the record.
type DismissVars = { id: string; actionIndex?: number; variantId?: string }
/** The removed notification and its place, so a failure can put back only it. */
type DismissContext = { removed?: ServedNotification; index?: number }

const withoutNotification = (id: string) => (feed?: NotificationFeed) =>
  feed
    ? { ...feed, notifications: feed.notifications.filter((n) => n.id !== id) }
    : feed

export function useDismissNotification(
  userId: string,
  options?: Omit<
    UseMutationOptions<
      { success: boolean },
      Error,
      DismissVars,
      DismissContext
    >,
    'mutationFn'
  >,
) {
  const queryClient = useQueryClient()
  const queryKey = queryKeys.notificationFeed(userId)
  return useMutation({
    mutationFn: ({ id, actionIndex, variantId }: DismissVars) =>
      httpBrowserClient
        .post(ApiEndpoints.notifications.dismiss(id), { actionIndex, variantId })
        .then(unwrapBody<{ success: boolean }>),
    ...options,
    // Remove it on the click rather than after the refetch.
    onMutate: async (variables, mutationContext) => {
      await queryClient.cancelQueries({ queryKey })
      const previous = queryClient.getQueryData<NotificationFeed>(
        queryKey,
      )
      const index =
        previous?.notifications.findIndex((n) => n.id === variables.id) ?? -1
      queryClient.setQueryData<NotificationFeed>(
        queryKey,
        withoutNotification(variables.id),
      )
      await options?.onMutate?.(variables, mutationContext)
      return index >= 0
        ? { removed: previous!.notifications[index], index }
        : {}
    },
    onError: (error, variables, context, mutationContext) => {
      // Put back only this notification, so other dismissals stay removed.
      const removed = context?.removed
      if (removed) {
        queryClient.setQueryData<NotificationFeed>(
          queryKey,
          (feed) => {
            if (!feed || feed.notifications.some((n) => n.id === removed.id)) {
              return feed
            }
            const notifications = [...feed.notifications]
            notifications.splice(
              Math.min(context?.index ?? 0, notifications.length),
              0,
              removed,
            )
            return { ...feed, notifications }
          },
        )
      }
      toast({
        title: 'Error',
        description:
          apiErrorMessage(error) || 'Failed to dismiss this notification',
        variant: 'destructive',
      })
      options?.onError?.(error, variables, context, mutationContext)
    },
    onSettled: (data, error, variables, ...rest) => {
      // A refetch that ran while the post was in flight may have brought it
      // back. Keep it removed until the refetch below reads the server state.
      if (!error) {
        queryClient.setQueryData<NotificationFeed>(
          queryKey,
          withoutNotification(variables.id),
        )
      }
      // Refetch so whatever was held back by the cap can take the freed slot.
      void queryClient.invalidateQueries({ queryKey })
      options?.onSettled?.(data, error, variables, ...rest)
    },
  })
}

/**
 * Carries one dismissal the built-in messages stored in this browser over to
 * the account. Without hours it is closed for good. The caller refetches the
 * feed itself, so it can tell a failed refetch from a failed post.
 */
export function useMigrateNotificationDismissal() {
  return useMutation({
    mutationFn: ({ id, snoozeHours }: { id: string; snoozeHours?: number }) =>
      httpBrowserClient
        .post(ApiEndpoints.notifications.dismiss(id), {
          snoozeHours,
          source: 'migration',
        })
        .then(unwrapBody<{ success: boolean }>),
  })
}
