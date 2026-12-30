'use client'

import Link from 'next/link'
import { useState, type FormEvent } from 'react'
import { ArrowRight, Mail } from 'lucide-react'
import { EMAIL_PATTERN } from '@/lib/account'
import { ApiError, requestPasswordReset } from '@/lib/api'
import { AuthShell } from './auth-shell'
import { Spinner, TextField } from './field'

export function ForgotPasswordScreen() {
  const [email, setEmail] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting) return
    if (!EMAIL_PATTERN.test(email.trim())) {
      setError('Enter the email on your account.')
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      await requestPasswordReset(email.trim())
      setSent(true)
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'Could not request a reset link.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <AuthShell image="/onboarding/signup.png" imageAlt="A fresh notebook, keys and a coffee cup on a pickup tailgate at sunrise">
      <div>
        <h1 className="font-display text-[28px] leading-[1.15] font-normal tracking-[-0.03em] text-balance text-snow sm:text-[34px]">
          Reset your password
        </h1>
        <p className="mx-auto mt-2.5 max-w-[34ch] text-sm leading-relaxed text-fog sm:text-base">
          We will log a single-use link for the account that matches this email.
        </p>
      </div>

      {sent ? (
        <div className="mt-6 rounded-[12px] bg-soft px-4 py-4 text-left text-sm leading-relaxed text-chalk">
          If an account exists for {email.trim()}, a reset link has been logged. Ask the office to send it while email delivery is being connected.
        </div>
      ) : (
        <form onSubmit={submit} noValidate className="mt-6 flex flex-col gap-3 text-left">
          <TextField
            id="forgot-email"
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
              setError(null)
            }}
            error={error ?? undefined}
          />
          <button type="submit" disabled={submitting} className="btn-bone mt-1 h-[46px] w-full gap-2 text-sm font-medium">
            {submitting ? (
              <>
                <Spinner />
                Sending…
              </>
            ) : (
              <>
                Send reset link
                <ArrowRight className="size-4" aria-hidden />
              </>
            )}
          </button>
        </form>
      )}

      <p className="mt-5 text-sm text-fog">
        <Link href="/login" className="focus-ring rounded-[4px] text-arc underline-offset-4 hover:underline">
          Back to sign in
        </Link>
      </p>
    </AuthShell>
  )
}
