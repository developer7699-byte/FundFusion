import { beforeEach, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import { ForgotPasswordPage, VerifyOtpPage } from './pages'
import { AuthContext, type AuthContextValue } from '@/lib/auth'
import { ThemeProvider } from '@/lib/theme'

vi.mock('@/lib/api', () => ({ api: vi.fn() }))

const navigate = vi.fn()
let mockLocation: { state: unknown } = { state: null }
vi.mock('react-router-dom', async () => ({
  ...(await vi.importActual<typeof import('react-router-dom')>('react-router-dom')),
  useNavigate: () => navigate,
  useLocation: () => mockLocation,
}))

const requestPasswordReset = vi.fn()
const resetPassword = vi.fn()
const resendOtp = vi.fn()

function renderPage(node: React.ReactNode) {
  const auth = {
    requestPasswordReset,
    resetPassword,
    resendOtp,
    verifyLogin: vi.fn(),
    verifyRegister: vi.fn(),
  } as unknown as AuthContextValue
  return render(
    <MemoryRouter>
      <ThemeProvider>
        <AuthContext.Provider value={auth}>{node}</AuthContext.Provider>
      </ThemeProvider>
    </MemoryRouter>,
  )
}

async function typeOtp(u: ReturnType<typeof userEvent.setup>, code: string) {
  const first = screen.getByLabelText('OTP code digit 1')
  first.focus()
  await u.paste(code)
}

beforeEach(() => {
  vi.clearAllMocks()
  mockLocation = { state: null }
  requestPasswordReset.mockResolvedValue(undefined)
  resetPassword.mockResolvedValue(undefined)
})

it('asks for a code, then sends the person to the OTP step in reset mode', async () => {
  const u = userEvent.setup()
  renderPage(<ForgotPasswordPage />)

  await u.type(screen.getByPlaceholderText('Email address'), 'person@example.test')
  await u.click(screen.getByRole('button', { name: /Send reset code/ }))

  expect(requestPasswordReset).toHaveBeenCalledWith('person@example.test')
  expect(navigate).toHaveBeenCalledWith('/verify-otp', {
    state: { email: 'person@example.test', mode: 'reset' },
  })
})

/** A Google account has no password to reset; the server says so plainly. */
it('shows the Google refusal instead of moving on', async () => {
  const u = userEvent.setup()
  requestPasswordReset.mockRejectedValue(
    new Error('That account signs in with Google. Use the Google button.'),
  )
  renderPage(<ForgotPasswordPage />)

  await u.type(screen.getByPlaceholderText('Email address'), 'google@example.test')
  await u.click(screen.getByRole('button', { name: /Send reset code/ }))

  expect(await screen.findByText(/signs in with Google/)).toBeInTheDocument()
  expect(navigate).not.toHaveBeenCalled()
})

it('takes the code and the new password together, then returns to sign in', async () => {
  const u = userEvent.setup()
  mockLocation = { state: { email: 'person@example.test', mode: 'reset' } }
  renderPage(<VerifyOtpPage />)

  await typeOtp(u, '246810')
  await u.type(
    screen.getByPlaceholderText('New password (at least 8 characters)'),
    'Example!Pass2',
  )
  await u.click(screen.getByRole('button', { name: /Reset password/ }))

  expect(resetPassword).toHaveBeenCalledWith(
    'person@example.test',
    '246810',
    'Example!Pass2',
  )
  // No session comes back from a reset, so the new password signs in fresh.
  expect(navigate).toHaveBeenCalledWith('/login', { replace: true })
})

it('will not submit a reset until the new password is long enough', async () => {
  const u = userEvent.setup()
  mockLocation = { state: { email: 'person@example.test', mode: 'reset' } }
  renderPage(<VerifyOtpPage />)

  await typeOtp(u, '246810')
  await u.type(
    screen.getByPlaceholderText('New password (at least 8 characters)'),
    'short',
  )

  expect(screen.getByRole('button', { name: /Reset password/ })).toBeDisabled()
})

/** The sign-in screen must not grow a password box by accident. */
it('asks for no password in the sign-in flow', async () => {
  mockLocation = { state: { email: 'person@example.test', mode: 'login' } }
  renderPage(<VerifyOtpPage />)

  expect(
    screen.queryByPlaceholderText('New password (at least 8 characters)'),
  ).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: /Verify & Continue/ })).toBeInTheDocument()
})
