'use client'

import { useEffect, type ReactNode } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { Loader2, RefreshCw, TriangleAlert } from 'lucide-react'
import { useAuth } from '@/lib/auth-context'

export function AuthGuard({ children }: { children: ReactNode }) {
  const { session, loading, error, isMock, refresh } = useAuth()
  const router = useRouter()
  const pathname = usePathname()

  useEffect(() => {
    if (isMock || loading) return
    if (!session) {
      if (!error) router.replace('/login')
      return
    }
    if (!session.onboardingCompleted) router.replace('/onboarding')
  }, [error, isMock, loading, pathname, router, session])

  if (isMock) return <>{children}</>

  if (loading) {
    return (
      <div className="flex h-dvh items-center justify-center bg-void text-fog">
        <Loader2 className="mr-2 size-4 animate-spin" aria-hidden />
        <span className="text-sm">Loading your session…</span>
      </div>
    )
  }

  if (!session) {
    if (error) {
      return (
        <div className="flex h-dvh items-center justify-center bg-void px-6">
          <div className="surface max-w-[420px] rounded-[16px] p-6 text-center">
            <TriangleAlert className="mx-auto size-5 text-coral" aria-hidden />
            <h1 className="mt-3 text-lg font-medium text-snow">Could not load your session</h1>
            <p className="mt-1 text-sm text-fog">{error}</p>
            <button
              type="button"
              onClick={() => void refresh()}
              className="btn-bone mt-4 gap-2 px-4"
            >
              <RefreshCw className="size-3.5" aria-hidden />
              Try again
            </button>
          </div>
        </div>
      )
    }
    return (
      <div className="flex h-dvh items-center justify-center bg-void text-fog">
        <Loader2 className="mr-2 size-4 animate-spin" aria-hidden />
        <span className="text-sm">Redirecting to sign in…</span>
      </div>
    )
  }

  if (!session.onboardingCompleted) {
    return (
      <div className="flex h-dvh items-center justify-center bg-void text-fog">
        <Loader2 className="mr-2 size-4 animate-spin" aria-hidden />
        <span className="text-sm">Finish setting up your workspace…</span>
      </div>
    )
  }

  return <>{children}</>
}
