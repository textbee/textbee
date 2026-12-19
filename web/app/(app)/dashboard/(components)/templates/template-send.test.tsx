import { describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { ApiEndpoints } from '@/config/api'
import type { Device, MessageTemplate } from '@/lib/api'
import { API_BASE_URL, mockDevices } from '@/test/fixtures'
import { server } from '@/test/msw/server'
import { TestProviders } from '@/test/render'
import ReplyBox from '../conversations/reply-box'
import SmsComposerDialog from '../message-history/sms-composer-dialog'
import {
  templateSendFields,
  templateSentText,
  unfilledVariablesText,
} from './template-send'

vi.mock('next/link', () => ({
  default: ({ children, href, ...rest }: any) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}))

const template = (over: Partial<MessageTemplate> = {}): MessageTemplate => ({
  id: 'tpl_1',
  name: 'Order ready',
  body: 'Hi {{ name }}, your order is ready',
  variables: ['name'],
  lastUsedAt: null,
  useCount: 0,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  ...over,
})

describe('template send helpers', () => {
  it('names the variables left in text from a template', () => {
    expect(unfilledVariablesText(template(), 'Hi {{ name }}')).toBe(
      'Replace {{ name }} with your text before you send.'
    )
    expect(unfilledVariablesText(template(), 'Hi Ada')).toBeNull()
    // Typed text, not from a template, is sent as it is
    expect(unfilledVariablesText(null, 'Hi {{ name }}')).toBeNull()
    // A variable with a default needs no fix
    expect(unfilledVariablesText(template(), 'Hi {{ name | there }}')).toBeNull()
  })

  it('sends an unchanged template by id and anything else as text', () => {
    const plain = template({ body: 'See you soon', variables: [] })
    expect(templateSendFields(plain, 'See you soon')).toEqual({ templateId: 'tpl_1' })
    expect(templateSendFields(plain, 'See you soon!')).toEqual({ message: 'See you soon!' })
    expect(templateSendFields(null, 'Hi')).toEqual({ message: 'Hi' })
  })

  it('counts the text a reply sends, with defaults filled in', () => {
    const picked = template({ body: 'Hi {{ name | there }}', variables: ['name'] })
    expect(templateSentText(picked, 'Hi {{ name | there }}')).toBe('Hi there')
    expect(templateSentText(picked, '{{ a | }}')).toBe('')
    expect(templateSentText(null, 'Hi {{ name | there }}')).toBe('Hi {{ name | there }}')
  })

  it('fills in defaults when template text was edited', () => {
    const picked = template({ body: 'Hi {{ name | there }}', variables: ['name'] })
    expect(templateSendFields(picked, 'Hi {{ name | there }}')).toEqual({
      templateId: 'tpl_1',
    })
    expect(templateSendFields(picked, 'Hi {{ name | there }}!')).toEqual({
      message: 'Hi there!',
    })
    expect(templateSendFields(null, 'Hi {{ name | there }}')).toEqual({
      message: 'Hi {{ name | there }}',
    })
  })
})

describe('ReplyBox with a template', () => {
  const listUrl = `${API_BASE_URL}${ApiEndpoints.gateway.messageTemplates()}`
  const sendUrl = `${API_BASE_URL}${ApiEndpoints.gateway.sendSMS()}`

  const setup = async (picked: MessageTemplate) => {
    const bodies: any[] = []
    server.use(
      http.get(listUrl, () => HttpResponse.json({ data: [picked] })),
      http.post(sendUrl, async ({ request }) => {
        bodies.push(await request.json())
        return HttpResponse.json({ data: { smsBatchId: 'b1' } })
      })
    )
    render(
      <ReplyBox
        address='+15555550123'
        devices={mockDevices as unknown as Device[]}
        defaults={{ deviceId: 'device_1' }}
        ready
        onSent={() => {}}
      />,
      { wrapper: TestProviders }
    )
    await userEvent.click(screen.getByRole('button', { name: /Templates/ }))
    await userEvent.click(await screen.findByRole('button', { name: /Order ready/ }))
    return bodies
  }

  it('blocks a reply that still has a variable, then sends the fixed text', async () => {
    const bodies = await setup(template())
    expect(screen.getByText(/Replace \{\{ name \}\} with your text/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Send' })).toHaveProperty('disabled', true)

    const box = screen.getByPlaceholderText('Type a reply')
    await userEvent.clear(box)
    await userEvent.type(box, 'Hi Ada, your order is ready')
    await userEvent.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(bodies).toHaveLength(1))
    expect(bodies[0]).toEqual(
      expect.objectContaining({ message: 'Hi Ada, your order is ready' })
    )
    expect(bodies[0].templateId).toBeUndefined()
  })

  it('sends an unchanged template without variables by id', async () => {
    const bodies = await setup(template({ body: 'Thanks, see you soon', variables: [] }))
    await userEvent.click(screen.getByRole('button', { name: 'Send' }))
    await waitFor(() => expect(bodies).toHaveLength(1))
    expect(bodies[0]).toEqual(expect.objectContaining({ templateId: 'tpl_1' }))
    expect(bodies[0].message).toBeUndefined()
  })
})

describe('SmsComposerDialog with a template', () => {
  const listUrl = `${API_BASE_URL}${ApiEndpoints.gateway.messageTemplates()}`

  it('turns Send off when the template fills in to nothing', async () => {
    server.use(
      http.get(listUrl, () =>
        HttpResponse.json({ data: [template({ body: '{{ a | " " }}', variables: ['a'] })] })
      )
    )
    render(
      <SmsComposerDialog
        open
        onOpenChange={() => {}}
        title='Reply'
        description='Send a reply'
        icon={() => null}
        deviceId='device_1'
        recipient='+15555550123'
        submitLabel='Send reply'
        successTitle='Sent'
        errorTitle='Not sent'
      />,
      { wrapper: TestProviders }
    )
    await userEvent.click(screen.getByRole('button', { name: /Templates/ }))
    await userEvent.click(await screen.findByRole('button', { name: /Order ready/ }))
    expect(screen.getByRole('button', { name: /Send reply/ })).toHaveProperty(
      'disabled',
      true
    )
  })
})
