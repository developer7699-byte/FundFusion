import { createContext, useContext } from 'react'

export type SessionUser = {
  id: string
  email: string
  displayName: string
  roles: string[]
  status: string
  // Null until the authenticator is enrolled (PRD §9.1 money gate).
  mfaEnrolledAt?: string | null
  /**
   * Null until the email is verified — the other half of the §9.1 money
   * gate. `GET /v1/me` has always returned it (it spreads the row); this
   * type simply did not declare it, so a screen reading it did not compile
   * even though the value was there at runtime.
   */
  emailVerifiedAt?: string | null
}

/** The three flows that end at the one-time-code screen. */
export type OtpMode = 'login' | 'register' | 'reset'

export type AuthContextValue = {
  user: SessionUser | null
  loading: boolean
  // Engine auth is two-step (PRD §9.1): request a code, then verify it.
  login: (email: string, password: string) => Promise<void>
  verifyLogin: (email: string, code: string) => Promise<SessionUser>
  register: (payload: { email: string; password: string; displayName: string }) => Promise<void>
  /**
   * Google sign-in is one step, not two: Google already vouched for the
   * address, so no email code follows and this returns the signed-in user
   * directly. The authenticator still gates money.
   */
  signInWithGoogle: (idToken: string) => Promise<SessionUser>
  verifyRegister: (email: string, code: string) => Promise<SessionUser>
  /**
   * A fresh code for the verification already under way. The OTP screen
   * holds no password, so the server resends only against a challenge the
   * password step already opened.
   */
  resendOtp: (email: string, mode: OtpMode) => Promise<void>
  // Password reset is the same two steps as sign-in, with the new password
  // taking the place of the session at the end (questions round pwreset1).
  requestPasswordReset: (email: string) => Promise<void>
  resetPassword: (email: string, code: string, password: string) => Promise<void>
  // Authenticator enrolment (the money gate). beginMfa returns the shared
  // secret, shown once; confirmMfa verifies a code and reloads the user.
  beginMfa: () => Promise<string>
  confirmMfa: (code: string) => Promise<SessionUser>
  // Reload /auth/me (e.g. after opening a merchant desk grants the MERCHANT role).
  refreshUser: () => Promise<SessionUser>
  logout: () => Promise<void>
}

// The engine's roles (PRD §9.2): CUSTOMER | MERCHANT | SUPPORT | SUPER_ADMIN.
// It issues no 'ADMIN' role, so a gate must name these.
export const STAFF_ROLES = ['SUPPORT', 'SUPER_ADMIN']

// Whether a user may reach a surface gated on `allowed`. SUPER_ADMIN passes
// every gate; the admin surface also admits SUPPORT, mirroring the server's
// StaffGuard — the writes behind it are guarded separately by AdminGuard.
export function admits(user: SessionUser, allowed: string[]): boolean {
  return (
    allowed.some((role) => user.roles.includes(role)) ||
    user.roles.includes('SUPER_ADMIN')
  )
}

// Where a signed-in user lands, by role. SUPPORT shares the admin surface
// (reads only); everything non-merchant is a customer.
export function homeFor(user: SessionUser): string {
  if (user.roles.includes('SUPER_ADMIN') || user.roles.includes('SUPPORT'))
    return '/admin/dashboard'
  if (user.roles.includes('MERCHANT')) return '/merchant/dashboard'
  return '/customer/dashboard'
}

export const AuthContext = createContext<AuthContextValue | null>(null)

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}
