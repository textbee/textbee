import { Routes } from '@/config/routes'
import type { Device } from '@/lib/api'

// Where the new app is installed from. Set per deploy, so the code names no listing.
export function newAppLinks(): { listingUrl: string; apkUrl: string } | null {
  const listingUrl = process.env.NEXT_PUBLIC_NEW_APP_LISTING_URL?.trim() ?? ''
  const apkUrl = process.env.NEXT_PUBLIC_NEW_APP_APK_URL?.trim() ?? ''
  if (!listingUrl.startsWith('https://') || !apkUrl.startsWith('https://')) return null
  return { listingUrl, apkUrl }
}

// The device runs the old app and both install links are set
export function canMove(device: Pick<Device, 'appKind'>): boolean {
  return device.appKind === 'old' && newAppLinks() !== null
}

// The sign-in page, asked to suggest this device
export function moveSignInPath(deviceId: string): string {
  return `${Routes.linkDevice}?device=${encodeURIComponent(deviceId)}`
}
