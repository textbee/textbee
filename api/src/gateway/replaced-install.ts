// A sign-in that reconnects a device gives it to the install that signed in.
// Every other install of the app, with another install id or with none, is
// then a replaced install: the server keeps answering it, so it never retries
// forever, but it no longer gets messages to send or holds the push address.

import { AppNotice } from './app-settings'
import { DeviceConfig } from './device-config'
import { cleanInstallId } from './push-ownership'

export const MOVED_NOTICE_TEXT =
  'This device now runs in the new textbee app. You can remove this app.'

export const MOVED_NOTICE: AppNotice = {
  id: 'device-moved',
  level: 'info',
  text: MOVED_NOTICE_TEXT,
  dismissible: false,
}

// The fields that hold the state; select: false on the device
export const REPLACED_INSTALL_PROJECTION = {
  '+replacedInstallAt': 1,
  '+replacingInstallId': 1,
  '+replacingInstallReceivesAt': 1,
} as const

export type ReplacedInstallDevice = {
  replacedInstallAt?: Date | null
  replacingInstallId?: string | null
  replacingInstallReceivesAt?: Date | null
}

// The install id of a call: the header, else the body field of builds that send no header
export function callerInstallId(
  phone: { installId?: string } | undefined,
  body?: { installId?: unknown } | null,
): string {
  return phone?.installId || cleanInstallId(body?.installId)
}

/**
 * A call comes from a replaced install when a newer install took the device
 * over and the call names another install or none. A call with a live
 * sign-in key of the device never does: a sign-in gave it the device. A call
 * with a sign-in key revoked by that takeover (replacedKey) always does,
 * whatever install id it names.
 */
export function fromReplacedInstall(
  device: ReplacedInstallDevice | null | undefined,
  installId: string,
  signIn = false,
  replacedKey = false,
): boolean {
  if (replacedKey) return true
  return (
    !signIn &&
    !!device?.replacedInstallAt &&
    !!device.replacingInstallId &&
    installId !== device.replacingInstallId
  )
}

// A received SMS from a replaced install is stored until the newer install
// receives SMS itself; after that it would be a copy, so it is dropped
export function dropsReceivedSms(
  device: ReplacedInstallDevice | null | undefined,
): boolean {
  return !!device?.replacingInstallReceivesAt
}

// The config for a replaced install: the moved notice is its only notice, and
// it does not poll for messages it cannot get
export function movedConfig(config: DeviceConfig): DeviceConfig {
  const moved = { ...config, notices: [{ ...MOVED_NOTICE }] }
  delete moved.pollIntervalSeconds
  return moved
}

// For an install that asks for the messages of a device in poll mode that
// another install connected
// The app knows both states by the notice id alone, so neither id may change
export const REFUSED_NOTICE: AppNotice = {
  id: 'device-other-install',
  level: 'warning',
  text: 'This device is connected in another textbee install. To send from here, connect again.',
  dismissible: true,
}

// The config for such an install: it is told why, and that this device sends
// nothing through it, so its app shows no working connection
export function refusedConfig(config: DeviceConfig): DeviceConfig {
  const refused: DeviceConfig = {
    ...config,
    pullEnabled: false,
    deliveryMode: 'none',
    notices: [{ ...REFUSED_NOTICE }, ...config.notices],
  }
  delete refused.pollIntervalSeconds
  return refused
}
