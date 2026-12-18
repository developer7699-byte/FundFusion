import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { VerifyOtpPage } from './pages'
import { AuthContext, type AuthContextValue } from '@/lib/auth'
import { ThemeProvider } from '@/lib/theme'

vi.mock('@/lib/api', () => ({ api: vi.fn() }))

const navigate = vi.fn()
vi.mock('react-router-dom', async () => ({
  ...(await vi.importActual<typeof import('react-router-dom')>('react-router-dom')),
  useNavigate: () => navigate,
  useLocation: () => ({ state: { email: 'person@example.test', mode: 'login' } }),
}))

const resendOtp = vi.fn()

/** The countdown is a chain of one-second timers, each scheduled by an effect. */
async function runOutTheCountdown() {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(30_000)
  })
}

function renderPage() {
  const auth = { resendOtp, verifyLogin: vi.fn(), verifyRegister: vi.fn() } as unknown as AuthContextValue
  return render(
    <MemoryRouter>
      <ThemeProvider>
        <AuthContext.Provider value={auth}>
          <VerifyOtpPage />
        </AuthContext.Provider>
      </ThemeProvider>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  resendOtp.mockReset().mockResolvedValue(undefined)
})

afterEach(() => {
  vi.useRealTimers()
})

/** A code was mailed on the way to this screen; the wait starts counting there. */
it('counts down before offering a resend', () => {
  renderPage()

  expect(screen.getByText('Resend in 30s')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Resend OTP' })).not.toBeInTheDocument()
})

it('offers the resend once the countdown runs out', async () => {
  renderPage()

  await runOutTheCountdown()

  expect(await screen.findByRole('button', { name: 'Resend OTP' })).toBeInTheDocument()
})

it('asks for a new code for the flow that is under way, then waits again', async () => {
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
  renderPage()
  await runOutTheCountdown()

  await user.click(await screen.findByRole('button', { name: 'Resend OTP' }))

  expect(resendOtp).toHaveBeenCalledWith('person@example.test', 'login')
  expect(await screen.findByText('A new code is on its way.')).toBeInTheDocument()
  await waitFor(() => expect(screen.getByText(/^Resend in \d+s$/)).toBeInTheDocument())
})

/** A rate-limited or refused resend must say so, not look like it worked. */
it('shows the refusal instead of claiming a code went out', async () => {
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
  resendOtp.mockRejectedValue(new Error('Too many requests'))
  renderPage()
  await runOutTheCountdown()

  await user.click(await screen.findByRole('button', { name: 'Resend OTP' }))

  expect(await screen.findByText('Too many requests')).toBeInTheDocument()
  expect(screen.queryByText('A new code is on its way.')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Resend OTP' })).toBeInTheDocument()
})
