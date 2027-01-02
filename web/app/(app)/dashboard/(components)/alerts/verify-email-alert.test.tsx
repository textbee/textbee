import { describe, expect, it } from 'vitest'
import { render, waitFor } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { makeTestQueryClient, TestProviders } from '@/test/render'
import { API_BASE_URL, mockUser } from '@/test/fixtures'
import { server } from '@/test/msw/server'
import { ApiEndpoints } from '@/config/api'
import { queryKeys } from '@/lib/api/query-keys'
import VerifyEmailAlert from './verify-email-alert'

const renderFor = async (fields: Record<string, unknown>) => {
  server.use(
    http.get(`${API_BASE_URL}${ApiEndpoints.auth.whoAmI()}`, () =>
      HttpResponse.json({ data: { ...mockUser, emailVerifiedAt: null, ...fields } })
    )
  )
  const queryClient = makeTestQueryClient()
  const { container } = render(
    <TestProviders queryClient={queryClient}>
      <VerifyEmailAlert />
    </TestProviders>
  )
  await waitFor(() =>
    expect(queryClient.getQueryState(queryKeys.currentUser)?.status).toBe('success')
  )
  return () => container.querySelector('a[href="/verify-email"]')
}

describe('VerifyEmailAlert', () => {
  it('skips an account that does not need to verify', async () => {
    const banner = await renderFor({ emailVerificationWaived: true })
    expect(banner()).toBeNull()
  })

  it.each([
    ['the flag is false', { emailVerificationWaived: false }],
    ['an older API sends no flag', {}],
  ])('asks an unverified account when %s', async (_name, fields) => {
    const banner = await renderFor(fields)
    await waitFor(() => expect(banner()).toBeInTheDocument())
  })
})
