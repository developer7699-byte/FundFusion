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
function renderLayout(panelType: 'customer' | 'merchant', path: string) {
  render(
    <AppProviders>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route
            path={`/${panelType}/*`}
            element={<MobileSimulatorLayout panelType={panelType} />}
          />
        </Routes>
      </MemoryRouter>
    </AppProviders>,
  )
}

async function destinations(): Promise<(string | null)[]> {
  const links = await screen.findAllByRole('link')
  return links.map((a) => a.getAttribute('href'))
}

it('gives the customer a way into their orders', async () => {
  renderLayout('customer', '/customer/dashboard')
  expect(await destinations()).toContain('/customer/orders')
})

/**
 * Parity: whoever is looking at an order has to be able to find it again.
 * The merchant side already had this; the customer side did not, and that
 * asymmetry is what stranded an order mid-flow.
 */
it('gives the merchant a way into their orders', async () => {
  renderLayout('merchant', '/merchant/dashboard')
  expect(await destinations()).toContain('/merchant/orders')
})
