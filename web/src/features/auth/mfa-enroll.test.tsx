import { beforeEach, expect, it, vi } from 'vitest'
import { render, screen, waitFor, fireEvent } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

vi.mock('@/lib/api', () => ({ api: vi.fn() }))

const navigateSpy = vi.fn()
vi.mock('react-router-dom', async (orig) => {
  const actual = await orig<typeof import('react-router-dom')>()
  return { ...actual, useNavigate: () => navigateSpy }
})

import { MfaEnrollPage } from './MfaEnrollPage'
import { AppProviders } from '@/app/providers'
import { api } from '@/lib/api'

const mockApi = vi.mocked(api)

const USER = {
  id: 'u1',
  email: 'e@x.io',
  displayName: 'E',
  roles: ['CUSTOMER'],
  status: 'ACTIVE',
  mfaEnrolledAt: null as string | null,
}

function mockEngine(meOverride: Partial<typeof USER> = {}) {
  mockApi.mockImplementation(async (path: string) => {
    if (path === '/auth/me') return { ...USER, ...meOverride } as never
    if (path === '/auth/mfa/begin') return { secret: 'SECRET123' } as never
    if (path === '/auth/mfa/confirm') return { enrolled: true } as never
    return {} as never
  })
}

const wrap = () =>
  render(
    <MemoryRouter>
      <AppProviders>
        <MfaEnrollPage />
      </AppProviders>
    </MemoryRouter>,
  )

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('nx.access', 'tok') // a verified session is present
  vi.clearAllMocks()
  navigateSpy.mockReset()
  mockEngine()
})

it('begins enrolment once on mount and shows the secret', async () => {
  wrap()
  await waitFor(() => expect(screen.getByText('SECRET123')).toBeInTheDocument())
  expect(mockApi.mock.calls.filter((c) => c[0] === '/auth/mfa/begin')).toHaveLength(1)
})

it('confirms a code and routes home', async () => {
  const { container } = wrap()
  await waitFor(() => expect(screen.getByText('SECRET123')).toBeInTheDocument())
  fireEvent.paste(screen.getByRole('group'), {
    clipboardData: { getData: () => '111111' },
  })
  fireEvent.submit(container.querySelector('form')!)
  await waitFor(() =>
    expect(navigateSpy).toHaveBeenCalledWith('/customer/dashboard', { replace: true }),
  )
  expect(mockApi).toHaveBeenCalledWith('/auth/mfa/confirm', expect.anything())
})

it('routes an already-enrolled user home without beginning', async () => {
  mockEngine({ mfaEnrolledAt: '2026-01-01T00:00:00Z' })
  wrap()
  await waitFor(() =>
    expect(navigateSpy).toHaveBeenCalledWith('/customer/dashboard', { replace: true }),
  )
  expect(mockApi.mock.calls.filter((c) => c[0] === '/auth/mfa/begin')).toHaveLength(0)
})
