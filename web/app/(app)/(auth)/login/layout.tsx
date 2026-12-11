import { Metadata } from 'next'
import { PropsWithChildren } from 'react'

const title = 'Log in to textbee'
const description =
  'Log in to your textbee dashboard to send SMS, manage devices and API keys.'
const url = 'https://app.textbee.dev/login'

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: url },
  openGraph: { title, description, url, siteName: 'textbee' },
  twitter: { card: 'summary', title, description },
}

export default function Layout({ children }: PropsWithChildren) {
  return children
}
