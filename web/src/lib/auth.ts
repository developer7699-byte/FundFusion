import { createContext, useContext } from 'react'

export type SessionUser = {
  id: string
  email: string
  displayName: string
  roles: string[]
  status: string
  // Null until the authenticator is enrolled (PRD §9.1 money gate).
  mfaEnrolledAt?: string | null
}

export type AuthContextValue = {
  user: SessionUser | null
  loading: boolean
  // Engine auth is two-step (PRD §9.1): request a code, then verify it.
  login: (email: string, password: string) => Promise<void>
  verifyLogin: (email: string, code: string) => Promise<SessionUser>
  register: (payload: { email: string; password: string; displayName: string }) => Promise<void>
  verifyRegister: (email: string, code: string) => Promise<SessionUser>
  // Authenticator enrolment (the money gate). beginMfa returns the shared
  // secret, shown once; confirmMfa verifies a code and reloads the user.
  beginMfa: () => Promise<string>
  confirmMfa: (code: string) => Promise<SessionUser>
  logout: () => Promise<void>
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
