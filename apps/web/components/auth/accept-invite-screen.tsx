'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useState, type FormEvent } from 'react'
import { ArrowRight, Mail, User } from 'lucide-react'
import { ApiError, acceptInvite } from '@/lib/api'
import { AuthShell } from './auth-shell'
import { FormError, PasswordField, Spinner, TextField } from './field'

export function AcceptInviteScreen() {
  const router = useRouter()
  const [token, setToken] = useState('')
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)

  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get('token')?.trim() ?? ''
    setToken(value)
    if (!value) setError('This invite link is missing its token. Ask the owner for a new invite.')
  }, [])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting || !token) return
    setError(null)
    setSubmitting(true)
    try {
      await acceptInvite({
        token,
        name: name.trim() || undefined,
        password,
      })
      router.replace('/app')
      router.refresh()
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'Could not accept this invite.')
      setSubmitting(false)
    }
  }

  return (
    <AuthShell
      image="/onboarding/signup.png"
      imageAlt="A fresh notebook, keys and a coffee cup on a pickup tailgate at sunrise"
    >
      <div>
        <h1 className="font-display text-[28px] leading-[1.15] font-normal tracking-[-0.03em] text-balance text-snow sm:text-[34px]">
          Join your team
        </h1>
        <p className="mx-auto mt-2.5 max-w-[34ch] text-sm leading-relaxed text-fog sm:text-base">
          Use the email that received the invite. A new account needs a name and password.
        </p>
      </div>

      <form onSubmit={submit} noValidate className="mt-6 flex flex-col gap-3 text-left">
        <TextField
          id="invite-name"
          name="name"
          label="Name"
          placeholder="Pat Reyes"
          autoComplete="name"
          icon={User}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <div className="rounded-[11px] bg-soft px-3.5 py-3 text-2xs leading-relaxed text-fog">
          <span className="inline-flex items-center gap-1.5 text-chalk">
            <Mail className="size-3.5" aria-hidden />
            Sign in with the invited email
          </span>
          <br />
          If you already have a JobOS account, enter that account’s current password.
        </div>
        <PasswordField
          id="invite-password"
          name="password"
          label="Password"
          placeholder="At least 8 characters"
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
        <FormError>{error}</FormError>
        <button
          type="submit"
          disabled={submitting || !token}
          className="btn-bone mt-1 h-[46px] w-full gap-2 text-sm font-medium disabled:opacity-60"
        >
          {submitting ? (
            <>
              <Spinner />
              Accepting invite…
            </>
          ) : (
            <>
              Accept invite
              <ArrowRight className="size-4" aria-hidden />
            </>
          )}
        </button>
      </form>

      <p className="mt-5 text-sm text-fog">
        Already signed in?{' '}
        <Link href="/app" className="focus-ring rounded-[4px] text-arc underline-offset-4 hover:underline">
          Open JobOS
        </Link>
      </p>
    </AuthShell>
  )
}
