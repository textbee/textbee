export const ApiEndpoints = {
  auth: {
    login: () => '/auth/login',
    register: () => '/auth/register',
    signInWithGoogle: () => '/auth/google-login',
    updateProfile: () => '/auth/update-profile',
    notificationPreferences: () => '/auth/notification-preferences',
    changePassword: () => '/auth/change-password',

    whoAmI: () => '/auth/who-am-i',
    updateOnboarding: () => '/auth/onboarding',

    sendEmailVerificationEmail: () => '/auth/send-email-verification-email',
    verifyEmail: () => '/auth/verify-email',
    correctEmail: () => '/auth/correct-email',

    requestPasswordReset: () => '/auth/request-password-reset',
    resetPassword: () => '/auth/reset-password',

    generateApiKey: () => '/auth/api-keys',
    listApiKeys: (status?: 'active' | 'revoked' | 'all') =>
      status
        ? `/auth/api-keys?status=${encodeURIComponent(status)}`
        : '/auth/api-keys',
    revokeApiKey: (id: string) => `/auth/api-keys/${id}/revoke`,
    renameApiKey: (id: string) => `/auth/api-keys/${id}/rename`,
    deleteApiKey: (id: string) => `/auth/api-keys/${id}`,

    deviceLinkSettings: () => '/auth/device-link-settings',
    // device: a device of the account to suggest, from the dashboard's Reconnect
    deviceLink: (code: string, device?: string) =>
      `/auth/device-links/${encodeURIComponent(code)}${
        device ? `?device=${encodeURIComponent(device)}` : ''
      }`,
    approveDeviceLink: (code: string) =>
      `/auth/device-links/${encodeURIComponent(code)}/approve`,
    denyDeviceLink: (code: string) =>
      `/auth/device-links/${encodeURIComponent(code)}/deny`,

    // Connect an AI app by sign-in: the page reads the request, then allows or cancels it
    appConnection: (id: string) => `/auth/app-connections/${encodeURIComponent(id)}`,
    approveAppConnection: (id: string) =>
      `/auth/app-connections/${encodeURIComponent(id)}/approve`,
    denyAppConnection: (id: string) =>
      `/auth/app-connections/${encodeURIComponent(id)}/deny`,
  },
  gateway: {
    listDevices: () => '/gateway/devices',
    deleteDevice: (id: string) => `/gateway/devices/${id}`,
    updateDevice: (id: string) => `/gateway/devices/${id}`,
    setDefaultDevice: (id: string) => `/gateway/devices/${id}/set-default`,
    setOfflineAlerts: (id: string) => `/gateway/devices/${id}/offline-alerts`,
    // Device-agnostic: the id now travels in the body, optionally, and the API
    // falls back to the account's default device when it is absent.
    sendSMS: () => '/gateway/send-sms',
    sendBulkSMS: () => '/gateway/send-bulk-sms',
    // Server bulk jobs: create a draft, add rows, start, then follow it
    bulkJobs: (limit?: number, page?: number, status?: string) => {
      const query = new URLSearchParams()
      if (limit) query.set('limit', String(limit))
      if (page && page > 1) query.set('page', String(page))
      if (status) query.set('status', status)
      const text = query.toString()
      return text ? `/gateway/bulk-jobs?${text}` : '/gateway/bulk-jobs'
    },
    bulkJob: (id: string) => `/gateway/bulk-jobs/${encodeURIComponent(id)}`,
    bulkJobAction: (
      id: string,
      action: 'rows' | 'start' | 'pause' | 'resume' | 'cancel'
    ) => `/gateway/bulk-jobs/${encodeURIComponent(id)}/${action}`,
    // Account-level: device selection travels as a deviceIds query param,
    // absent means every live device on the account.
    // Saved message texts, sent with templateId or copied into a message box
    messageTemplates: () => '/gateway/templates',
    messageTemplate: (id: string) =>
      `/gateway/templates/${encodeURIComponent(id)}`,
    getMessages: () => '/gateway/messages',
    // One row per contact; the thread itself is getMessages with ?contact=
    getConversations: () => '/gateway/conversations',
    getUnreadConversationCount: () => '/gateway/conversations/unread-count',
    markConversationRead: () => '/gateway/conversations/read',

    getWebhooks: () => '/webhooks',
    getWebhookNotifications: () => '/webhooks/notifications',
    createWebhook: () => '/webhooks',
    updateWebhook: (id: string) => `/webhooks/${id}`,
    deleteWebhook: (id: string) => `/webhooks/${id}`,
    getStats: () => '/gateway/stats',
    smsPermissionStatus: () => '/gateway/sms-permission-status',
  },
  billing: {
    currentSubscription: () => '/billing/current-subscription',
    checkout: () => '/billing/checkout',
    changePlan: () => '/billing/change-plan',
    plans: () => '/billing/plans',
  },
  support: {
    customerSupport: () => '/support/customer-support',
    requestAccountDeletion: () => '/support/request-account-deletion',
  },
  notifications: {
    feed: () => '/notifications/feed',
    events: () => '/notifications/events',
    dismiss: (id: string) => `/notifications/${id}/dismiss`,
  },
}
