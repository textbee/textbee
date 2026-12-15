import { describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { ApiEndpoints } from '@/config/api'
import type { MessageTemplate } from '@/lib/api'
import { API_BASE_URL } from '@/test/fixtures'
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

const serveList = (list: MessageTemplate[]) =>
  server.use(http.get(listUrl, () => HttpResponse.json({ data: list })))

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

  it('turns New template off at the limit and says why', async () => {
    serveList(
      Array.from({ length: 100 }, (_, i) => template({ id: `t${i}`, name: `T${i}` }))
    )
    render(<MessageTemplates />, { wrapper: TestProviders })
    expect(await screen.findByText(/the most an account can hold/)).toBeTruthy()
    expect(
      screen.getByRole('button', { name: /New template/ })
    ).toHaveProperty('disabled', true)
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

  it('is off while the message box is empty', () => {
    render(<SaveAsTemplateButton text='  ' />, { wrapper: TestProviders })
    expect(
      screen.getByRole('button', { name: /Save as template/ })
    ).toHaveProperty('disabled', true)
  })
})

describe('Send tab with a template', () => {
  const sendUrl = `${API_BASE_URL}${ApiEndpoints.gateway.sendSMS()}`

  const setup = async () => {
    serveList([template()])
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
})
