'use client'

import Link from 'next/link'
import { TODAY, usd } from '@/lib/data'
import { useReadData } from '@/lib/read-data'
import { cn } from '@/lib/utils'
import { useQueue } from '../queue-store'
import { Avatar, SourceChip } from '../atoms'
import { SectionTitle } from '../page-header'
import type { TodayTab } from './today-tabs'
import { TodayJobCard } from './today-job-card'
import { SyncStrip } from './sync-sheet'

const VISITS = [
  { jobId: '1042', label: 'Visit open', detail: '3 crew clocked in · 9:04am', tone: 'live' as const },
  { jobId: '1050', label: 'Visit closed 1:14pm', detail: 'Dana · 6h on site', tone: 'ok' as const },
  { jobId: '1058', label: 'Visit ended 12:40pm', detail: 'nothing captured', tone: 'warn' as const },
  { jobId: '1061', label: 'Starts Thu 8:00am', detail: 'Dana, Miguel assigned', tone: 'next' as const },
]

function minutesLabel(mins: number) {
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return h > 0 ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`
}

export function TodayView({ onOpenTab }: { onOpenTab?: (tab: TodayTab) => void }) {
  const { ledgers, atRisk, openCount } = useQueue()
  const { jobs, workers, findJob } = useReadData()
  const rows = jobs
    .map((job) => ({ job, ledger: ledgers[job.id] ?? ledgers[job.uuid] }))
    .filter((r) => Boolean(r.ledger))
  const needs = rows.filter(
    (r) => r.job.flags.length > 0 || r.ledger.burning || r.ledger.unknown > 0,
  )
  const onSite = workers.filter((w) => w.onJobId && w.onSiteMinutes)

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
              <TodayJobCard key={job.id} job={job} ledger={ledger} />
            ))}
            {needs.length === 0 ? (
              <p className="text-base text-fog">Nothing flagged. Labour is on pace everywhere and nothing is unplaced.</p>
            ) : null}
          </div>
        </section>

        {/* Floor */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2 lg:gap-6">
          <section aria-label="On site now">
            <SectionTitle right={<span className="num">as of {TODAY.nowLabel}</span>}>On site now</SectionTitle>
            <div className="surface overflow-hidden rounded-[16px]">
              {onSite.map((w) => (
                <div key={w.id} className="hair-b flex items-center gap-3 px-4 py-4 last:border-b-0">
                  <Avatar initials={w.initials} className="size-[32px]" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-base text-snow">{w.name}</div>
                    <div className="truncate text-2xs text-fog">
                      on {w.onJobId} · {findJob(w.onJobId)?.name} · since {w.onSiteSince}
                    </div>
                  </div>
                  <span className="num shrink-0 text-sm text-snow">{minutesLabel(w.onSiteMinutes ?? 0)}</span>
                </div>
              ))}
            </div>
          </section>

          <section aria-label="Today's visits">
            <SectionTitle right={<span className="text-steel">from Jobber</span>}>Today’s visits</SectionTitle>
            <div className="surface overflow-hidden rounded-[16px]">
              {VISITS.map((v) => {
                const job = findJob(v.jobId)
                return (
                  <Link
                    key={v.jobId}
                    href={`/app/jobs/${v.jobId}`}
                    className="hair-b focus-ring flex items-center gap-3 px-4 py-4 transition-colors last:border-b-0 hover:bg-soft-2"
                  >
                    <span
                      className={cn(
                        'size-[9px] shrink-0 rounded-full',
                        v.tone === 'live' && 'bg-mint',
                        v.tone === 'ok' && 'bg-ash',
                        v.tone === 'warn' && 'bg-coral',
                        v.tone === 'next' && 'bg-steel',
                      )}
                      aria-hidden
                    />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-base text-snow">
                        {v.jobId} · {job?.name}
                      </div>
                      <div className="truncate text-2xs text-fog">
                        {v.label} · {v.detail}
                      </div>
                    </div>
                    <SourceChip kind="jobber" />
                  </Link>
                )
              })}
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
