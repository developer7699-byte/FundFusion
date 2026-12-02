import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { AdminSettings } from './AdminSettingsPage'

beforeEach(() => localStorage.clear())
afterEach(cleanup)

it('renders with a Demo marker and does not claim a live save', async () => {
  render(<AdminSettings />)
  const save = screen.getByRole('button', { name: /Save Configuration/i })
  await userEvent.click(save)
  await waitFor(() =>
    expect(screen.getByText(/Demo only/i)).toBeInTheDocument(),
  )
  expect(screen.queryByText(/successfully updated/i)).not.toBeInTheDocument()
})
