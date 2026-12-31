'use client'

import { useState } from 'react'
import { ChevronRight, TriangleAlert } from 'lucide-react'
import { JOBS } from '@/lib/data'
import { cn } from '@/lib/utils'
import { useQueue } from '../queue-store'
import { MoneyBar } from '../atoms'
import { PageHeader } from '../page-header'
import { JobDossierSheet } from './job-dossier-sheet'

export function JobsView() {
  const { ledgers } = useQueue()
  const [filter, setFilter] = useState<'all' | 'risk'>('all')
  const [openId, setOpenId] = useState<string | null>(null)

  const rows = JOBS.map((job) => ({ job, ledger: ledgers[job.id] })).filter((r) => Boolean(r.ledger))
  const isAtRisk = (r: (typeof rows)[number]) =>
    r.job.flags.length > 0 || r.ledger.burning || r.ledger.materialPct > 100
  const atRiskCount = rows.filter(isAtRisk).length
  const visible = filter === 'risk' ? rows.filter(isAtRisk) : rows

  return (
    <div className="mx-auto max-w-[1080px] pb-16">
      <PageHeader
        eyebrow="Portfolio"
        info="Jobs and crew are read from Jobber. Scheduling stays in Jobber; the money side lives here."
        right={
          <>
            <div
              className="flex items-center gap-0.5 rounded-[12px] bg-soft-2 p-0.5"
              style={{ boxShadow: 'inset 0 0 0 0.5px var(--line)' }}
              role="group"
              aria-label="Filter jobs"
            >
              {(
                [
                  { id: 'all', label: `All ${rows.length}` },
                  { id: 'risk', label: `At risk ${atRiskCount}` },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setFilter(opt.id)}
                  aria-pressed={filter === opt.id}
                  className={cn(
                    'focus-ring h-[30px] rounded-[8px] px-2.5 text-xs transition-colors',
                    filter === opt.id ? 'bg-soft-3 text-snow' : 'text-fog hover:text-chalk',
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </>
        }
      />

      <div className="space-y-2 px-3 sm:px-5">
        {visible.map(({ job, ledger }) => {
          const flagged = job.flags.length > 0
          const burning = ledger.burning || ledger.materialPct > 100
          const spentPct = Math.round((ledger.known / job.estimate) * 100)

          return (
            <article
              key={job.id}
              className="rounded-[16px] bg-graphite transition-colors"
              style={{ boxShadow: 'inset 0 0 0 0.5px var(--line)' }}
            >
              <button
                type="button"
                onClick={() => setOpenId(job.id)}
                aria-haspopup="dialog"
                className="focus-ring flex w-full items-center gap-2.5 rounded-[14px] px-3 py-2.5 text-left transition-colors hover:bg-soft-2 sm:gap-4 sm:rounded-[16px] sm:px-4 sm:py-3.5"
              >
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-2xs text-fog">
                    <span className="num tracking-[0.06em] text-steel">{job.id}</span>
                    <span aria-hidden>·</span>
                    <span>{job.status}</span>
                    {flagged ? (
                      <span className="inline-flex items-center gap-1 text-coral">
                        <TriangleAlert className="size-3" aria-hidden />
                        Needs a look
                      </span>
                    ) : null}
                  </span>
                  <span className="mt-0.5 block truncate text-lg leading-tight font-normal tracking-[-0.02em] text-snow">
                    {job.name}
                  </span>
                  <span className="mt-0.5 block truncate text-xs text-fog">
                    {job.customer} · {job.address}
                  </span>
                  <span className="mt-2 block max-w-[280px] lg:hidden">
                    <MoneyBar
                      estimate={job.estimate}
                      known={ledger.known}
                      unknown={ledger.unknown}
                      size="sm"
                    />
                  </span>
                </span>

                <span className="hidden w-[260px] shrink-0 lg:block xl:w-[340px]">
                  <MoneyBar
                    estimate={job.estimate}
                    known={ledger.known}
                    unknown={ledger.unknown}
                    size="sm"
                  />
                </span>

                <span className="shrink-0 text-right">
                  <span
                    className={cn(
                      'num block text-xl leading-none font-normal tracking-[-0.03em]',
                      burning || flagged ? 'text-coral' : 'text-snow',
                    )}
                  >
                    {spentPct}%
                  </span>
                  <span className="mt-0.5 block text-2xs text-fog">spent</span>
                </span>

                <ChevronRight className="size-4 shrink-0 text-steel" aria-hidden />
                <span className="sr-only">Open job dossier</span>
              </button>
            </article>
          )
        })}
        {visible.length === 0 ? (
          <p className="px-1 py-8 text-base text-fog">No jobs at risk right now.</p>
        ) : null}
      </div>

      <JobDossierSheet
        jobId={openId}
        onOpenChange={(open) => {
          if (!open) setOpenId(null)
        }}
      />
    </div>
  )
}
