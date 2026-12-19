'use client'

import { Suspense } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'
import Footer from '@/components/shared/footer'
import { seenSignInReturnAddress } from '@/lib/device-link'

// A page opened for connecting a phone by sign-in has no footer links, also
// after a soft navigation to another auth page of the same document.
function FooterUnlessLinkFlow() {
  const pathname = usePathname()
  const searchParams = useSearchParams()
  if (seenSignInReturnAddress(pathname, searchParams?.toString())) return null
  return <Footer />
}

// The server render relies on the dynamic parent layout (app/(app)/layout.tsx reads the session)
export default function AuthFooter() {
  return (
    <Suspense fallback={null}>
      <FooterUnlessLinkFlow />
    </Suspense>
  )
}
