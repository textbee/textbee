'use client'

import LoginWithGoogle from '../(components)/login-with-google'
import { ContactSupport, textButtonClass } from './email-address-section'

const isGmailAddress = (email: string) => /@(gmail|googlemail)\.com$/i.test(email)

// Google reports bob+tag@gmail.com as bob@gmail.com, which is another account here.
const isTagged = (email: string) => email.includes('+')

const gmailSearchUrl = (sender: string) =>
  `https://mail.google.com/mail/#search/${encodeURIComponent(
    `in:anywhere from:${sender}`
  )}`

// Shown once a few emails went out and the account is still unverified.
export default function MissingEmailHelp({
  email,
  sender,
}: {
  email: string
  sender?: string
}) {
  const isGmail = isGmailAddress(email)
  const canUseGoogle =
    isGmail && !isTagged(email) && !!process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID

  return (
    <section
      aria-labelledby='missing-email-title'
      className='space-y-3 rounded-md border p-4 text-sm text-muted-foreground'
    >
      <h4
        id='missing-email-title'
        className='text-sm font-semibold text-foreground'
      >
        Still no email?
      </h4>
      {sender && (
        <p>
          It comes from{' '}
          <span className='break-words font-medium text-foreground'>{sender}</span>.
          Search all your mail for this address, including spam.
          {isGmail && (
            <>
              {' '}
              <a
                href={gmailSearchUrl(sender)}
                target='_blank'
                rel='noopener noreferrer'
                className={`${textButtonClass} whitespace-nowrap`}
              >
                Search in Gmail
              </a>
            </>
          )}
        </p>
      )}
      {canUseGoogle && (
        <div className='space-y-3'>
          <p>
            Or skip the email. Continue with Google and choose{' '}
            <span className='break-words font-medium text-foreground'>{email}</span>.
            After that, sign in with Google. Your password stops working.
          </p>
          <LoginWithGoogle accountEmail={email} />
        </div>
      )}
      <ContactSupport question='Need help?' />
    </section>
  )
}
