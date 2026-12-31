'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { ArrowLeft, TriangleAlert } from 'lucide-react'
import { timeAgo, usd } from '@/lib/data'
import { getTodayFloor, type ApiTodayChangeOrder } from '@/lib/api'
import { cn } from '@/lib/utils'
import { useJobs } from '@/lib/jobs-store'
import { initialsOf, minutesAgo } from '@/lib/adapters/common'
import {
  AsOf,
  Avatar,
  BudgetRow,
  DoneChip,
  Eyebrow,
  JobberChip,
  MoneyBar,
  MoneyLegend,
  OpenInJobber,
  PaceBars,
  SourceChip,
} from '../atoms'

function minutesLabel(mins: number) {
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return h > 0 ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`
}

export function JobDossier({
  jobId,
  variant = 'page',
}: {
  jobId: string
  variant?: 'page' | 'sheet'
}) {
  const embedded = variant === 'sheet'
  const { findJob, ensureJob, ledger: toLedger, ownerFlags: allOwnerFlags } = useJobs()
  const job = findJob(jobId)
  const ledger = job ? toLedger(job) : undefined
  const [extras, setExtras] = useState<ApiTodayChangeOrder[]>([])

  useEffect(() => {
    void ensureJob(jobId)
  }, [ensureJob, jobId])

  useEffect(() => {
    const jobUuid = job?.uuid
    if (!jobUuid) return
    let active = true
    getTodayFloor()
      .then((floor) => {
        if (active) {
          setExtras(
            floor.changeOrders.filter(
              (order) => order.jobId === jobUuid && ['draft', 'sent'].includes(order.status),
            ),
          )
        }
      })
      .catch(() => {
        if (active) setExtras([])
      })
    return () => {
      active = false
    }
  }, [job?.uuid])

  if (!job || !ledger) return null

  const showVariance =
    job.status === 'Closed' || ledger.known + ledger.unknown >= job.estimate * 0.9
  const variance = ledger.variance
  const projected = ledger.projectedVariance
  const projPct = job.estimate > 0 ? (projected / job.estimate) * 100 : 0
  const timeline = [...job.timeline].sort((a, b) => a.minutesAgo - b.minutesAgo)
  const ownerFlags = allOwnerFlags.filter((f) => f.jobId === job.uuid)
  const card = cn('surface', embedded ? 'rounded-[14px] p-4' : 'rounded-[16px] p-5')

  const flagList =
    job.flags.length > 0 ? (
      <ul className={cn('space-y-1.5', embedded ? 'surface mb-3 rounded-[14px] px-3 py-2.5' : 'mt-3')}>
        {job.flags.map((flag) => (
          <li key={flag} className="flex items-start gap-2 text-sm leading-snug text-coral">
            <TriangleAlert className="mt-[2px] size-3 shrink-0" aria-hidden />
            <span>
              {flag}
              {embedded ? null : <span className="text-steel"> · needs review</span>}
            </span>
          </li>
        ))}
      </ul>
    ) : null

  const body = (
    <>
      {flagList}

      <div
        className={cn(
          'grid grid-cols-1 gap-3',
          embedded
            ? 'lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]'
            : 'mt-5 lg:grid-cols-[minmax(0,1.32fr)_minmax(0,1fr)]',
        )}
      >
        {/* Money */}
        <section className={card} aria-label="Money">
          <div className="mb-3 flex items-center justify-between">
            <Eyebrow>Money</Eyebrow>
            <a href="#costs" className="focus-ring num rounded-[6px] text-sm text-fog hover:text-arc">
              Sources ↓
            </a>
          </div>

          <div className={cn('grid gap-3', embedded ? 'grid-cols-2 sm:grid-cols-3' : 'grid-cols-3')}>
            <div>
              <div className="eyebrow text-steel">Estimate</div>
              <div
                className={cn(
                  'num mt-1.5 leading-none text-chalk',
                  embedded ? 'text-2xl sm:text-3xl' : 'text-3xl',
                )}
              >
                {usd(job.estimate).replace('.00', '')}
              </div>
              <div className="mt-1.5 text-2xs text-steel">sold on Jobber</div>
            </div>
            <div>
              <div className="eyebrow text-steel">Known</div>
              <div
                className={cn(
                  'num mt-1.5 leading-none text-snow',
                  embedded ? 'text-2xl sm:text-3xl' : 'text-3xl',
                )}
              >
                {usd(ledger.known).replace('.00', '')}
              </div>
              <div className="mt-1.5 text-2xs text-steel">receipts + timesheets</div>
            </div>
            <div>
              <div className="eyebrow flex items-center gap-1.5 text-steel">
                <span aria-hidden className="hatch h-[7px] w-3.5 rounded-[2px]" />
                Unknown
              </div>
              <div
                className={cn(
                  'num mt-1.5 leading-none',
                  embedded ? 'text-2xl sm:text-3xl' : 'text-3xl',
                  ledger.unknown > 0 ? 'text-chalk' : 'text-steel',
                )}
              >
                {ledger.unknown > 0 ? usd(ledger.unknown) : '—'}
              </div>
              <div className="mt-1.5 text-2xs text-steel">
                {ledger.unknown > 0 ? 'in the queue, not placed yet' : 'nothing unplaced'}
              </div>
            </div>
          </div>

          <MoneyBar
            className="mt-5"
            estimate={job.estimate}
            known={ledger.known}
            unknown={ledger.unknown}
          />
          <MoneyLegend className="mt-3" known={ledger.known} unknown={ledger.unknown} estimate={job.estimate} />

          <div className="mt-4 space-y-1.5 text-xs">
            {showVariance ? (
              <>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-fog">variance now</span>
                  <span className={cn('num', variance > 0 ? 'text-coral' : 'text-chalk')}>
                    {variance >= 0 ? '+' : '−'}
                    {usd(Math.abs(variance))} {variance >= 0 ? 'over' : 'under'} ({Math.abs(ledger.variancePct).toFixed(1)}%)
                  </span>
                </div>
                {ledger.unknown > 0 ? (
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-fog">
                      <span aria-hidden className="hatch h-[8px] w-3.5 rounded-[2px]" />
                      if unknown lands
                    </span>
                    <span className={cn('num', projected > 0 ? 'text-coral' : 'text-chalk')}>
                      {projected >= 0 ? '+' : '−'}
                      {usd(Math.abs(projected))} {projected >= 0 ? 'over' : 'under'} ({Math.abs(projPct).toFixed(1)}%)
                    </span>
                  </div>
                ) : null}
              </>
            ) : (
              <div className="flex items-center justify-between gap-2">
                <span className="text-fog">committed now</span>
                <span className="num text-chalk">
                  {usd(ledger.known).replace('.00', '')}{' '}
                  <span className="text-steel">· {Math.round((ledger.known / job.estimate) * 100)}% of estimate</span>
                </span>
              </div>
            )}
          </div>

          <div className="hair-t mt-4 space-y-2 pt-3.5">
            <BudgetRow label="material" spent={ledger.materialSpent} budget={ledger.materialBudget} percent={ledger.materialPct} />
            <BudgetRow label="labour" spent={ledger.labourSpent} budget={ledger.labourBudget} percent={ledger.labourPct} />
          </div>
        </section>

        {/* Pace */}
        <section className={card} aria-label="Pace">
          <div className="mb-3 flex items-center justify-between">
            <Eyebrow>Pace</Eyebrow>
            <AsOf>as of {job.asOf}</AsOf>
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
                  ? `Closed at ${Math.round(ledger.labourPct)}% of labour budget`
                  : 'On pace with the schedule'}
              </span>
            )}
          </div>
          <p className="mt-1 text-2xs text-fog">
            {job.crewOnSite.length > 0
              ? `${job.crewOnSite.length} crew on site since ${job.crewOnSite[0].since}`
              : job.status === 'In progress'
                ? 'No crew on site right now'
                : job.visitsNote}
          </p>

          {job.crewOnSite.length > 0 ? (
            <ul className="hair-t mt-3.5 space-y-2.5 pt-3">
              {job.crewOnSite.map((c) => {
                const name = c.name ?? 'Crew member'
                return (
                  <li key={c.workerId} className="flex items-center gap-2.5">
                    <Avatar initials={c.initials ?? initialsOf(name)} className="size-[28px]" />
                    <span className="min-w-0 flex-1 truncate text-sm text-chalk">{name}</span>
                    <span className="num shrink-0 text-sm text-snow">{minutesLabel(c.minutes)}</span>
                    <span
                      className={cn(
                        'num shrink-0 text-2xs whitespace-nowrap text-steel',
                        embedded ? '' : 'w-[92px] text-right',
                      )}
                    >
                      from {c.since}
                    </span>
                  </li>
                )
              })}
            </ul>
          ) : null}

          {extras.length > 0 ? (
            <div className="hair mt-3.5 rounded-[12px] bg-soft-2 px-3 py-2.5">
              <div className="eyebrow text-steel">Extra to bill</div>
              {extras.map((e) => (
                <div key={e.id} className="mt-1.5 flex items-start justify-between gap-2 text-sm">
                  <span className="text-chalk">
                    {e.description ?? 'Change order'}
                    <span className="block text-2xs text-fog">
                      {e.number ? `${e.number} · ` : ''}
                      {e.status}
                    </span>
                  </span>
                  <span className="num shrink-0 text-chalk">{usd(e.amountCents / 100).replace('.00', '')}</span>
                </div>
              ))}
              <Link href="/app/today?tab=close-day" className="focus-ring mt-2 inline-block rounded-[6px] text-2xs text-arc hover:underline">
                Raise the change order in Close the day ▸
              </Link>
            </div>
          ) : null}

          {ownerFlags.length > 0 ? (
            <ul className="hair mt-3.5 space-y-1 rounded-[12px] bg-soft-2 px-3 py-2.5 text-2xs">
              {ownerFlags.map((f) => (
                <li key={f.id} className="text-chalk">
                  <span className="num mr-1.5 text-steel">{timeAgo(minutesAgo(f.at))}</span>
                  Flagged by {f.author ?? 'the owner'}: {f.text}
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      </div>

      {/* Costs */}
      <section
        id="costs"
        className={cn('surface scroll-mt-4 overflow-hidden', embedded ? 'mt-3 rounded-[14px]' : 'mt-4 rounded-[16px]')}
        aria-label="Costs"
      >
        <div className="hair-b flex h-[40px] items-center justify-between px-3.5">
          <div className="flex items-center gap-2">
            <Eyebrow>Costs</Eyebrow>
            <span className="num text-2xs text-steel">({ledger.costRows.length})</span>
          </div>
          {embedded ? (
            <span className="text-2xs text-steel">receipts + timesheets</span>
          ) : (
            <div className="flex items-center gap-3 text-2xs text-steel">
              <span>source</span>
              <span>status</span>
            </div>
          )}
        </div>
        <ul>
          {ledger.costRows.map((row) =>
            embedded ? (
              <li key={row.id} className="hair-b flex flex-col gap-1 px-3.5 py-2.5 last:border-b-0">
                <div className="flex items-start gap-2.5">
                  <span className="num shrink-0 text-sm leading-snug text-snow">{usd(row.amount)}</span>
                  <span className="min-w-0 flex-1 text-sm leading-snug break-words text-chalk">{row.vendor}</span>
                  {row.fromResolution ? (
                    <span
                      className="inline-flex h-[22px] shrink-0 items-center rounded-[6px] px-1.5 text-2xs font-medium whitespace-nowrap text-arc"
                      style={{ boxShadow: '0 0 0 0.5px var(--arc-ring)' }}
                    >
                      from your decision
                    </span>
                  ) : (
                    <DoneChip label="matched" className="h-[22px] shrink-0 px-1.5 text-2xs" />
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-2xs text-steel">
                  <span className="inline-flex items-center gap-1">
                    {row.source === 'both' ? (
                      <>
                        <SourceChip kind="qbo" />
                        <SourceChip kind="whatsapp" />
                      </>
                    ) : (
                      <SourceChip kind={row.source} />
                    )}
                  </span>
                  <span aria-hidden>·</span>
                  <span>{row.dayLabel}</span>
                  {row.ref ?? (row.receipt ? 'receipt on file' : null) ? (
                    <>
                      <span aria-hidden>·</span>
                      <span className="num">{row.ref ?? 'receipt on file'}</span>
                    </>
                  ) : null}
                </div>
              </li>
            ) : (
              <li
                key={row.id}
                className="hair-b flex flex-wrap items-center gap-x-4 gap-y-2 px-3.5 py-3 text-sm last:border-b-0"
              >
                <span className="num w-[124px] shrink-0 text-snow">{usd(row.amount)}</span>
                <span className="min-w-[180px] flex-1 truncate text-chalk">{row.vendor}</span>
                <span className="flex w-[104px] shrink-0 items-center gap-1">
                  {row.source === 'both' ? (
                    <>
                      <SourceChip kind="qbo" />
                      <SourceChip kind="whatsapp" />
                    </>
                  ) : (
                    <SourceChip kind={row.source} />
                  )}
                </span>
                <span className="w-[124px] shrink-0 text-2xs text-steel">{row.dayLabel}</span>
                <span className="num w-[136px] shrink-0 truncate text-2xs text-steel">
                  {row.ref ?? (row.receipt ? 'receipt on file' : '—')}
                </span>
                <span className="ml-auto shrink-0">
                  {row.fromResolution ? (
                    <span
                      className="inline-flex h-[24px] items-center gap-1 rounded-[6px] px-1.5 text-2xs font-medium text-arc"
                      style={{ boxShadow: '0 0 0 0.5px var(--arc-ring)' }}
                    >
                      from your decision
                    </span>
                  ) : (
                    <DoneChip label="matched" />
                  )}
                </span>
              </li>
            ),
          )}
          {ledger.costRows.length === 0 ? (
            <li className="px-4 py-4 text-sm text-fog">
              Nothing spent yet. First visit is on the Jobber schedule.
            </li>
          ) : null}
        </ul>
      </section>

      {/* Timeline */}
      <section
        className={cn('surface', embedded ? 'mt-3 rounded-[14px] p-4' : 'mt-4 rounded-[16px] p-5')}
        aria-label="Timeline"
      >
        <div className="mb-3 flex items-center justify-between">
          <Eyebrow>Timeline</Eyebrow>
        </div>
        <ol className="space-y-3">
          {timeline.map((ev) => (
            <li key={ev.id} className="flex gap-3">
              <span className="mt-[1px] w-[52px] shrink-0">
                <SourceChip kind={ev.source} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm leading-snug text-chalk">{ev.label}</span>
                {ev.detail ? <span className="block text-2xs leading-snug text-fog">{ev.detail}</span> : null}
              </span>
              <span className="num w-[52px] shrink-0 text-right text-2xs text-steel">{timeAgo(ev.minutesAgo)}</span>
            </li>
          ))}
        </ol>
      </section>
    </>
  )

  if (embedded) {
    return <div className="px-4 pt-3.5 pb-6 sm:px-5">{body}</div>
  }

  return (
    <div className="mx-auto max-w-[1240px] px-3 pb-12 sm:px-5">
      <div className="pt-2">
        <Link href="/app/jobs" className="btn-quiet focus-ring -ml-2 text-sm text-fog">
          <ArrowLeft className="size-3.5" aria-hidden />
          Jobs
        </Link>
      </div>

      <header className="mt-1.5 flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
        <div className="min-w-0">
          <Eyebrow>Job dossier</Eyebrow>
          <h1 className="mt-1 text-3xl leading-[1.08] font-normal tracking-[-0.03em] text-snow sm:text-5xl">
            {job.id} · {job.name}
          </h1>
          <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs text-fog">
            <span className="text-chalk">{job.status}</span>
            <span aria-hidden>·</span>
            <span>{job.statusNote}</span>
            {job.sourceProvider === 'jobber' ? <JobberChip note="synced" /> : null}
            <span aria-hidden className="text-steel">
              ·
            </span>
            <span>
              {job.customer} · {job.address} · {job.visitsNote}
            </span>
          </div>
        </div>
        {job.sourceProvider === 'jobber' && job.sourceExternalId ? (
          <OpenInJobber
            jobId={job.sourceExternalId}
            className="hair h-[44px] rounded-[12px] px-3 text-sm"
          />
        ) : null}
      </header>

      {body}
    </div>
  )
}
