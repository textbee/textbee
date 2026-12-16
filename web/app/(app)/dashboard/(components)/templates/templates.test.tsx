import { describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { ApiEndpoints } from '@/config/api'
import type { MessageTemplate } from '@/lib/api'
import { API_BASE_URL, mockBillingPlans, mockSubscription } from '@/test/fixtures'
import { server } from '@/test/msw/server'
import { TestProviders } from '@/test/render'
import MessageTemplates from '.'
import TemplatePicker from './template-picker'
import SaveAsTemplateButton from './save-as-template-button'
import SendSms from '../send-sms'
import { EMPTY_TEMPLATES_TEXT } from './template-limits'

vi.mock('next/link', () => ({
  default: ({ children, href, ...rest }: any) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}))

const listUrl = `${API_BASE_URL}${ApiEndpoints.gateway.messageTemplates()}`

const template = (over: Partial<MessageTemplate> = {}): MessageTemplate => ({
  id: 'tpl_1',
  name: 'Order ready',
  body: 'Hi {{ name }}, order {{ order }} is ready',
  variables: ['name', 'order'],
  lastUsedAt: null,
  useCount: 0,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  ...over,
})

// Pages and searches like GET /gateway/templates
const serveList = (list: MessageTemplate[]) =>
  server.use(
    http.get(listUrl, ({ request }) => {
      const query = new URL(request.url).searchParams
      const page = Number(query.get('page') ?? 1)
      const limit = Number(query.get('limit') ?? 100)
      const search = (query.get('search') ?? '').toLowerCase()
      const found = list.filter((t) => t.name.toLowerCase().includes(search))
      return HttpResponse.json({
        data: found.slice((page - 1) * limit, page * limit),
        meta: { page, limit, total: found.length, totalPages: Math.ceil(found.length / limit) },
      })
    })
  )

const plansUrl = `${API_BASE_URL}${ApiEndpoints.billing.plans()}`

// Pro and Scale with these template limits
const onPlans = (pro?: number, scale?: number) =>
  server.use(
    http.get(plansUrl, () =>
      HttpResponse.json(
        mockBillingPlans.map((plan: any) =>
          plan.name === 'pro'
            ? { ...plan, templateLimit: pro }
            : plan.name === 'scale'
              ? { ...plan, templateLimit: scale }
              : plan
        )
      )
    )
  )

const subscriptionUrl = `${API_BASE_URL}${ApiEndpoints.billing.currentSubscription()}`

const onTemplateLimit = (templateLimit: number, planName?: string) =>
  server.use(
    http.get(subscriptionUrl, () =>
      HttpResponse.json({
        ...mockSubscription,
        ...(planName && { plan: { ...mockSubscription.plan, name: planName } }),
        usage: { ...mockSubscription.usage, templateLimit },
      })
    )
  )

const many = (n: number) =>
  Array.from({ length: n }, (_, i) => template({ id: `t${i}`, name: `T${i}` }))

describe('Templates page', () => {
  it('shows the empty state with a next step', async () => {
    serveList([])
    render(<MessageTemplates />, { wrapper: TestProviders })
    expect(await screen.findByText(EMPTY_TEMPLATES_TEXT)).toBeTruthy()
    expect(screen.getAllByRole('button', { name: /New template/ })).toHaveLength(2)
  })

  it('lists templates with their use', async () => {
    serveList([template({ useCount: 3 })])
    render(<MessageTemplates />, { wrapper: TestProviders })
    expect(await screen.findByText('Order ready')).toBeTruthy()
    expect(screen.getByText('Used 3 times')).toBeTruthy()
    expect(screen.getByText('{{ name }}')).toBeTruthy()
  })

  it('offers a retry when the list fails', async () => {
    server.use(
      http.get(listUrl, () => HttpResponse.json({ message: 'down' }, { status: 500 }))
    )
    render(<MessageTemplates />, { wrapper: TestProviders })
    expect(await screen.findByText('Could not load templates')).toBeTruthy()
    serveList([template()])
    await userEvent.click(screen.getByRole('button', { name: /Try again/ }))
    expect(await screen.findByText('Order ready')).toBeTruthy()
  })

  it('at the 1,000 cap of an unlimited plan says why, with no upgrade', async () => {
    onTemplateLimit(-1)
    serveList(many(1000))
    render(<MessageTemplates />, { wrapper: TestProviders })
    expect(
      await screen.findByText(
        'You have reached the maximum of 1,000 templates. Delete a template or contact support@textbee.dev.'
      )
    ).toBeTruthy()
    expect(screen.getByText(/1000 templates\./)).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'Upgrade plan' })).toBeNull()
    expect(screen.queryByText(/upgrade/i)).toBeNull()
  }, 20_000)

  it('shows the count against the plan limit', async () => {
    onTemplateLimit(5)
    serveList(many(2))
    render(<MessageTemplates />, { wrapper: TestProviders })
    expect(await screen.findByText(/2 of 5 templates\./)).toBeTruthy()
    expect(screen.queryByText(/Your plan allows/)).toBeNull()
  })

  it('loads the next page with Load more', async () => {
    serveList(many(30))
    render(<MessageTemplates />, { wrapper: TestProviders })
    expect(await screen.findByText('T24')).toBeTruthy()
    expect(screen.queryByText('T25')).toBeNull()
    expect(screen.getByText(/30 templates\./)).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }))
    expect(await screen.findByText('T29')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull()
  })

  it('on Pro at 100, with Scale also at 100, shows the support text', async () => {
    onTemplateLimit(100, 'pro')
    onPlans(100, 100)
    serveList(many(100))
    render(<MessageTemplates />, { wrapper: TestProviders })
    expect(
      await screen.findByText(
        'Your plan allows up to 100 templates and you have 100. Delete a template or contact support@textbee.dev for a higher limit.'
      )
    ).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'Upgrade plan' })).toBeNull()
  })

  it.each(['scale', 'custom-acme'])(
    'on the %s plan at the limit shows the support text, no upgrade',
    async (planName) => {
      onTemplateLimit(1, planName)
      serveList([template()])
      render(<MessageTemplates />, { wrapper: TestProviders })
      expect(
        await screen.findByText(
          'Your plan allows up to 1 template and you have 1. Delete a template or contact support@textbee.dev for a higher limit.'
        )
      ).toBeTruthy()
      expect(screen.queryByRole('link', { name: 'Upgrade plan' })).toBeNull()

      await userEvent.click(screen.getByRole('button', { name: /New template/ }))
      const dialog = await screen.findByRole('dialog')
      expect(within(dialog).getByText(/contact support@textbee\.dev/)).toBeTruthy()
      expect(within(dialog).queryByRole('link', { name: 'Upgrade plan' })).toBeNull()
    }
  )

  it.each([
    ['free', 'To add a new one, upgrade your plan or delete 3.', true],
    [
      'custom-acme',
      'To add a new one, delete 3 or contact support@textbee.dev for a higher limit.',
      false,
    ],
  ])(
    'over the limit on the %s plan says the templates still work and how many to delete',
    async (planName, next, upgrade) => {
      onTemplateLimit(3, planName)
      serveList(many(5))
      render(<MessageTemplates />, { wrapper: TestProviders })
      const text = `Your plan allows up to 3 templates and you have 5. They all still work. ${next}`
      expect(await screen.findByText(text)).toBeTruthy()
      expect(Boolean(screen.queryByRole('link', { name: 'Upgrade plan' }))).toBe(upgrade)

      await userEvent.click(screen.getByRole('button', { name: /New template/ }))
      const dialog = await screen.findByRole('dialog')
      expect(await within(dialog).findByText(text)).toBeTruthy()
    }
  )

  it('with a limit of 0 does not suggest deleting templates', async () => {
    onTemplateLimit(0)
    serveList(many(2))
    render(<MessageTemplates />, { wrapper: TestProviders })
    expect(
      await screen.findByText(
        'Your plan allows up to 0 templates and you have 2. They all still work. To add one, upgrade your plan.'
      )
    ).toBeTruthy()
  })

  it('at the plan limit keeps New template on and offers an upgrade', async () => {
    onTemplateLimit(1)
    serveList([template()])
    render(<MessageTemplates />, { wrapper: TestProviders })
    expect(
      await screen.findByText(
        'Your plan allows up to 1 template and you have 1. Upgrade your plan to save more, or delete one you no longer need.'
      )
    ).toBeTruthy()
    expect(screen.getByText(/1 of 1 template\./)).toBeTruthy()
    expect(
      screen.getByRole('link', { name: 'Upgrade plan' }).getAttribute('href')
    ).toBe('/dashboard/account/billing')
    // Templates over the limit stay usable
    expect(screen.getByRole('button', { name: 'Edit Order ready' })).toHaveProperty(
      'disabled',
      false
    )

    const newButton = screen.getByRole('button', { name: /New template/ })
    expect(newButton).toHaveProperty('disabled', false)
    await userEvent.click(newButton)
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Template limit reached')).toBeTruthy()
    expect(
      within(dialog).getByRole('link', { name: 'Upgrade plan' }).getAttribute('href')
    ).toBe('/dashboard/account/billing')
    expect(within(dialog).queryByLabelText('Name')).toBeNull()
  })

  it('deletes a template after a confirm', async () => {
    serveList([template()])
    let deleted = ''
    server.use(
      http.delete(`${listUrl}/:id`, ({ params }) => {
        deleted = String(params.id)
        return new HttpResponse(null, { status: 204 })
      })
    )
    render(<MessageTemplates />, { wrapper: TestProviders })
    await userEvent.click(await screen.findByRole('button', { name: 'Delete Order ready' }))
    const dialog = await screen.findByRole('alertdialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(deleted).toBe('tpl_1'))
  })
})

describe('TemplatePicker', () => {
  it('loads on open and copies the picked template', async () => {
    serveList([template()])
    const onPick = vi.fn()
    render(<TemplatePicker onPick={onPick} />, { wrapper: TestProviders })
    await userEvent.click(screen.getByRole('button', { name: /Templates/ }))
    await userEvent.click(await screen.findByRole('button', { name: /Order ready/ }))
    expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ id: 'tpl_1' }))
  })

  it('shows the empty text and a link to manage templates', async () => {
    serveList([])
    render(<TemplatePicker onPick={vi.fn()} />, { wrapper: TestProviders })
    await userEvent.click(screen.getByRole('button', { name: /Templates/ }))
    expect(await screen.findByText(EMPTY_TEMPLATES_TEXT)).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Manage templates' })).toBeTruthy()
  })

  it('searches by name and offers to clear a search with no match', async () => {
    serveList([template(), template({ id: 'tpl_2', name: 'Promo' })])
    render(<TemplatePicker onPick={vi.fn()} />, { wrapper: TestProviders })
    await userEvent.click(screen.getByRole('button', { name: /Templates/ }))
    expect(await screen.findByRole('button', { name: /Promo/ })).toBeTruthy()
    const box = screen.getByLabelText('Search templates')
    expect(box.getAttribute('maxLength')).toBe('60')
    await userEvent.type(box, 'ORDER')
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Order ready/ })).toBeTruthy()
      expect(screen.queryByRole('button', { name: /Promo/ })).toBeNull()
    })
    await userEvent.clear(box)
    await userEvent.type(box, 'nothing')
    expect(await screen.findByText('No templates match "nothing".')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(await screen.findByRole('button', { name: /Promo/ })).toBeTruthy()
  })

  it('clears the search after a pick', async () => {
    serveList([template(), template({ id: 'tpl_2', name: 'Promo' })])
    render(<TemplatePicker onPick={vi.fn()} />, { wrapper: TestProviders })
    await userEvent.click(screen.getByRole('button', { name: /Templates/ }))
    await userEvent.type(await screen.findByLabelText('Search templates'), 'promo')
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: /Order ready/ })).toBeNull()
    )
    await userEvent.click(await screen.findByRole('button', { name: /Promo/ }))
    await userEvent.click(screen.getByRole('button', { name: /Templates/ }))
    expect((screen.getByLabelText('Search templates') as HTMLInputElement).value).toBe('')
    expect(await screen.findByRole('button', { name: /Order ready/ })).toBeTruthy()
  })

  it('loads more templates on request', async () => {
    serveList(many(25))
    render(<TemplatePicker onPick={vi.fn()} />, { wrapper: TestProviders })
    await userEvent.click(screen.getByRole('button', { name: /Templates/ }))
    expect(await screen.findByRole('button', { name: /T19/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /T20/ })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Load more' }))
    expect(await screen.findByRole('button', { name: /T24/ })).toBeTruthy()
  })

  it('offers a retry when the list fails', async () => {
    server.use(
      http.get(listUrl, () => HttpResponse.json({ message: 'down' }, { status: 500 }))
    )
    render(<TemplatePicker onPick={vi.fn()} />, { wrapper: TestProviders })
    await userEvent.click(screen.getByRole('button', { name: /Templates/ }))
    expect(await screen.findByText('Could not load templates.')).toBeTruthy()
    expect(screen.getByRole('button', { name: /Try again/ })).toBeTruthy()
  })
})

describe('Save as template', () => {
  it('limits the name as typed and never submits the form around it', async () => {
    serveList([])
    let saved: unknown
    server.use(
      http.post(listUrl, async ({ request }) => {
        saved = await request.json()
        return HttpResponse.json({ data: template({ name: 'Mine' }) }, { status: 201 })
      })
    )
    const outerSubmit = vi.fn((e: any) => e.preventDefault())
    render(
      <form onSubmit={outerSubmit}>
        <SaveAsTemplateButton text='Hello there' />
      </form>,
      { wrapper: TestProviders }
    )
    await userEvent.click(screen.getByRole('button', { name: /Save as template/ }))
    const name = await screen.findByLabelText('Name')
    expect(name.getAttribute('maxLength')).toBe('60')
    await userEvent.type(name, 'Mine')
    expect(screen.getByText('4 / 60')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Save template' }))
    await waitFor(() => expect(saved).toEqual({ name: 'Mine', body: 'Hello there' }))
    expect(outerSubmit).not.toHaveBeenCalled()
  })

  it('explains a name the account already has', async () => {
    serveList([])
    server.use(
      http.post(listUrl, () =>
        HttpResponse.json(
          { message: 'A template with this name already exists' },
          { status: 409 }
        )
      )
    )
    render(<SaveAsTemplateButton text='Hello' />, { wrapper: TestProviders })
    await userEvent.click(screen.getByRole('button', { name: /Save as template/ }))
    await userEvent.type(await screen.findByLabelText('Name'), 'Dup')
    await userEvent.click(screen.getByRole('button', { name: 'Save template' }))
    expect(
      await screen.findByText(/already have a template with this name/)
    ).toBeTruthy()
  })

  it('shows an upgrade prompt at the plan limit', async () => {
    onTemplateLimit(1)
    serveList([template()])
    render(<SaveAsTemplateButton text='Hello' />, { wrapper: TestProviders })
    await userEvent.click(screen.getByRole('button', { name: /Save as template/ }))
    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByText('Template limit reached')).toBeTruthy()
    expect(
      within(dialog).getByRole('link', { name: 'Upgrade plan' }).getAttribute('href')
    ).toBe('/dashboard/account/billing')
    expect(
      within(dialog).getByRole('link', { name: 'Manage templates' }).getAttribute('href')
    ).toBe('/dashboard/messaging/templates')
  })

  it('shows the server limit message when the limit changed', async () => {
    serveList([])
    server.use(
      http.post(listUrl, () =>
        HttpResponse.json(
          {
            message:
              'Your plan allows up to 1 template and you have 1. Delete one, upgrade your plan, or contact support@textbee.dev for a higher limit.',
            hasReachedLimit: true,
            templateLimit: 1,
            templateCount: 1,
          },
          { status: 400 }
        )
      )
    )
    render(<SaveAsTemplateButton text='Hello' />, { wrapper: TestProviders })
    await userEvent.click(screen.getByRole('button', { name: /Save as template/ }))
    await userEvent.type(await screen.findByLabelText('Name'), 'Mine')
    onTemplateLimit(1)
    serveList([template()])
    await userEvent.click(screen.getByRole('button', { name: 'Save template' }))
    // The limit and count reload, so the dialog turns into the prompt
    expect(await screen.findByText('Template limit reached')).toBeTruthy()
  })

  it('is off while the message box is empty', () => {
    render(<SaveAsTemplateButton text='  ' />, { wrapper: TestProviders })
    expect(
      screen.getByRole('button', { name: /Save as template/ })
    ).toHaveProperty('disabled', true)
  })
})

describe('Send tab with a template', () => {
  const sendUrl = `${API_BASE_URL}${ApiEndpoints.gateway.sendSMS()}`

  const setup = async (picked = template()) => {
    serveList([picked])
    const bodies: any[] = []
    server.use(
      http.post(sendUrl, async ({ request }) => {
        bodies.push(await request.json())
        return HttpResponse.json({ data: { smsBatchId: 'b1' } })
      })
    )
    render(<SendSms />, { wrapper: TestProviders })
    // The default device is picked once devices load
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /Send message/ })).toHaveProperty(
        'disabled',
        false
      )
    )
    await userEvent.type(
      screen.getByPlaceholderText('+14155550101'),
      '+15555550123{enter}'
    )
    await userEvent.click(screen.getByRole('button', { name: /Templates/ }))
    await userEvent.click(await screen.findByRole('button', { name: /Order ready/ }))
    return bodies
  }

  it('shows one input per variable and sends the template id', async () => {
    const bodies = await setup()
    await userEvent.type(screen.getByLabelText('name'), 'Ada')
    await userEvent.type(screen.getByLabelText('order'), '42')
    expect(screen.getByText('Hi Ada, order 42 is ready')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: /Send message/ }))
    await waitFor(() => expect(bodies).toHaveLength(1))
    expect(bodies[0]).toEqual(
      expect.objectContaining({
        templateId: 'tpl_1',
        variables: { name: 'Ada', order: '42' },
        recipients: ['+15555550123'],
      })
    )
    expect(bodies[0].message).toBeUndefined()
  })

  it('sends the filled-in text when the message was changed', async () => {
    const bodies = await setup()
    await userEvent.type(screen.getByLabelText('Message'), '!')
    await userEvent.type(screen.getByLabelText('name'), 'Ada')
    await userEvent.click(screen.getByRole('button', { name: /Send message/ }))
    await waitFor(() => expect(bodies).toHaveLength(1))
    expect(bodies[0]).toEqual(
      expect.objectContaining({ message: 'Hi Ada, order  is ready!' })
    )
    expect(bodies[0].templateId).toBeUndefined()
  })

  it('counts a template with only empty-name variables as the server sends it', async () => {
    await setup(template({ body: 'Hi {{ }}{{ | there }}!', variables: [] }))
    expect(screen.queryByText(/Fill in the template/)).toBeNull()
    expect(screen.getByText(/^9 characters/)).toBeTruthy()
  })

  it('shows a default as the input placeholder and in the preview', async () => {
    const bodies = await setup(
      template({ body: 'Hi {{ name | there }}, order {{ order }} is ready' })
    )
    expect(screen.getByLabelText('name').getAttribute('placeholder')).toBe('there')
    await userEvent.type(screen.getByLabelText('order'), '42')
    expect(screen.getByText('Hi there, order 42 is ready')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: /Send message/ }))
    await waitFor(() => expect(bodies).toHaveLength(1))
    expect(bodies[0]).toEqual(
      expect.objectContaining({ templateId: 'tpl_1', variables: { order: '42' } })
    )
  })
})
