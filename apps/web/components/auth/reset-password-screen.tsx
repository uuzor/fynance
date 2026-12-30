'use client'

import Link from 'next/link'
import { useEffect, useState, type FormEvent } from 'react'
import { ArrowRight, Check } from 'lucide-react'
import { ApiError, resetPassword } from '@/lib/api'
import { AuthShell } from './auth-shell'
import { FormError, PasswordField, Spinner } from './field'

export function ResetPasswordScreen() {
  const [token, setToken] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get('token')?.trim() ?? ''
    setToken(value)
    if (!value) setError('This reset link is missing its token. Request a new link.')
  }, [])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting || !token) return
    if (password.length < 8) {
      setError('Use at least 8 characters.')
      return
    }
    if (password !== confirm) {
      setError('The two passwords do not match.')
      return
    }
    setSubmitting(true)
    setError(null)
    try {
      await resetPassword(token, password)
      setDone(true)
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'Could not reset the password.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <AuthShell image="/onboarding/signup.png" imageAlt="A fresh notebook, keys and a coffee cup on a pickup tailgate at sunrise">
      <div>
        <h1 className="font-display text-[28px] leading-[1.15] font-normal tracking-[-0.03em] text-balance text-snow sm:text-[34px]">
          Set a new password
        </h1>
        <p className="mx-auto mt-2.5 max-w-[34ch] text-sm leading-relaxed text-fog sm:text-base">
          This also signs out other sessions on the account.
        </p>
      </div>

      {done ? (
        <div className="mt-6 rounded-[12px] bg-soft px-4 py-4 text-left text-sm leading-relaxed text-chalk">
          <p className="flex items-center gap-2 text-mint">
            <Check className="size-4" aria-hidden />
            Password updated
          </p>
          <p className="mt-1.5">Sign in with the new password.</p>
          <Link href="/login" className="mt-3 inline-flex items-center gap-1.5 text-arc hover:underline">
            Go to sign in
            <ArrowRight className="size-3.5" aria-hidden />
          </Link>
        </div>
      ) : (
        <form onSubmit={submit} noValidate className="mt-6 flex flex-col gap-3 text-left">
          <PasswordField
            id="reset-password"
            name="password"
            label="New password"
            placeholder="At least 8 characters"
            autoComplete="new-password"
            value={password}
            onChange={(event) => {
              setPassword(event.target.value)
              setError(null)
            }}
          />
          <PasswordField
            id="reset-confirm"
            name="confirm"
            label="Confirm password"
            placeholder="Type it again"
            autoComplete="new-password"
            value={confirm}
            onChange={(event) => {
              setConfirm(event.target.value)
              setError(null)
            }}
          />
          <FormError>{error}</FormError>
          <button type="submit" disabled={submitting || !token} className="btn-bone mt-1 h-[46px] w-full gap-2 text-sm font-medium">
            {submitting ? (
              <>
                <Spinner />
                Updating…
              </>
            ) : (
              <>
                Update password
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
