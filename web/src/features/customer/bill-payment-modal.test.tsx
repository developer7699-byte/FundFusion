import { afterEach, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { BillPaymentModal } from './components/BillPaymentModal'

afterEach(cleanup)

/* The labels in this modal are plain text, not wired to their controls with
 * htmlFor, so the biller dropdown is reached by role rather than by label. */
function openGameTopup() {
  render(<BillPaymentModal isOpen onClose={() => {}} initialCategory="gaming" />)
  return screen.getByRole('combobox')
}

it('asks for a player UID when the top-up credits a game account', () => {
  openGameTopup()

  expect(screen.getByText(/Player UID \/ Character ID/i)).toBeInTheDocument()
})

it('asks for no identifier when the biller hands back a redeem code', async () => {
  const user = userEvent.setup()
  const biller = openGameTopup()

  await user.selectOptions(biller, 'Google Play Redeem Code')

  expect(screen.queryByText(/Player UID \/ Character ID/i)).not.toBeInTheDocument()
  expect(screen.getByText(/No game ID needed/i)).toBeInTheDocument()
})

it('drops the identifier for Roblox too, not just Google Play', async () => {
  const user = userEvent.setup()
  const biller = openGameTopup()

  await user.selectOptions(biller, 'Roblox (Robux Gift Card)')

  expect(screen.queryByText(/Player UID \/ Character ID/i)).not.toBeInTheDocument()
})

it('restores the UID field when switching back to a real top-up', async () => {
  const user = userEvent.setup()
  const biller = openGameTopup()

  await user.selectOptions(biller, 'Google Play Redeem Code')
  await user.selectOptions(biller, 'BGMI (Battlegrounds Mobile India - UC)')

  expect(screen.getByText(/Player UID \/ Character ID/i)).toBeInTheDocument()
})

it('keeps the mobile number field, which is not a game UID', async () => {
  const user = userEvent.setup()
  render(<BillPaymentModal isOpen onClose={() => {}} initialCategory="recharge" />)

  expect(screen.getByText(/Mobile Number/i)).toBeInTheDocument()
})
