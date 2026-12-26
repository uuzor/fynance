'use client'

import { Check, Minus } from 'lucide-react'
import { useReadData } from '@/lib/read-data'
import { timeLabel } from '@/lib/adapters/common'
import { cn } from '@/lib/utils'
import { PageHeader } from '@/components/page-header'
import { Eyebrow } from '@/components/atoms'

export function ConnectionsView() {
  const { connections, updatedAt, loading, error } = useReadData()
  const healthy = connections.filter((c) => c.status === 'Connected' || c.status === 'Configured').length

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

      <div className="grid grid-cols-1 gap-4 px-3 sm:px-5 lg:grid-cols-2">
        {connections.map((c) => {
          const ok = c.status === 'Connected' || c.status === 'Configured'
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
            </section>
          )
        })}
      </div>
    </div>
  )
}
