'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useState, type FormEvent } from 'react'
import { ArrowRight, Mail } from 'lucide-react'
import { EMAIL_PATTERN } from '@/lib/account'
import { AuthShell } from './auth-shell'
import { useAuth } from './auth-provider'
import { AuthLoading } from './guards'
import { FormError, PasswordField, Spinner, TextField } from './field'

type Errors = { email?: string; password?: string; form?: string }

function safeNextPath() {
  if (typeof window === 'undefined') return null
  const next = new URLSearchParams(window.location.search).get('next')
  return next && next.startsWith('/app') && !next.startsWith('//') ? next : null
}

export function LoginScreen() {
  const { ready, user, onboarding, signIn } = useAuth()
  const router = useRouter()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [errors, setErrors] = useState<Errors>({})
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (!ready || !user) return
    router.replace(onboarding?.completedAt ? (safeNextPath() ?? '/app') : '/onboarding')
  }, [ready, user, onboarding, router])

  if (!ready || user) return <AuthLoading label="Checking your session…" />

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting) return
    const next: Errors = {}
    if (!EMAIL_PATTERN.test(email.trim())) next.email = 'Enter your email.'
    if (password.length === 0) next.password = 'Enter your password.'
    setErrors(next)
    if (next.email || next.password) return

    setSubmitting(true)
    const result = await signIn({ email, password })
    if (!result.ok) {
      setSubmitting(false)
      setErrors({ form: result.error })
      return
    }
    router.replace(result.onboardingComplete ? (safeNextPath() ?? '/app') : '/onboarding')
  }

  return (
    <AuthShell
      image="/onboarding/login.png"
      imageAlt="A phone showing chat messages beside coffee, work orders and van keys on an office desk"
    >
      <div>
        <h1 className="font-display text-[28px] leading-[1.15] font-normal tracking-[-0.03em] text-balance text-snow sm:text-[34px]">
          Sign in
        </h1>
        <p className="mx-auto mt-2.5 max-w-[30ch] text-sm leading-relaxed text-fog sm:text-base">
          Welcome back to your office.
        </p>
      </div>

      <form onSubmit={handleSubmit} noValidate className="mt-6 flex flex-col gap-3 text-left">
        <TextField
          id="login-email"
          name="email"
          type="email"
          label="Email"
          placeholder="you@company.com"
          autoComplete="email"
          inputMode="email"
          icon={Mail}
          value={email}
          onChange={(event) => {
            setEmail(event.target.value)
            if (errors.email || errors.form) setErrors((prev) => ({ ...prev, email: undefined, form: undefined }))
          }}
          error={errors.email}
        />
        <PasswordField
          id="login-password"
          name="password"
          label="Password"
          placeholder="Your password"
          autoComplete="current-password"
          value={password}
          onChange={(event) => {
            setPassword(event.target.value)
            if (errors.password || errors.form) setErrors((prev) => ({ ...prev, password: undefined, form: undefined }))
          }}
          error={errors.password}
        />

        <FormError>{errors.form}</FormError>

        <button type="submit" disabled={submitting} className="btn-bone mt-1 h-[46px] w-full gap-2 text-sm font-medium">
          {submitting ? (
            <>
              <Spinner />
              Signing in…
            </>
          ) : (
            <>
              Sign in
              <ArrowRight className="size-4" aria-hidden />
            </>
          )}
        </button>
      </form>

      <p className="mt-4 text-sm text-fog">
        <Link href="/forgot-password" className="focus-ring rounded-[4px] text-arc underline-offset-4 hover:underline">
          Forgot your password?
        </Link>
      </p>

      <p className="mt-5 text-sm text-fog">
        New to JobOS?{' '}
        <Link href="/signup" className="focus-ring rounded-[4px] text-arc underline-offset-4 hover:underline">
          Create an account
        </Link>
      </p>
    </AuthShell>
  )
}
