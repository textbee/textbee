import { Metadata } from 'next'
import { PropsWithChildren } from 'react'

const title = 'Create a free textbee account'
const description =
  'Sign up for textbee and turn your Android phone into an SMS gateway with a REST API. Free plan, no credit card.'
const url = 'https://app.textbee.dev/register'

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
