import { getServerSession, Session } from 'next-auth'
import { Plug } from 'lucide-react'
import { authOptions } from '@/lib/auth'
import { Routes } from '@/config/routes'
import { cleanConnectionId, selfHostedConnectUrl, ZAPIER_REF } from '@/lib/app-connection'
import SignedOutPanel from '../(components)/signed-out-panel'
import ConnectAppPanel from './connect-app-panel'
import { TEXT } from './text'

type SearchParams = Record<string, string | string[] | undefined>

// An AI app opens this page from the hosted MCP server, with the id of its
// connect request. The page reads the request only for a signed-in user.
export default async function ConnectAppPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>
}) {
  const params = await searchParams
  const raw = Array.isArray(params.id) ? params.id[0] : params.id
  const id = cleanConnectionId(raw)

  // A link without a valid id needs no sign-in to say so
  if (!id) return <ConnectAppPanel id={null} sessionEmail='' />

  const selfHostedUrl = selfHostedConnectUrl(id)
  const session: Session | null = await getServerSession(authOptions as any)
  if (!session?.user) {
    // Only the address names the app here. The ref stays in it, so the page
    // still knows the app after a change of account.
    const ref = Array.isArray(params.ref) ? params.ref[0] : params.ref
    const zapier = ref === ZAPIER_REF
    return (
      <SignedOutPanel
        title={TEXT.signedOutTitle}
        returnTo={`${Routes.connectApp}?id=${id}${zapier ? `&ref=${ZAPIER_REF}` : ''}`}
        framedText={TEXT.framed}
        icon={<Plug strokeWidth={1.5} />}
        other={
          selfHostedUrl && !zapier
            ? { href: selfHostedUrl, label: TEXT.selfHosted }
            : undefined
        }
      />
    )
  }

  // A new id mounts a new panel, so a decision always goes to the request shown
  return (
    <ConnectAppPanel
      key={id}
      id={id}
      sessionEmail={session.user.email ?? ''}
      selfHostedUrl={selfHostedUrl}
    />
  )
}
