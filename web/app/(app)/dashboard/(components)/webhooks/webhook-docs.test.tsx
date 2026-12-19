import { expect, it } from 'vitest'
import { renderWithProviders, screen, userEvent } from '@/test/render'
import { WebhookDocs } from './webhook-docs'

it('explains when deliveries stop for each kind of answer', async () => {
  renderWithProviders(<WebhookDocs />)
  await userEvent.click(
    screen.getByRole('button', { name: 'Webhook Delivery Information' }),
  )
  const rules = screen.getAllByRole('listitem').map((item) => item.textContent)
  expect(rules).toEqual(
    expect.arrayContaining([
      '5XX, a timeout or a network error: after 9 attempts, about 11 days',
      '429: after 7 attempts, about a day',
      'Any other 4XX, or a 3XX: after 3 attempts',
      '410 on a webhook that a connected app added: at once, and we delete the webhook. If you changed its URL, 410 counts as any other 4XX.',
    ]),
  )
  expect(screen.queryByText(/30 days/)).not.toBeInTheDocument()
})
