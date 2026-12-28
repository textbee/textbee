import { Routes } from '@/config/routes'
import type { Device } from '@/lib/api'

// Where the new app is installed from. Set per deploy, so the code names no listing.
export function newAppLinks(): { listingUrl: string; apkUrl: string } | null {
  const listingUrl = process.env.NEXT_PUBLIC_NEW_APP_LISTING_URL?.trim() ?? ''
  const apkUrl = process.env.NEXT_PUBLIC_NEW_APP_APK_URL?.trim() ?? ''
  if (!isHttpsLink(listingUrl) || !isHttpsLink(apkUrl)) return null
  return { listingUrl, apkUrl }
}

function isHttpsLink(link: string): boolean {
  return link.startsWith('https://') && URL.canParse(link)
}

// The dashboard shows the move only while it can be finished: both install links
// are set, and phone sign-in, which connects the new app, is on for the account
export function moveOffered(signInOn: boolean): boolean {
  return signInOn && newAppLinks() !== null
}

// The device runs the old app and can move to the new one
export function canMove(device: Pick<Device, 'appKind'>, signInOn: boolean): boolean {
  return device.appKind === 'old' && moveOffered(signInOn)
}

// The sign-in page, asked to suggest this device
export function moveSignInPath(deviceId: string): string {
  return `${Routes.linkDevice}?device=${encodeURIComponent(deviceId)}`
}
