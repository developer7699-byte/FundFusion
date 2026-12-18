import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { CopyableId } from './CopyableId'

afterEach(cleanup)

const DISPLAY = 'ORD7K2M9XQPTB'
const UUID = '3f1a9c42-7b6e-4d51-9a08-2c5de7f4b113'

it('shows the display id and never the uuid', () => {
  render(<CopyableId displayId={DISPLAY} uuid={UUID} />)

  expect(screen.getByText(DISPLAY)).toBeTruthy()
  expect(screen.queryByText(UUID)).toBeNull()
})

it('copies the uuid, not the display id', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { clipboard: { writeText } })

  render(<CopyableId displayId={DISPLAY} uuid={UUID} />)
  await userEvent.click(screen.getByRole('button'))

  expect(writeText).toHaveBeenCalledWith(UUID)
  vi.unstubAllGlobals()
})

it('is operable from the keyboard', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined)
  vi.stubGlobal('navigator', { clipboard: { writeText } })

  render(<CopyableId displayId={DISPLAY} uuid={UUID} />)
  await userEvent.tab()
  await userEvent.keyboard('{Enter}')

  expect(writeText).toHaveBeenCalledWith(UUID)
  vi.unstubAllGlobals()
})

it('names the record in its accessible label, so the control is not just "copy"', () => {
  render(<CopyableId displayId={DISPLAY} uuid={UUID} />)

  expect(screen.getByRole('button').getAttribute('aria-label')).toContain(DISPLAY)
})
