'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowRight, Loader2, UserPlus, TriangleAlert } from 'lucide-react'
import { ApiError } from '@/lib/api'
import { useAuth } from '@/lib/auth-context'

export function SignupView() {
  const { session, signup, refresh, isMock } = useAuth()
  const router = useRouter()
  const [name, setName] = useState('')
  const [companyName, setCompanyName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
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
      await signup({ name, companyName, email, password })
      router.replace('/onboarding')
    } catch (cause) {
      setError(
        cause instanceof ApiError
          ? cause.message
          : 'Could not create your account. Check the API is running and try again.',
      )
      if (cause instanceof ApiError && cause.status === 0) void refresh()
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <main className="flex min-h-dvh items-center justify-center bg-void px-4 py-10">
      <div className="w-full max-w-[440px]">
        <div className="mb-6 flex items-center gap-3">
          <span className="num flex size-[42px] items-center justify-center rounded-[12px] bg-bone text-2xs font-semibold tracking-[-0.02em] text-ink">
            J
          </span>
          <div className="leading-tight">
            <p className="text-lg font-medium tracking-[-0.02em] text-snow">JobOS</p>
            <p className="text-2xs text-steel">Money inbox for the office</p>
          </div>
        </div>

        <form onSubmit={(event) => void submit(event)} className="surface rounded-[16px] p-6">
          <div className="flex items-center gap-2">
            <UserPlus className="size-4 text-fog" aria-hidden />
            <h1 className="text-lg font-medium tracking-[-0.02em] text-snow">Create your workspace</h1>
          </div>
          <p className="mt-1 text-sm leading-snug text-fog">
            Start with your company name. You can invite the crew and connect Jobber,
            QuickBooks and WhatsApp next — every step can be skipped and finished later.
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
            Your name
            <input
              type="text"
              autoComplete="name"
              required
              maxLength={120}
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Gabe Mercer"
              className="mt-1.5 block h-[40px] w-full rounded-[10px] border border-line-strong bg-soft px-3 text-sm text-snow outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            />
          </label>

          <label className="mt-3.5 block text-2xs text-fog">
            Company name
            <input
              type="text"
              autoComplete="organization"
              required
              maxLength={120}
              value={companyName}
              onChange={(event) => setCompanyName(event.target.value)}
              placeholder="G&M Outdoor"
              className="mt-1.5 block h-[40px] w-full rounded-[10px] border border-line-strong bg-soft px-3 text-sm text-snow outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            />
          </label>

          <label className="mt-3.5 block text-2xs text-fog">
            Work email
            <input
              type="email"
              autoComplete="username"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="you@company.com"
              className="mt-1.5 block h-[40px] w-full rounded-[10px] border border-line-strong bg-soft px-3 text-sm text-snow outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            />
          </label>

          <label className="mt-3.5 block text-2xs text-fog">
            Password
            <input
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              maxLength={128}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="At least 8 characters"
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
            {submitting ? 'Creating workspace…' : 'Create workspace'}
          </button>

          <p className="mt-4 text-center text-2xs text-fog">
            Already have an account?{' '}
            <Link href="/login" className="text-arc underline-offset-2 hover:underline">
              Sign in
            </Link>
          </p>
        </form>
      </div>
    </main>
  )
}
