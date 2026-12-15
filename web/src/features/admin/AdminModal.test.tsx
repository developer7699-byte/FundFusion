import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { AdminModal } from './AdminModal'

afterEach(cleanup)

/** A modal whose field is controlled by its parent — which is how every
 *  admin modal on these screens is written. */
function Host({ onClose = () => {} }: { onClose?: () => void }) {
  const [reason, setReason] = useState('')
  return (
    <AdminModal open onClose={onClose} title="Void this card">
      <label htmlFor="reason">Reason</label>
      <textarea id="reason" value={reason} onChange={(e) => setReason(e.target.value)} />
    </AdminModal>
  )
}

it('keeps focus in a field while the parent re-renders on every keystroke', async () => {
  render(<Host />)

  const field = screen.getByLabelText('Reason') as HTMLTextAreaElement
  await userEvent.type(field, 'double sold')

  expect(field.value).toBe('double sold')
  expect(field).toHaveFocus()
})

// The handler is re-created on every parent render, as an inline arrow or a
// plain function declaration both are. That must not be what decides whether
// the dialog grabs focus back.
it('does not take focus back when only the close handler identity changed', async () => {
  const { rerender } = render(<Host onClose={() => {}} />)
  const field = screen.getByLabelText('Reason') as HTMLTextAreaElement
  field.focus()

  rerender(<Host onClose={() => {}} />)

  expect(field).toHaveFocus()
})

it('closes on Escape', async () => {
  const onClose = vi.fn()
  render(<Host onClose={onClose} />)

  await userEvent.keyboard('{Escape}')

  expect(onClose).toHaveBeenCalled()
})
