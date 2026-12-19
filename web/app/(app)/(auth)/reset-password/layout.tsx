import { Metadata } from 'next'
import { PropsWithChildren } from 'react'

export const metadata: Metadata = {
  title: 'Reset your textbee password',
  robots: { index: false, follow: false },
}

export default function Layout({ children }: PropsWithChildren) {
  return children
}
