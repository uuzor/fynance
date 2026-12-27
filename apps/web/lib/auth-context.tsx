'use client'

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import {
  ApiError,
  DATA_SOURCE,
  UNAUTHORIZED_EVENT,
  getAuthSession,
  login as loginRequest,
  logout as logoutRequest,
  signup as signupRequest,
  switchOrg as switchOrgRequest,
  type AuthSession,
  type SignupInput,
} from '@/lib/api'

const MOCK_SESSION: AuthSession = {
  sessionId: 'mock-session',
  user: {
    id: 'f1a2b3c4-0000-4000-8000-000000000101',
    email: 'priya@gmoutdoor.test',
    name: 'Priya Raman',
  },
  activeOrg: {
    id: 'f1a2b3c4-0000-4000-8000-000000000001',
    name: 'G&M Outdoor',
    role: 'owner',
  },
  orgs: [
    {
      id: 'f1a2b3c4-0000-4000-8000-000000000001',
      name: 'G&M Outdoor',
      role: 'owner',
    },
  ],
  onboardingCompleted: true,
  expiresAt: '2099-01-01T00:00:00.000Z',
  lastSeenAt: '2026-01-01T00:00:00.000Z',
}

interface AuthContextValue {
  session: AuthSession | null
  loading: boolean
  error: string | null
  isMock: boolean
  refresh: () => Promise<void>
  login: (email: string, password: string) => Promise<AuthSession>
  signup: (input: SignupInput) => Promise<AuthSession>
  logout: () => Promise<void>
  switchOrg: (orgId: string) => Promise<AuthSession>
}

const AuthContext = createContext<AuthContextValue | null>(null)

export function AuthProvider({ children }: { children: ReactNode }) {
  const isMock = DATA_SOURCE === 'mock'
  const [session, setSession] = useState<AuthSession | null>(isMock ? MOCK_SESSION : null)
  const [loading, setLoading] = useState(!isMock)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    if (isMock) {
      setSession(MOCK_SESSION)
      setLoading(false)
      return
    }
    setLoading(true)
    try {
      const next = await getAuthSession()
      setSession(next)
      setError(null)
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        setSession(null)
        setError(null)
      } else {
        setSession(null)
        setError(cause instanceof Error ? cause.message : 'Could not load your session.')
      }
    } finally {
      setLoading(false)
    }
  }, [isMock])

  useEffect(() => {
    void refresh()
  }, [refresh])

  useEffect(() => {
    if (isMock) return
    const onUnauthorized = () => {
      setSession(null)
      setError(null)
    }
    window.addEventListener(UNAUTHORIZED_EVENT, onUnauthorized)
    return () => window.removeEventListener(UNAUTHORIZED_EVENT, onUnauthorized)
  }, [isMock])

  const login = useCallback(async (email: string, password: string) => {
    const next = await loginRequest(email, password)
    setSession(next)
    setError(null)
    return next
  }, [])

  const signup = useCallback(async (input: SignupInput) => {
    const next = await signupRequest(input)
    setSession(next)
    setError(null)
    return next
  }, [])

  const logout = useCallback(async () => {
    if (isMock) return
    try {
      await logoutRequest()
    } finally {
      setSession(null)
      setError(null)
    }
  }, [isMock])

  const switchOrg = useCallback(async (orgId: string) => {
    const next = await switchOrgRequest(orgId)
    setSession(next)
    return next
  }, [])

  const value = useMemo<AuthContextValue>(
    () => ({ session, loading, error, isMock, refresh, login, signup, logout, switchOrg }),
    [session, loading, error, isMock, refresh, login, signup, logout, switchOrg],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth must be used inside AuthProvider')
  return context
}
