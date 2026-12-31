'use client'

import Link from 'next/link'
import { useState } from 'react'
import { ArrowUpRight, ChevronDown, Clock } from 'lucide-react'
import type { ApiAlert } from '@/lib/api'
import { timeAgo } from '@/lib/data'
import { minutesAgo } from '@/lib/adapters/common'
import { cn } from '@/lib/utils'
import { PageHeader, SectionTitle } from '../page-header'
import { useQueue } from '../queue-store'

type AlertTone = 'pace' | 'no_capture' | 'receipt' | 'extra'

const KIND_TONE: Record<AlertTone, string> = {
  pace: 'text-coral',
  no_capture: 'text-snow',
  receipt: 'text-arc',
  extra: 'text-chalk',
}

const ALERT_META: Record<
  ApiAlert['type'],
  { tone: AlertTone; label: string; action: string; href: (alert: ApiAlert) => string | undefined }
> = {
  unmatched_expense: {
    tone: 'no_capture',
    label: 'Needs a job',
    action: 'Match to a job',
    href: () => '/app',
  },
  missing_receipt: {
    tone: 'receipt',
    label: 'Receipt outstanding',
    action: 'Open workbench',
    href: () => '/app',
  },
  margin_deterioration: {
    tone: 'pace',
    label: 'Pace',
    action: 'Open job',
    href: (alert) => (alert.jobId ? `/app/jobs/${alert.jobId}` : '/app/jobs'),
  },
  unbilled_extra: {
    tone: 'extra',
    label: 'Extra to bill',
    action: 'Raise change order',
    href: () => '/app/today?tab=close-day',
  },
  duplicate: {
    tone: 'extra',
    label: 'Duplicate',
    action: 'Review duplicate',
    href: () => '/app',
  },
}

function alertJobLabel(alert: ApiAlert): string {
  return alert.jobNumber ?? alert.jobLabel ?? alert.jobId?.slice(0, 8) ?? 'No job'
}

export function NotificationsView() {
  const { alerts, state, snoozeNotification, pushToast } = useQueue()
  const [openEvidence, setOpenEvidence] = useState<string | null>(null)
  const open = alerts.filter((alert) => !state.snoozed.includes(alert.id))
  const snoozed = alerts.filter((alert) => state.snoozed.includes(alert.id))

  const snooze = (alert: ApiAlert) => {
    snoozeNotification(alert.id)
    pushToast('Snoozed for 1h')
  }

  return (
    <div className="mx-auto max-w-[1180px] pb-16">
      <PageHeader
        eyebrow="Exceptions"
        info="Four exception types only. Each carries a snooze or a fix — never a read-more. Quiet hours are 7pm–7am, with one reminder a day per worker."
        right={<span className="text-2xs text-steel">Quiet hours 7pm–7am</span>}
      />

      <div className="px-3 sm:px-5">
        {open.length === 0 ? (
          <div className="surface rounded-[16px] px-5 py-8 text-center">
            <p className="text-base text-snow">Nothing needs attention.</p>
            <p className="mt-1.5 text-sm text-fog">Every exception is snoozed or fixed.</p>
          </div>
        ) : null}

        {/* Two up on wide screens: whole queue visible without scrolling the page */}
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {open.map((n) => {
            const meta = ALERT_META[n.type]
            const jobRef = alertJobLabel(n)
            const href = meta.href(n)
            const evidenceOpen = openEvidence === n.id
            const evidenceId = `evidence-${n.id}`
            return (
              <article
                key={n.id}
                className="surface flex flex-col rounded-[14px] p-3.5 sm:p-4"
                aria-label={n.title}
              >
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  <span
                    className={cn(
                      'inline-flex h-[20px] items-center gap-1.5 rounded-[6px] bg-soft-2 px-2 text-2xs font-medium',
                      KIND_TONE[meta.tone],
                    )}
                    style={{ boxShadow: '0 0 0 0.5px var(--line-strong)' }}
                  >
                    <span className="size-[6px] rounded-full bg-current" aria-hidden />
                    {meta.label}
                  </span>
                  {n.jobId ? (
                    <Link
                      href={`/app/jobs/${n.jobId}`}
                      className="focus-ring num inline-flex items-center gap-1 rounded-[6px] text-xs text-arc hover:underline"
                    >
                      {jobRef}
                      <ArrowUpRight className="size-3" aria-hidden />
                    </Link>
                  ) : (
                    <span className="num inline-flex items-center gap-1 text-xs text-steel">{jobRef}</span>
                  )}
                  <span className="num ml-auto inline-flex items-center gap-1 text-2xs text-steel">
                    <Clock className="size-3" aria-hidden />
                    {timeAgo(minutesAgo(n.lastSeenAt))}
                  </span>
                </div>

                <h2 className="mt-2 text-lg leading-snug font-normal tracking-[-0.022em] text-balance text-snow">
                  {n.title}
                </h2>
                <p className="mt-1 max-w-[64ch] text-sm leading-relaxed text-fog">{n.detail.summary}</p>

                <div
                  id={evidenceId}
                  inert={!evidenceOpen}
                  aria-hidden={!evidenceOpen || undefined}
                  className={cn(
                    'grid transition-[grid-template-rows] duration-200 ease-out',
                    evidenceOpen ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]',
                  )}
                >
                  <div className="min-h-0 overflow-hidden">
                    <ul className="hair-t mt-3 space-y-1 pt-2.5">
                      {n.detail.evidence.map((e) => (
                        <li key={e} className="flex gap-2 text-xs leading-snug text-chalk">
                          <span aria-hidden className="mt-[5px] size-[4px] shrink-0 rounded-full bg-steel" />
                          <span>{e}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>

                <div className="mt-auto flex flex-wrap items-center gap-1.5 pt-3">
                  {href ? (
                    <Link href={href} className="btn-bone h-[36px] px-3.5 text-sm">
                      {meta.action}
                    </Link>
                  ) : (
                    <button
                      type="button"
                      className="btn-bone h-[36px] px-3.5 text-sm"
                      onClick={() => pushToast(`${meta.action} — done from here`)}
                    >
                      {meta.action}
                    </button>
                  )}
                  <button
                    type="button"
                    className="btn-ghost h-[36px] px-3 text-sm"
                    onClick={() => snooze(n)}
                  >
                    Snooze 1h
                  </button>
                  <button
                    type="button"
                    aria-expanded={evidenceOpen}
                    aria-controls={evidenceId}
                    onClick={() => setOpenEvidence(evidenceOpen ? null : n.id)}
                    className="focus-ring btn-quiet ml-auto gap-1 px-2 text-sm text-fog"
                  >
                    Evidence {n.detail.evidence.length}
                    <ChevronDown
                      className={cn('size-3.5 transition-transform duration-200', evidenceOpen && 'rotate-180')}
                      aria-hidden
                    />
                  </button>
                </div>
              </article>
            )
          })}
        </div>


        {snoozed.length > 0 ? (
          <section aria-label="Snoozed" className="pt-3">
            <SectionTitle>Snoozed</SectionTitle>
            <ul className="surface overflow-hidden rounded-[16px]">
              {snoozed.map((n) => (
                <li key={n.id} className="hair-b flex items-center gap-3 px-3.5 py-3 last:border-b-0">
                  <span className="num w-[52px] shrink-0 text-sm text-fog">{alertJobLabel(n)}</span>
                  <span className="min-w-0 flex-1 truncate text-sm text-fog">{n.title}</span>
                  <span className="num shrink-0 text-2xs text-steel">comes back in 1h</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </div>
  )
}
