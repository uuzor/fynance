'use client'

import Link from 'next/link'
import { usd } from '@/lib/data'
import { ledgerFor, toJob } from '@/lib/adapters/jobs'
import { cn } from '@/lib/utils'
import { Avatar, SourceChip } from '../atoms'
import { SectionTitle } from '../page-header'
import type { TodayTab } from './today-tabs'
import { TodayJobCard } from './today-job-card'
import { SyncStrip } from './sync-sheet'
import { useToday } from './today-store'

function minutesLabel(mins: number) {
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return h > 0 ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`
}

function timeLabel(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  })
    .format(date)
    .replace(' ', '')
    .toLowerCase()
}

function visitTone(startAt: string, endAt: string | null, captures: number) {
  if (!endAt) return new Date(startAt).getTime() > Date.now() ? ('next' as const) : ('live' as const)
  return captures > 0 ? ('ok' as const) : ('warn' as const)
}

export function TodayView({ onOpenTab }: { onOpenTab?: (tab: TodayTab) => void }) {
  const { data, loading, error } = useToday()

  if (!data) {
    return (
      <div className="space-y-4 lg:space-y-6">
        <SyncStrip />
        <p className="text-base text-fog">{error ?? (loading ? 'Loading today…' : 'Nothing loaded yet.')}</p>
      </div>
    )
  }

  const alertsByJob = new Map<string, string[]>()
  for (const alert of data.alerts) {
    if (!alert.jobId) continue
    const list = alertsByJob.get(alert.jobId) ?? []
    list.push(alert.title)
    alertsByJob.set(alert.jobId, list)
  }

  const rows = data.jobs.map((row) => {
    const base = toJob(row)
    const alerts = alertsByJob.get(row.id) ?? []
    const job = alerts.length > 0 ? { ...base, flags: [...new Set([...base.flags, ...alerts])] } : base
    return { job, ledger: { ...ledgerFor(job), job } }
  })
  const needs = rows.filter(
    (r) =>
      (alertsByJob.get(r.job.uuid ?? '') ?? []).length > 0 ||
      r.ledger.burning ||
      r.ledger.unknown > 0,
  )
  const onSite = data.onSite
  const visits = data.visits
  const atRisk = data.review.totalCents / 100
  const openCount = data.review.count

  return (
    <div className="space-y-4 lg:space-y-6">
      {/* Sync strip: one line on a phone, detail opens in a sheet */}
      <SyncStrip />

      {/* Needs attention */}
      <section aria-label="Jobs that need attention">
        <SectionTitle
          right={
            <Link href="/app/jobs" className="focus-ring rounded-[6px] text-fog hover:text-chalk">
              All jobs ▸
            </Link>
          }
        >
          {needs.length} jobs need attention
        </SectionTitle>
        <div className="space-y-3">
          {needs.map(({ job, ledger }) => (
            <TodayJobCard key={job.uuid ?? job.id} job={job} ledger={ledger} />
          ))}
          {needs.length === 0 ? (
            <p className="text-base text-fog">Nothing flagged. Labour is on pace everywhere and nothing is unplaced.</p>
          ) : null}
        </div>
      </section>

      {/* Floor */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2 lg:gap-6">
        <section aria-label="On site now">
          <SectionTitle right={<span className="num">as of {timeLabel(data.asOf)}</span>}>On site now</SectionTitle>
          <div className="surface overflow-hidden rounded-[16px]">
            {onSite.map((w) => (
              <div key={w.workerId} className="hair-b flex items-center gap-3 px-4 py-4 last:border-b-0">
                <Avatar initials={w.initials} className="size-[32px]" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-base text-snow">{w.name}</div>
                  <div className="truncate text-2xs text-fog">
                    on {w.jobReference} · {w.jobLabel} · since {timeLabel(w.since)}
                  </div>
                </div>
                <span className="num shrink-0 text-sm text-snow">{minutesLabel(w.minutes)}</span>
              </div>
            ))}
            {onSite.length === 0 ? (
              <p className="px-4 py-4 text-base text-fog">Nobody is clocked in right now.</p>
            ) : null}
          </div>
        </section>

        <section aria-label="Today's visits">
          <SectionTitle right={<span className="text-steel">from Jobber</span>}>Today’s visits</SectionTitle>
          <div className="surface overflow-hidden rounded-[16px]">
            {visits.map((v) => {
              const tone = visitTone(v.startAt, v.endAt, v.captures)
              const crew = v.crew.map((member) => member.name).join(', ')
              const label = !v.endAt
                ? tone === 'next'
                  ? `Starts ${v.startLabel}`
                  : 'Visit open'
                : `Visit closed ${timeLabel(v.endAt)}`
              const detail = !v.endAt
                ? tone === 'next'
                  ? `${crew || 'No crew'} assigned`
                  : `${v.crew.length} crew clocked in · ${v.startLabel}`
                : v.captures === 0
                  ? 'nothing captured'
                  : `${crew || 'Crew'} · ${v.durationLabel ?? 'closed'}`
              return (
                <Link
                  key={v.id}
                  href={`/app/jobs/${v.jobId}`}
                  className="hair-b focus-ring flex items-center gap-3 px-4 py-4 transition-colors last:border-b-0 hover:bg-soft-2"
                >
                  <span
                    className={cn(
                      'size-[9px] shrink-0 rounded-full',
                      tone === 'live' && 'bg-mint',
                      tone === 'ok' && 'bg-ash',
                      tone === 'warn' && 'bg-coral',
                      tone === 'next' && 'bg-steel',
                    )}
                    aria-hidden
                  />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-base text-snow">
                      {v.jobReference} · {v.jobLabel}
                    </div>
                    <div className="truncate text-2xs text-fog">
                      {label} · {detail}
                    </div>
                  </div>
                  <SourceChip kind="jobber" />
                </Link>
              )
            })}
            {visits.length === 0 ? (
              <p className="px-4 py-4 text-base text-fog">No visits on the books today.</p>
            ) : null}
          </div>
        </section>
      </div>

      {/* Closing */}
      <section aria-label="Closing today">
        <SectionTitle>Closing today</SectionTitle>
        <div className="surface grid grid-cols-1 gap-4 rounded-[16px] p-5 md:grid-cols-[minmax(0,1fr)_auto] md:items-center">
          <div>
            <p className="text-base leading-snug text-snow">Four steps, about five minutes.</p>
            <ol className="mt-2 grid grid-cols-1 gap-1 text-sm text-fog sm:grid-cols-2">
              <li>
                1 · Zero unmatched —{' '}
                {atRisk > 0 ? (
                  <span className="text-chalk">
                    {openCount} items · {usd(atRisk)} still open
                  </span>
                ) : (
                  <span className="text-mint">clear</span>
                )}
              </li>
              <li>2 · Receipts chased or written off</li>
              <li>3 · Extras flagged for billing</li>
              <li>4 · One explicit QuickBooks batch</li>
            </ol>
          </div>
          <button type="button" onClick={() => onOpenTab?.('close-day')} className="btn-bone">
            Open Close the day
          </button>
        </div>
      </section>
    </div>
  )
}
