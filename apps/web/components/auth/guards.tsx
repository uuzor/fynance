'use client'

import { useEffect, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { useAuth } from './auth-provider'

export function AuthLoading({ label = 'Opening your office…' }: { label?: string }) {
  return (
    <div className="paper-sheet flex min-h-dvh flex-col items-center justify-center gap-3 bg-void px-6 text-center">
      <span className="num flex size-[44px] animate-pulse items-center justify-center rounded-[12px] bg-bone text-sm font-semibold tracking-[-0.02em] text-ink">
        J
      </span>
      <p className="text-sm text-fog" role="status">
        {label}
      </p>
    </div>
  )
}

/** Protects the workbench: signed-in and finished onboarding, otherwise redirects. */
export function RequireOnboarded({ children }: { children: ReactNode }) {
  const { ready, user, onboarding } = useAuth()
  const router = useRouter()
  const complete = Boolean(onboarding?.completedAt)

  useEffect(() => {
    if (!ready) return
    if (!user) {
      const next = `${window.location.pathname}${window.location.search}`
      router.replace(`/login?next=${encodeURIComponent(next)}`)
    } else if (!complete) router.replace('/onboarding')
  }, [ready, user, complete, router])

  if (!ready) return <AuthLoading label="Checking your session…" />
  if (!user) return <AuthLoading label="Redirecting to sign in…" />
  if (!complete) return <AuthLoading label="Finishing your setup…" />
  return <>{children}</>
}

/** Protects onboarding: requires a session, sends finished offices to the workbench. */
export function RequireIncompleteOnboarding({ children }: { children: ReactNode }) {
  const { ready, user, onboarding } = useAuth()
  const router = useRouter()
  const complete = Boolean(onboarding?.completedAt)

  useEffect(() => {
    if (!ready) return
    if (!user) router.replace('/login')
    else if (complete) router.replace('/app')
  }, [ready, user, complete, router])

  if (!ready) return <AuthLoading label="Checking your session…" />
  if (!user) return <AuthLoading label="Redirecting to sign in…" />
  if (complete) return <AuthLoading label="Opening your workbench…" />
  return <>{children}</>
}
