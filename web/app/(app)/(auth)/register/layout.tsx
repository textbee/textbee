import { Metadata } from 'next'
import { PropsWithChildren } from 'react'
import { Routes } from '@/config/routes'
import { siteOrigin } from '@/lib/site-url'

const title = 'Create a free textbee account'
const description =
  'Create a textbee account and turn your Android phone into an SMS gateway with a REST API.'
const url = `${siteOrigin()}${Routes.register}`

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
