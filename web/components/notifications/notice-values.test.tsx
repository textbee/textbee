import { describe, expect, it } from 'vitest'
import type { ServedNotification } from '@/lib/api'
import { renderWithProviders, screen } from '@/test/render'
import { serveNotice } from '@/test/serve-notice'
import { NotificationModal } from './notification-modal'
import { NotificationTile } from './notification-tile'

// A device name is free text, so it can look like the formatting of a body.
const NAME = '**x** [y](https://example.com) \\'
const nothing = () => undefined

const showBar = (notice: ServedNotification) =>
  renderWithProviders(
    <NotificationTile
      notification={notice}
      onImpression={nothing}
      onClick={nothing}
      onPress={nothing}
      onDismiss={nothing}
    />,
  ).container
const values = {
  'devices.outdatedNames': NAME,
  'devices.outdatedVerb': 'is',
  'app.latestVersion': '2.9.0 (build 20)',
  'device.onName': ` on ${NAME}`,
}
const noNameLink = (root: ParentNode) =>
  expect(root.querySelector('a[href*="example.com"]')).toBeNull()

describe('a device name that looks like formatting', () => {
  it.each(['regular', 'compact'] as const)(
    'is plain text in a title and a button: %s',
    (size) => {
      const root = showBar({
        ...serveNotice('outdated-app', { values }),
        size,
        dismissible: true,
        actions: [{ label: NAME, href: '/dashboard' }],
      })
      expect(screen.getByText(NAME, { selector: 'span' })).toBeInTheDocument()
      expect(screen.getByRole('link').textContent).toBe(NAME)
      expect(
        screen.getByRole('button', { name: `Dismiss: ${NAME}` }),
      ).toBeInTheDocument()
      noNameLink(root)
    },
  )

  it('is plain text in a body, without the backslashes of the server', () => {
    const root = showBar(serveNotice('sms-permission-missing', { values }))
    expect(root.textContent).toContain(
      `The textbee app on ${NAME} does not have SMS permission`,
    )
    noNameLink(root)
  })

  it('stays inside the bold part of a pop-up', () => {
    renderWithProviders(
      <NotificationModal
        notification={serveNotice('outdated-app-modal', { values })}
        open
        onSeen={nothing}
        onClose={nothing}
        onPress={nothing}
        onLink={nothing}
      />,
    )
    expect(screen.getByText(NAME)).toHaveClass('font-medium')
    expect(screen.getByRole('dialog').textContent).toContain(
      `${NAME} is ready for an update.`,
    )
    noNameLink(document)
  })
})
