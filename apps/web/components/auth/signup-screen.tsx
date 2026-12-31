'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useState, type FormEvent } from 'react'
import { ArrowRight, Mail, User } from 'lucide-react'
import { EMAIL_PATTERN } from '@/lib/account'
import { AuthShell } from './auth-shell'
import { useAuth } from './auth-provider'
import { AuthLoading } from './guards'
import { FormError, PasswordField, Spinner, TextField } from './field'

type FieldKey = 'name' | 'email' | 'password'
type Errors = Partial<Record<FieldKey, string>> & { form?: string }

export function SignupScreen() {
  const { ready, user, onboarding, signUp } = useAuth()
  const router = useRouter()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [errors, setErrors] = useState<Errors>({})
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    if (ready && user) router.replace(onboarding?.completedAt ? '/app' : '/onboarding')
  }, [ready, user, onboarding, router])

  if (!ready || user) return <AuthLoading label="Checking your session…" />

  function clearError(key: FieldKey) {
    if (errors[key] || errors.form) setErrors((prev) => ({ ...prev, [key]: undefined, form: undefined }))
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting) return
    const next: Errors = {}
    if (name.trim().length < 2) next.name = 'Enter your name.'
    if (!EMAIL_PATTERN.test(email.trim())) next.email = 'Enter your email.'
    if (password.length < 8) next.password = 'Use at least 8 characters.'
    setErrors(next)
    if (next.name || next.email || next.password) return

    setSubmitting(true)
    const result = await signUp({ name, email, password })
    if (!result.ok) {
      setSubmitting(false)
      if (result.field === 'form') setErrors({ form: result.error })
      else setErrors({ [result.field]: result.error })
      return
    }
    router.replace('/onboarding')
  }

  return (
    <AuthShell
      image="/onboarding/signup.png"
      imageAlt="A fresh notebook, keys and a coffee cup on a pickup tailgate at sunrise"
    >
      <div>
        <h1 className="font-display text-[28px] leading-[1.15] font-normal tracking-[-0.03em] text-balance text-snow sm:text-[34px]">
          Create your account
        </h1>
        <p className="mx-auto mt-2.5 max-w-[30ch] text-sm leading-relaxed text-fog sm:text-base">
          Set up your office in a few minutes.
        </p>
      </div>

      <form onSubmit={handleSubmit} noValidate className="mt-6 flex flex-col gap-3 text-left">
        <TextField
          id="signup-name"
          name="name"
          label="Name"
          placeholder="Pat Reyes"
          autoComplete="name"
          icon={User}
          value={name}
          onChange={(event) => {
            setName(event.target.value)
            clearError('name')
          }}
          error={errors.name}
        />
        <TextField
          id="signup-email"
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
            clearError('email')
          }}
          error={errors.email}
        />
        <PasswordField
          id="signup-password"
          name="password"
          label="Password"
          placeholder="At least 8 characters"
          autoComplete="new-password"
          value={password}
          onChange={(event) => {
            setPassword(event.target.value)
            clearError('password')
          }}
          error={errors.password}
        />

        <FormError>{errors.form}</FormError>

        <button type="submit" disabled={submitting} className="btn-bone mt-1 h-[46px] w-full gap-2 text-sm font-medium">
          {submitting ? (
            <>
              <Spinner />
              Creating your account…
            </>
          ) : (
            <>
              Create account
              <ArrowRight className="size-4" aria-hidden />
            </>
          )}
        </button>
      </form>

      <p className="mt-5 text-sm text-fog">
        Already have an account?{' '}
        <Link href="/login" className="focus-ring rounded-[4px] text-arc underline-offset-4 hover:underline">
          Sign in
        </Link>
      </p>
    </AuthShell>
  )
}
