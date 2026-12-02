import { afterEach, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'

import { AdminLoadError } from './AdminLoadError'
import { ApiError } from '@/lib/api'

afterEach(cleanup)

it('shows an access refusal on a 403', () => {
  render(<AdminLoadError error={new ApiError(403, 'FORBIDDEN', 'nope')} />)
  expect(screen.getByText(/Admin \/ staff access required/i)).toBeInTheDocument()
})

it('shows a generic load error on a non-403', () => {
  render(<AdminLoadError error={new ApiError(500, 'INTERNAL', 'boom')} />)
  expect(screen.getByText(/Couldn't load this view/i)).toBeInTheDocument()
})

it('treats an unknown error as a generic load error', () => {
  render(<AdminLoadError error={new Error('weird')} />)
  expect(screen.getByText(/Couldn't load this view/i)).toBeInTheDocument()
})
