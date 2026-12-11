import { Metadata } from 'next'
import Footer from '@/components/shared/footer'

export const metadata: Metadata = {
  title: 'Checkout',
  robots: { index: false, follow: false },
}

// A layout rather than an edit to the page: checkout renders several different
// branches (confirming, processing, done) and each would otherwise need its
// own footer.
export default function CheckoutLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <>
      {children}
      <Footer />
    </>
  )
}
