'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowRight, Loader2, LockKeyhole, TriangleAlert } from 'lucide-react'
import { useAuth } from '@/lib/auth-context'
import { ApiError } from '@/lib/api'

const DEMO_ACCOUNTS = [
  { email: 'gabe@gmoutdoor.test', name: 'Gabe Mercer', role: 'Owner' },
  { email: 'priya@gmoutdoor.test', name: 'Priya Raman', role: 'Office' },
]

export function LoginView() {
  const { session, login, refresh, isMock } = useAuth()
  const router = useRouter()
  const [email, setEmail] = useState('gabe@gmoutdoor.test')
  const [password, setPassword] = useState('demo1234')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (isMock || !session) return
    router.replace(session.onboardingCompleted ? '/app' : '/onboarding')
  }, [isMock, router, session])

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting) return
    setSubmitting(true)
    setError(null)
    try {
      const next = await login(email, password)
      router.replace(next.onboardingCompleted ? '/app' : '/onboarding')
    } catch (cause) {
      setError(
        cause instanceof ApiError
          ? cause.message
          : 'Could not sign in. Check the API is running and try again.',
      )
      if (cause instanceof ApiError && cause.status === 0) void refresh()
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <main className="flex min-h-dvh items-center justify-center bg-void px-4 py-10">
      <div className="w-full max-w-[420px]">
        <div className="mb-6 flex items-center gap-3">
          <span className="num flex size-[42px] items-center justify-center rounded-[12px] bg-bone text-xs font-semibold tracking-[-0.02em] text-ink">
            G&amp;M
          </span>
          <div className="leading-tight">
            <p className="text-lg font-medium tracking-[-0.02em] text-snow">JobOS</p>
            <p className="text-2xs text-steel">Money inbox for the office</p>
          </div>
        </div>

        <form onSubmit={(event) => void submit(event)} className="surface rounded-[16px] p-6">
          <div className="flex items-center gap-2">
            <LockKeyhole className="size-4 text-fog" aria-hidden />
            <h1 className="text-lg font-medium tracking-[-0.02em] text-snow">Sign in</h1>
          </div>
          <p className="mt-1 text-sm leading-snug text-fog">
            Use your work email and password. Sessions are stored in an HttpOnly cookie.
          </p>

          {error ? (
            <div
              role="alert"
              className="mt-4 flex items-start gap-2 rounded-[10px] border border-coral/40 bg-coral/[0.07] px-3 py-2.5 text-sm text-chalk"
            >
              <TriangleAlert className="mt-0.5 size-4 shrink-0 text-coral" aria-hidden />
              <span>{error}</span>
            </div>
          ) : null}

          <label className="mt-5 block text-2xs text-fog">
            Email
            <input
              type="email"
              autoComplete="username"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className="mt-1.5 block h-[40px] w-full rounded-[10px] border border-line-strong bg-soft px-3 text-sm text-snow outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            />
          </label>

          <label className="mt-3.5 block text-2xs text-fog">
            Password
            <input
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="mt-1.5 block h-[40px] w-full rounded-[10px] border border-line-strong bg-soft px-3 text-sm text-snow outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            />
          </label>

          <button
            type="submit"
            disabled={submitting}
            className="btn-bone mt-5 h-[42px] w-full justify-center gap-2 text-sm disabled:opacity-60"
          >
            {submitting ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <ArrowRight className="size-4" aria-hidden />
            )}
            {submitting ? 'Signing in…' : 'Sign in'}
          </button>

          <p className="mt-4 text-center text-2xs text-fog">
            New to JobOS?{' '}
            <Link href="/signup" className="text-arc underline-offset-2 hover:underline">
              Create an account
            </Link>
          </p>

          <div className="mt-5 border-t border-line pt-4">
            <p className="text-2xs text-steel">Demo fixture accounts · password demo1234</p>
            <div className="mt-2 grid gap-1.5">
              {DEMO_ACCOUNTS.map((account) => (
                <button
                  key={account.email}
                  type="button"
                  onClick={() => {
                    setEmail(account.email)
                    setPassword('demo1234')
                    setError(null)
                  }}
                  className="flex items-center justify-between gap-3 rounded-[9px] border border-line px-3 py-2 text-left text-2xs text-fog transition-colors hover:bg-soft hover:text-snow"
                >
                  <span className="truncate">{account.email}</span>
                  <span className="shrink-0 text-steel">{account.role}</span>
                </button>
              ))}
            </div>
          </div>
        </form>
      </div>
    </main>
  )
}
