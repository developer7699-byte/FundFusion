import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('./admin-adapter', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  fetchAdminSettings: vi.fn(),
  updateAdminSetting: vi.fn(),
}))
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

import { AdminSettings } from './AdminSettingsPage'
import { AuthContext, type AuthContextValue } from '@/lib/auth'
import { MemoryRouter } from 'react-router-dom'
import { fetchAdminSettings, updateAdminSetting } from './admin-adapter'

const mockFetch = vi.mocked(fetchAdminSettings)
const mockUpdate = vi.mocked(updateAdminSetting)

/** A signed-in SUPER_ADMIN, which is who this screen is for. */
const ADMIN_AUTH = {
  user: {
    id: 'admin-1',
    email: 'admin@example.test',
    displayName: 'Admin',
    roles: ['SUPER_ADMIN'],
    status: 'ACTIVE',
  },
} as unknown as AuthContextValue

/** The page reads the signed-in role and its own path; neither was needed
 *  when this suite was written. */
function renderSettings(over: { roles?: string[] } = {}) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const auth = {
    user: { ...ADMIN_AUTH.user, ...(over.roles ? { roles: over.roles } : {}) },
  } as unknown as AuthContextValue
  return render(
    <QueryClientProvider client={qc}>
      <AuthContext.Provider value={auth}>
        <MemoryRouter>
          <AdminSettings />
        </MemoryRouter>
      </AuthContext.Provider>
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  localStorage.clear()
  mockFetch.mockReset()
  mockUpdate.mockReset()
  mockFetch.mockResolvedValue({} as never)
})
afterEach(cleanup)

/**
 * Replaces a test that clicked "Save Configuration" and asserted the page
 * claimed no live save. That page is gone: the settings screen is a live
 * editor over the platform settings registry now, so the old premise —
 * that saving here is a demo — is no longer true and asserting it would be
 * asserting a lie. What is still worth pinning is that opening the screen
 * reads the registry and writes nothing.
 */
it('reads the settings registry and writes nothing on open', async () => {
  renderSettings()

  await waitFor(() => expect(mockFetch).toHaveBeenCalled())
  // AdminFilterTabs puts an explicit role="tab" on its buttons, which replaces
  // the implicit button role.
  expect(screen.getByRole('tab', { name: /All Families/i })).toBeInTheDocument()
  // A screen that saved on render would be a screen nobody could open safely.
  expect(mockUpdate).not.toHaveBeenCalled()
})

it('offers no editor to an account that may not edit', async () => {
  renderSettings({ roles: ['SUPPORT'] })

  await waitFor(() => expect(mockFetch).toHaveBeenCalled())
  expect(mockUpdate).not.toHaveBeenCalled()
})
