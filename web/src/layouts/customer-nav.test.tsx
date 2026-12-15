import { expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { AppProviders } from '@/app/providers'
import { MobileSimulatorLayout } from './MobileSimulatorLayout'

/**
 * A customer who navigates away from an in-flight order must be able to get
 * back to it. `/customer/orders` is where the confirm-receipt action lives,
 * and until this test existed nothing in the customer UI linked to it — the
 * only way in was the redirect straight after confirming an order, so one
 * tap of Back stranded the order with the customer's USDT locked until the
 * §6.9 timeout expired it.
 */
function renderLayout(path = '/customer/dashboard') {
  render(
    <AppProviders>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/customer/*" element={<MobileSimulatorLayout />} />
        </Routes>
      </MemoryRouter>
    </AppProviders>,
  )
}

it('gives the customer a way into their orders', async () => {
  renderLayout()

  const links = await screen.findAllByRole('link')
  const destinations = links.map((a) => a.getAttribute('href'))
  expect(destinations).toContain('/customer/orders')
})
