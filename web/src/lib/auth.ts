import { createContext, useContext } from 'react'

export type SessionUser = {
  id: string
  email: string
  displayName: string
  roles: string[]
  status: string
}

export type AuthContextValue = {
  user: SessionUser | null
  loading: boolean
  // Engine auth is two-step (PRD §9.1): request a code, then verify it.
  login: (email: string, password: string) => Promise<void>
  verifyLogin: (email: string, code: string) => Promise<SessionUser>
  register: (payload: { email: string; password: string; displayName: string }) => Promise<void>
  verifyRegister: (email: string, code: string) => Promise<SessionUser>
  logout: () => Promise<void>
}

export const AuthContext = createContext<AuthContextValue | null>(null)

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}
