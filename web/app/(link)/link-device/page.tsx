import { getServerSession, Session } from 'next-auth'
import { Smartphone } from 'lucide-react'
import { authOptions } from '@/lib/auth'
import { Routes } from '@/config/routes'
import { appReturnUrl, cleanDeviceId } from '@/lib/device-link-params'
import SignedOutPanel from '../(components)/signed-out-panel'
import LinkDevicePanel from './link-device-panel'
import { FRAMED_TEXT, SIGNED_OUT_TITLE } from './text'

type SearchParams = Record<string, string | string[] | undefined>

// This page's own path and query, for the way back after login
function returnPath(params: SearchParams): string {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (typeof value === 'string') query.append(key, value)
    else value?.forEach((entry) => query.append(key, entry))
  }
  const search = query.toString()
  return search ? `${Routes.linkDevice}?${search}` : Routes.linkDevice
}

export default async function LinkDevicePage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>
}) {
  const session: Session | null = await getServerSession(authOptions as any)
  const params = await searchParams
  const back = returnPath(params)

  if (!session?.user) {
    return (
      <SignedOutPanel
        title={SIGNED_OUT_TITLE}
        returnTo={back}
        framedText={FRAMED_TEXT}
        clearTypedCode
        icon={<Smartphone strokeWidth={1.5} />}
      />
    )
  }

  const first = (value: string | string[] | undefined) =>
    Array.isArray(value) ? value[0] : value
  return (
    <LinkDevicePanel
      addressCode={first(params.code)}
      preferredDevice={cleanDeviceId(first(params.device))}
      returnUrl={appReturnUrl(first(params.from), first(params.app))}
      sessionEmail={session.user.email ?? ''}
      sessionName={session.user.name ?? ''}
    />
  )
}
