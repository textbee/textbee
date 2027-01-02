export interface WebhookData {
  // Required: it goes into the update and delete request paths, so an absent
  // one would PATCH /webhooks/undefined. Anything the API returns has one.
  _id: string
  name?: string
  deliveryUrl: string
  events: string[]
  // Devices the webhook is limited to. Empty or missing means every device.
  deviceIds?: string[]
  isActive: boolean
  signingSecret: string
  // Set only for a webhook an AI app added with its connection key
  createdBy?: { kind: string; name: string } | null
  // Added by textbee's app for Zapier. Turning it on again does not restart the Zap.
  isZapier?: boolean
}

export interface WebhookPayload {
  smsId: string
  sender: string
  message: string
  receivedAt: string
  deviceId: string
  webhookSubscriptionId: string
  webhookEvent: string
}
