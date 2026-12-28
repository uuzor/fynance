'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { ArrowUpRight, TriangleAlert, X } from 'lucide-react'
import { pct, timeAgo, usd } from '@/lib/data'
import { useJobs } from '@/lib/jobs-store'
import { cn } from '@/lib/utils'
import { useQueue } from '../queue-store'
import {
  AsOf,
  Avatar,
  BudgetRow,
  Eyebrow,
  JobberChip,
  MoneyBar,
  MoneyLegend,
  OpenInJobber,
  PaceBars,
  PaneHeader,
  SourceChip,
  EmptyState,
} from '../atoms'

function minutesLabel(mins: number) {
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return h > 0 ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`
}

export function ContextPane({
  jobId,
  className,
  embedded = false,
  onClose,
}: {
  jobId: string | null
  className?: string
  embedded?: boolean
  onClose?: () => void
}) {
  const { openCount } = useQueue()
  const { findJob, ledger: ledgerFor, ensureJob } = useJobs()
  const [sourcesOpen, setSourcesOpen] = useState(false)
  const job = jobId ? findJob(jobId) : undefined

  useEffect(() => {
    if (jobId) void ensureJob(jobId)
  }, [jobId, ensureJob])

  const closeButton = onClose ? (
    <button
      type="button"
      onClick={onClose}
      aria-label="Close job context"
      className="focus-ring inline-flex size-[44px] items-center justify-center rounded-[10px] text-fog transition-colors hover:bg-soft hover:text-snow"
    >
      <X className="size-5" aria-hidden />
    </button>
  ) : null

  if (!jobId || !job) {
    return (
      <aside className={cn('flex min-h-0 flex-col', className)}>
        {embedded ? null : <PaneHeader left={<Eyebrow>Job context</Eyebrow>} right={closeButton} />}
        {openCount === 0 ? (
          <EmptyState
            title="Queue clear"
            detail="Money at risk is zero. New arrivals wait until you finish here."
          />
        ) : (
          <EmptyState
            title="No job to show yet"
            detail="Pick a suggested job to see its money and pace."
          />
        )}
      </aside>
    )
  }

  const ledger = ledgerFor(job)
  const asOf = job.asOf
  const v = ledger.variance
  const proj = ledger.projectedVariance
  const projPct = (proj / job.estimate) * 100
  const crew = job.crewOnSite
  const earliestSince = crew.length > 0 ? crew[0].since : null
  const showVariance = job.status === 'Closed' || ledger.known + ledger.unknown >= job.estimate * 0.9
  const timeline = [...job.timeline].sort((a, b) => a.minutesAgo - b.minutesAgo)

  return (
    <aside className={cn('flex min-h-0 flex-col', className)}>
      {embedded ? null : (
        <PaneHeader
          left={<Eyebrow>Job context</Eyebrow>}
          right={
            <>
              <OpenInJobber jobId={job.id} className="h-[44px] px-3 text-sm" />
              {closeButton}
            </>
          }
        />
      )}

      <div className="grid min-h-0 flex-1 content-start overflow-y-auto">
        {/* Identity */}
        <div className="px-5 pt-5 pb-4">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="min-w-0 truncate text-2xl font-[450] tracking-[-0.025em] text-snow">
              {job.id} · {job.name}
            </h2>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs text-fog">
            <span className="text-chalk">{job.status}</span>
            <span aria-hidden>·</span>
            <span>{job.statusNote}</span>
            <JobberChip note="12s ago" className="ml-0.5" />
          </div>
          <p className="mt-1.5 text-sm text-fog">
            {job.customer} <span className="text-steel">·</span> {job.address} <span className="text-steel">·</span>{' '}
            {job.visitsNote}
          </p>
        </div>

        {/* Money */}
        <section className="hair-t px-5 py-5" aria-label="Job money">
          <div className="mb-2.5 flex items-center justify-between">
            <Eyebrow>Money</Eyebrow>
            <button
              type="button"
              onClick={() => setSourcesOpen((v) => !v)}
              aria-expanded={sourcesOpen}
              className="focus-ring num rounded-[8px] px-2 py-1 text-2xs text-fog transition-colors hover:bg-soft hover:text-chalk"
            >
              {sourcesOpen ? 'hide sources' : 'sources ▾'}
            </button>
          </div>

          <div className="mb-2 flex items-baseline justify-between gap-2">
            <span className="text-xs text-fog">
              estimate <span className="num text-chalk">{usd(job.estimate).replace('.00', '')}</span>
            </span>
            <span className="text-xs text-fog">
              known{' '}
              <span className="num text-lg text-snow">{usd(ledger.known).replace('.00', '')}</span>
            </span>
          </div>

          <MoneyBar estimate={job.estimate} known={ledger.known} unknown={ledger.unknown} />
          <MoneyLegend className="mt-2.5" known={ledger.known} unknown={ledger.unknown} estimate={job.estimate} />

          <div className="mt-4 space-y-1.5 text-xs">
            {showVariance ? (
              <>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-fog">variance now</span>
                  <span className={cn('num', v > 0 ? 'text-coral' : 'text-chalk')}>
                    {v >= 0 ? '+' : '−'}
                    {usd(Math.abs(v))} {v >= 0 ? 'over' : 'under'} ({Math.abs(ledger.variancePct).toFixed(1)}%)
                  </span>
                </div>
                {ledger.unknown > 0 ? (
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-fog">
                      <span aria-hidden className="hatch h-[8px] w-3.5 rounded-[2px]" />
                      if unknown lands
                    </span>
                    <span className={cn('num', proj > 0 ? 'text-coral' : 'text-chalk')}>
                      {proj >= 0 ? '+' : '−'}
                      {usd(Math.abs(proj))} {proj >= 0 ? 'over' : 'under'} ({Math.abs(projPct).toFixed(1)}%)
                    </span>
                  </div>
                ) : null}
              </>
            ) : (
              <>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-fog">committed now</span>
                  <span className="num text-chalk">
                    {usd(ledger.known).replace('.00', '')}{' '}
                    <span className="text-steel">· {Math.round(pct(ledger.known, job.estimate))}% of estimate</span>
                  </span>
                </div>
                {ledger.unknown > 0 ? (
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-fog">
                      <span aria-hidden className="hatch h-[8px] w-3.5 rounded-[2px]" />
                      if unknown lands
                    </span>
                    <span className="num text-chalk">
                      {usd(ledger.known + ledger.unknown).replace('.00', '')}{' '}
                      <span className="text-steel">
                        · {Math.round(pct(ledger.known + ledger.unknown, job.estimate))}%
                      </span>
                    </span>
                  </div>
                ) : null}
              </>
            )}
          </div>

          <div className="mt-4 space-y-2.5">
            <BudgetRow label="material" spent={ledger.materialSpent} budget={ledger.materialBudget} percent={ledger.materialPct} />
            <BudgetRow label="labour" spent={ledger.labourSpent} budget={ledger.labourBudget} percent={ledger.labourPct} />
          </div>

          {sourcesOpen ? (
            <ul className="panel enter-up mt-3.5 space-y-2 rounded-[10px] p-3 text-2xs">
              {ledger.costRows.map((row) => (
                <li key={row.id} className="flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <SourceChip
                      kind={
                        row.source === 'jobber'
                          ? 'jobber'
                          : row.source === 'both'
                            ? 'whatsapp'
                            : row.source === 'whatsapp'
                              ? 'whatsapp'
                              : row.source === 'sms'
                                ? 'sms'
                                : 'qbo'
                      }
                    />
                    <span className="truncate text-chalk">{row.vendor}</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    <span className="num text-snow">{usd(row.amount)}</span>
                    <span className="num text-steel">{row.ref ?? row.dayLabel}</span>
                  </span>
                </li>
              ))}
              <li className="hair-t flex items-center justify-between gap-2 pt-1.5 text-2xs text-steel">
                <span>Jobber timesheets · synced 12s ago</span>
                <span>QBO · synced 40s ago</span>
              </li>
            </ul>
          ) : null}
        </section>

        {/* Pace */}
        <section className="hair-t px-5 py-5" aria-label="Job pace">
          <div className="mb-2.5 flex items-center justify-between">
            <Eyebrow>Pace</Eyebrow>
            <AsOf>as of {asOf}</AsOf>
          </div>
          <PaceBars schedulePct={ledger.schedulePct} labourPct={ledger.labourPct} burning={ledger.burning} />
          <div className="mt-2.5 flex items-start gap-1.5 text-xs">
            {ledger.burning ? (
              <>
                <TriangleAlert className="mt-[1px] size-3 shrink-0 text-coral" aria-hidden />
                <span className="text-coral">Burning faster than the schedule</span>
              </>
            ) : (
              <span className="text-fog">
                {job.status === 'Closed'
                  ? 'Closed at ' + Math.round(ledger.labourPct) + '% of labour budget'
                  : 'On pace with the schedule'}
              </span>
            )}
          </div>
          <p className="mt-1 text-2xs text-fog">
            {crew.length > 0
              ? `${crew.length} crew on site since ${earliestSince}`
              : job.status === 'In progress'
                ? 'No crew on site right now'
                : job.visitsNote}
            {job.status === 'In progress' ? ' · 1 visit still open' : ''}
          </p>
        </section>

        {/* Clocked in now */}
        {crew.length > 0 ? (
          <section className="hair-t px-5 py-5" aria-label="Clocked in now">
            <div className="mb-2.5 flex items-center justify-between">
              <Eyebrow>Clocked in now</Eyebrow>
              <AsOf>as of {asOf}</AsOf>
            </div>
            <ul className="space-y-3.5">
              {crew.map((c) => {
                const name = c.name ?? c.workerId
                const initials =
                  c.initials ??
                  name
                    .split(/\s+/)
                    .filter(Boolean)
                    .slice(0, 2)
                    .map((part) => part[0]?.toUpperCase() ?? '')
                    .join('')
                return (
                  <li key={c.workerId} className="flex items-center gap-2.5">
                    <Avatar initials={initials} className="size-[28px]" />
                    <span className="min-w-0 flex-1 truncate text-sm text-chalk">{name}</span>
                    <span className="num text-sm text-snow">{minutesLabel(c.minutes)}</span>
                    <span className="num w-[92px] shrink-0 text-right text-2xs whitespace-nowrap text-steel">
                      from {c.since}
                    </span>
                  </li>
                )
              })}
            </ul>
          </section>
        ) : null}

        {/* Timeline */}
        <section className="hair-t px-5 py-5" aria-label="Job timeline">
          <div className="mb-3 flex items-center justify-between">
            <Eyebrow>Timeline</Eyebrow>
          </div>
          <ol className="relative space-y-3">
            {timeline.map((ev) => (
              <li key={ev.id} className="flex gap-2.5">
                <span className="mt-[1px] w-[44px] shrink-0">
                  <SourceChip kind={ev.source} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm leading-snug text-chalk">{ev.label}</span>
                  {ev.detail ? <span className="block text-2xs leading-snug text-fog">{ev.detail}</span> : null}
                </span>
                <span className="num w-[44px] shrink-0 text-right text-2xs text-steel">{timeAgo(ev.minutesAgo)}</span>
              </li>
            ))}
          </ol>
        </section>
      </div>

      <div className="hair-t shrink-0 px-4 py-4">
        <Link
          href={`/app/jobs/${job.uuid ?? job.id}`}
          className="focus-ring btn-ghost h-[46px] w-full justify-between px-4 text-base"
        >
          Open job dossier · {job.id}
          <ArrowUpRight className="size-3.5 text-fog" aria-hidden />
        </Link>
      </div>
    </aside>
  )
}
