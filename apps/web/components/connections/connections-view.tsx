'use client'

import { useEffect, useState } from 'react'
import { Check, Loader2, Minus, Plug, TriangleAlert } from 'lucide-react'
import { ApiError, authorizeJobber, authorizeQuickBooks } from '@/lib/api'
import { useAuth } from '@/lib/auth-context'
import { useReadData } from '@/lib/read-data'
import { timeLabel } from '@/lib/adapters/common'
import { cn } from '@/lib/utils'
import { PageHeader } from '@/components/page-header'
import { Eyebrow } from '@/components/atoms'

type OAuthProvider = 'jobber' | 'quickbooks'

export function ConnectionsView() {
  const { connections, updatedAt, loading, error, source } = useReadData()
  const { session, isMock } = useAuth()
  const [busy, setBusy] = useState<OAuthProvider | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const healthy = connections.filter((c) => c.status === 'Connected' || c.status === 'Configured').length
  const canConnect =
    !isMock && source === 'api' && (session?.activeOrg.role === 'owner' || session?.activeOrg.role === 'office')

  useEffect(() => {
    if (typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    const status = params.get('status')
    if (status === 'connected') setNotice('Provider connected.')
    else if (status === 'denied') setNotice('Connection was cancelled.')
    else if (status === 'error') setActionError('Connection failed. Check provider settings and try again.')
    if (status) window.history.replaceState(null, '', '/app/connections')
  }, [])

  async function connect(provider: OAuthProvider) {
    if (busy) return
    setBusy(provider)
    setActionError(null)
    setNotice(null)
    try {
      const result =
        provider === 'jobber'
          ? await authorizeJobber('/app/connections')
          : await authorizeQuickBooks('/app/connections')
      window.location.assign(result.url)
    } catch (cause) {
      setActionError(
        cause instanceof ApiError ? cause.message : `Could not start the ${provider} connection.`,
      )
      setBusy(null)
    }
  }

  return (
    <div className="mx-auto max-w-[1240px] pb-16">
      <PageHeader
        eyebrow="Plumbing"
        info="Jobber owns jobs, crew and scheduling. QuickBooks provides purchases and receives approved costs as one explicit batch. US SMS needs 10DLC registration and WhatsApp needs approved templates outside the 24-hour window — if registration is incomplete, nudges fail loudly."
        right={
          <div className="hair inline-flex h-[38px] items-center gap-2 rounded-[10px] px-3 text-2xs text-fog">
            <span
              className={cn('size-[8px] rounded-full', healthy > 0 ? 'pulse-dot bg-mint' : 'bg-steel')}
              aria-hidden
            />
            {healthy}/{connections.length} providers healthy
            {updatedAt ? ` · probes ran ${timeLabel(updatedAt)}` : loading ? ' · checking' : ''}
          </div>
        }
      />

      {error ? <p className="px-3 pb-3 text-sm text-coral sm:px-5">{error}</p> : null}
      {notice ? (
        <p role="status" className="mx-3 mb-3 rounded-[10px] border border-mint/40 bg-mint/[0.07] px-3 py-2.5 text-sm text-chalk sm:mx-5">
          {notice}
        </p>
      ) : null}
      {actionError ? (
        <p role="alert" className="mx-3 mb-3 flex items-center gap-2 rounded-[10px] border border-coral/40 bg-coral/[0.07] px-3 py-2.5 text-sm text-chalk sm:mx-5">
          <TriangleAlert className="size-4 shrink-0 text-coral" aria-hidden />
          {actionError}
        </p>
      ) : null}

      <div className="grid grid-cols-1 gap-4 px-3 sm:px-5 lg:grid-cols-2">
        {connections.map((c) => {
          const ok = c.status === 'Connected' || c.status === 'Configured'
          const provider: OAuthProvider | null =
            c.id === 'jobber' ? 'jobber' : c.id === 'qbo' ? 'quickbooks' : null
          return (
            <section key={c.id} className="surface rounded-[16px] p-6" aria-label={c.name}>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-xl font-[450] tracking-[-0.022em] text-snow">{c.name}</h2>
                  <p className="num mt-0.5 text-2xs text-steel">last sync {c.lastSync}</p>
                </div>
                <span
                  className={cn(
                    'inline-flex h-[24px] shrink-0 items-center gap-1.5 rounded-full px-2.5 text-2xs',
                    ok ? 'text-mint' : 'text-fog',
                  )}
                  style={{ boxShadow: `0 0 0 0.5px ${ok ? 'var(--mint-ring)' : 'var(--line-strong)'}` }}
                >
                  <span className={cn('size-[7px] rounded-full', ok ? 'bg-mint' : 'bg-steel')} aria-hidden />
                  {c.status}
                </span>
              </div>

              <p className="mt-2.5 text-sm leading-relaxed text-fog">{c.role}</p>

              <blockquote className="mt-3 border-l-2 border-line-strong pl-3 text-sm leading-relaxed text-chalk">
                {c.permission}
              </blockquote>

              <div className="hair-t mt-4 pt-3.5">
                <Eyebrow>Capability probes</Eyebrow>
                <ul className="mt-2.5 space-y-2.5">
                  {c.probes.map((p) => (
                    <li key={p.label} className="flex items-start gap-2.5 text-sm">
                      <span
                        className={cn(
                          'mt-[1px] inline-flex size-[20px] shrink-0 items-center justify-center rounded-full',
                          p.ok ? 'text-mint' : 'text-steel',
                        )}
                        style={{
                          boxShadow: p.ok ? '0 0 0 0.5px var(--mint-ring)' : '0 0 0 0.5px var(--line-strong)',
                        }}
                        aria-hidden
                      >
                        {p.ok ? <Check className="size-2.5" /> : <Minus className="size-2.5" />}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="text-chalk">{p.label}</span>
                        <span className="block text-2xs leading-snug text-fog">{p.result}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>

              {provider && canConnect ? (
                <div className="hair-t mt-4 flex flex-wrap items-center justify-between gap-2 pt-3.5">
                  <p className="text-2xs text-steel">
                    {ok ? 'Reconnect to refresh scopes or repair a broken token.' : 'Connect to start syncing.'}
                  </p>
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void connect(provider)}
                    className="btn-bone h-[36px] gap-2 px-3.5 text-sm disabled:opacity-60"
                  >
                    {busy === provider ? (
                      <Loader2 className="size-3.5 animate-spin" aria-hidden />
                    ) : (
                      <Plug className="size-3.5" aria-hidden />
                    )}
                    {ok ? 'Reconnect' : 'Connect'} {provider === 'jobber' ? 'Jobber' : 'QuickBooks'}
                  </button>
                </div>
              ) : null}
            </section>
          )
        })}
      </div>
    </div>
  )
}
