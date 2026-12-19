const DEFAULT_SITE_URL = 'https://app.textbee.dev'

// The origin of this site: the configured site address (http or https, path
// removed), or the public one when it is unset or not an address
export function siteOrigin(siteUrl = process.env.NEXT_PUBLIC_SITE_URL): string {
  try {
    const url = new URL(siteUrl ?? '')
    if (url.protocol === 'https:' || url.protocol === 'http:') return url.origin
  } catch {
    // Not set or not an address: the public site
  }
  return DEFAULT_SITE_URL
}
