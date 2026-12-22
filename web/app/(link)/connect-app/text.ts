// The copy of the app connect page. No React and no 'use client' here, so
// the server page can read it too.

import {
  appLabel,
  appLabelStart,
  returnTarget,
  type AppConnectionView,
} from '@/lib/app-connection'

export type Named = Pick<AppConnectionView, 'appName' | 'nameConfirmed' | 'claimedName'>

export const TEXT = {
  signedOutTitle: 'Log in or create a free account to connect your app',
  framed: 'Open this page in its own browser tab to connect your app.',
  pendingTitle: (view: Named) => `Connect ${appLabel(view)} to textbee`,
  verified: 'Verified',
  canDo: (view: Named) => `${appLabelStart(view)} will be able to:`,
  // The routes a connection key may call, in plain words
  abilities: [
    'Send SMS from your devices',
    'Read your sent and received messages',
    'Read conversations and mark them read',
    'See, pause and cancel bulk sends',
    'See your devices',
    'See account totals',
    'See your plan and usage',
    'Add, change and delete message templates',
    'Add and change webhooks, and delete the ones it added',
  ],
  cannotDo: 'It cannot start bulk sends or change your account, billing or API keys.',
  // The same for textbee for Google Sheets, whose key has its own routes
  sheetsAbilities: [
    'Send bulk SMS from your devices',
    'See, pause, resume and cancel bulk sends',
    'Read your sent and received messages',
    'See your devices',
    'See your message templates',
    'See your plan and usage',
  ],
  sheetsCannotDo: 'It cannot change your webhooks, templates, account, billing or API keys.',
  warning: (host: string) =>
    `textbee does not know this app. Only allow it if you trust ${host}.`,
  noDevice: (view: Named) =>
    `You have no device yet. ${appLabelStart(view)} can send SMS after you add one.`,
  addDevice: 'Add a device',
  unverified: (view: Named) =>
    `Verify your email first. ${appLabelStart(view)} cannot send SMS until you do.`,
  resend: 'Resend email',
  signedInAs: 'Signed in as',
  useAnotherAccount: 'Use another account',
  allow: 'Allow',
  cancel: 'Cancel',
  selfHosted: 'Use a self-hosted server',
  finePrint: (view: Named) =>
    `Only continue if you started this from ${appLabel(view)} in this browser. You can disconnect it at any time under API Keys, Connected apps.`,
  approvedTitle: (view: Named) => `${appLabelStart(view)} is connected`,
  deniedTitle: 'Cancelled',
  deniedText: (view: Named) => `${appLabelStart(view)} was not connected.`,
  returning: (view: Named) => `Returning to ${returnTarget(view)}…`,
  nothingHappens: (view: Named) =>
    `If nothing happens, go back to ${returnTarget(view)}. You can close this tab.`,
  expiredTitle: 'This link expired',
  expiredText: (view: Named | null) => `Go back to ${returnTarget(view)} and connect again.`,
  usedTitle: 'This link was already used',
  usedText: (view: Named | null) =>
    `Go back to ${returnTarget(view)}. If it is not connected, connect again.`,
  otherAccountTitle: 'This request was handled by another account',
  otherAccountText: (view: Named | null) => `Go back to ${returnTarget(view)} and connect again.`,
  notFoundTitle: 'This link is not valid',
  notFoundText: 'Go back to your app and connect again.',
  blockedTitle: 'This account cannot connect apps',
  blockedText: 'Log in with another account to connect this app.',
  loadFailed: 'textbee could not load this request.',
  tryAgain: 'Try again',
  goToDashboard: 'Go to dashboard',
  actionFailed: 'textbee could not save your choice. Check your connection and try again.',
  badAnswer: 'textbee could not continue. Try again.',
}

