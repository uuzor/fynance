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
  SESSION_KEY,
  createDefaultOnboarding,
  hashPassword,
  loadAccounts,
  loadOnboarding,
  loadSessionUserId,
  saveAccounts,
  saveOnboarding,
  saveSessionUserId,
  validateSignUp,
  type Account,
  type OnboardingState,
  type StoredAccount,
} from '@/lib/account'

export type SignUpResult =
  | { ok: true }
  | { ok: false; field: 'name' | 'email' | 'password' | 'form'; error: string }

export type SignInResult = { ok: true; onboardingComplete: boolean } | { ok: false; error: string }

interface AuthContextValue {
  ready: boolean
  user: Account | null
  onboarding: OnboardingState | null
  signUp: (input: { name: string; email: string; password: string }) => Promise<SignUpResult>
  signIn: (input: { email: string; password: string }) => Promise<SignInResult>
  signOut: () => void
  updateOnboarding: (
    patch: Partial<OnboardingState> | ((prev: OnboardingState) => OnboardingState),
  ) => void
  completeOnboarding: () => void
}

const AuthContext = createContext<AuthContextValue | null>(null)

function toPublicAccount(account: StoredAccount): Account {
  return { id: account.id, name: account.name, email: account.email, createdAt: account.createdAt }
}

function newId() {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID()
  return `id-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false)
  const [user, setUser] = useState<Account | null>(null)
  const [onboarding, setOnboarding] = useState<OnboardingState | null>(null)

  useEffect(() => {
    const accounts = loadAccounts()
    const sessionId = loadSessionUserId()
    const found = sessionId ? accounts.find((a) => a.id === sessionId) : undefined

    if (found) {
      const progress = loadOnboarding(found.id)
      saveOnboarding(found.id, progress)
      setUser(toPublicAccount(found))
      setOnboarding(progress)
    } else if (sessionId) {
      saveSessionUserId(null)
    }
    setReady(true)

    const onStorage = (event: StorageEvent) => {
      if (event.key !== SESSION_KEY && event.key !== null) return
      const nextAccounts = loadAccounts()
      const nextId = loadSessionUserId()
      const next = nextId ? nextAccounts.find((a) => a.id === nextId) : undefined
      if (next) {
        setUser(toPublicAccount(next))
        setOnboarding(loadOnboarding(next.id))
      } else {
        setUser(null)
        setOnboarding(null)
      }
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  const signUp = useCallback(
    async (input: { name: string; email: string; password: string }): Promise<SignUpResult> => {
      const clean = { name: input.name.trim(), email: input.email.trim().toLowerCase(), password: input.password }
      const errors = validateSignUp(clean)
      if (errors.name) return { ok: false, field: 'name', error: errors.name }
      if (errors.email) return { ok: false, field: 'email', error: errors.email }
      if (errors.password) return { ok: false, field: 'password', error: errors.password }

      const accounts = loadAccounts()
      if (accounts.some((a) => a.email.toLowerCase() === clean.email)) {
        return { ok: false, field: 'email', error: 'An account already uses this email. Sign in instead.' }
      }

      const record: StoredAccount = {
        id: newId(),
        name: clean.name,
        email: clean.email,
        passwordHash: await hashPassword(clean.password),
        createdAt: new Date().toISOString(),
      }
      saveAccounts([...accounts, record])
      saveSessionUserId(record.id)
      const progress = createDefaultOnboarding()
      saveOnboarding(record.id, progress)
      setUser(toPublicAccount(record))
      setOnboarding(progress)
      return { ok: true }
    },
    [],
  )

  const signIn = useCallback(
    async (input: { email: string; password: string }): Promise<SignInResult> => {
      const email = input.email.trim().toLowerCase()
      const accounts = loadAccounts()
      const record = accounts.find((a) => a.email.toLowerCase() === email)
      if (!record) return { ok: false, error: 'Email or password is incorrect.' }
      const passwordHash = await hashPassword(input.password)
      if (passwordHash !== record.passwordHash) return { ok: false, error: 'Email or password is incorrect.' }

      const progress = loadOnboarding(record.id)
      saveOnboarding(record.id, progress)
      saveSessionUserId(record.id)
      setUser(toPublicAccount(record))
      setOnboarding(progress)
      return { ok: true, onboardingComplete: Boolean(progress.completedAt) }
    },
    [],
  )

  const signOut = useCallback(() => {
    saveSessionUserId(null)
    setUser(null)
    setOnboarding(null)
  }, [])

  const updateOnboarding = useCallback<AuthContextValue['updateOnboarding']>(
    (patch) => {
      if (!user) return
      setOnboarding((prev) => {
        if (!prev) return prev
        const next = typeof patch === 'function' ? patch(prev) : { ...prev, ...patch }
        if (next === prev) return prev
        saveOnboarding(user.id, next)
        return next
      })
    },
    [user],
  )

  const completeOnboarding = useCallback(() => {
    if (!user) return
    setOnboarding((prev) => {
      if (!prev) return prev
      const next = { ...prev, completedAt: prev.completedAt ?? new Date().toISOString() }
      saveOnboarding(user.id, next)
      return next
    })
  }, [user])

  const value = useMemo<AuthContextValue>(
    () => ({ ready, user, onboarding, signUp, signIn, signOut, updateOnboarding, completeOnboarding }),
    [ready, user, onboarding, signUp, signIn, signOut, updateOnboarding, completeOnboarding],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const context = useContext(AuthContext)
  if (!context) throw new Error('useAuth must be used inside AuthProvider')
  return context
}
