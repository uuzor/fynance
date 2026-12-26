'use client'

import { useState } from 'react'
import { ChevronRight, Search, TriangleAlert } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useReadData } from '@/lib/read-data'
import { useQueue } from '../queue-store'
import { MoneyBar } from '../atoms'
import { PageHeader } from '../page-header'
import { JobDossierSheet } from './job-dossier-sheet'

export function JobsView() {
  const { jobs } = useReadData()
  const { ledgers, jobLabels } = useQueue()
  const [filter, setFilter] = useState<'all' | 'risk'>('all')
  const [query, setQuery] = useState('')
  const [openId, setOpenId] = useState<string | null>(null)

  const rows = jobs
    .map((job) => ({ job, ledger: ledgers[job.id] ?? ledgers[job.uuid], label: jobLabels[job.id] }))
    .filter((r) => Boolean(r.ledger))
  const isAtRisk = (r: (typeof rows)[number]) =>
    r.job.flags.length > 0 || r.ledger.burning || r.ledger.materialPct > 100
  const atRiskCount = rows.filter(isAtRisk).length
  const q = query.trim().toLowerCase()
  const matched = q
    ? rows.filter(({ job, label }) => {
        const name = label?.displayName ?? label?.label ?? job.name
        const reference = label?.reference ?? job.reference
        return [name, reference, job.customer, job.address, job.id, job.uuid]
          .join(' ')
          .toLowerCase()
          .includes(q)
      })
    : rows
  const visible = filter === 'risk' ? matched.filter(isAtRisk) : matched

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

      <div className="mb-2 px-3 sm:px-5">
        <label className="relative block w-full sm:max-w-[420px]">
          <span className="sr-only">Search jobs</span>
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-steel" aria-hidden />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search label, reference, customer or job number"
            className="hair h-[40px] w-full rounded-[10px] bg-soft pr-3 pl-9 text-sm text-snow outline-none transition-colors placeholder:text-steel focus-visible:ring-2 focus-visible:ring-ring/50"
          />
        </label>
      </div>

      <div className="space-y-2 px-3 sm:px-5">
        {visible.map(({ job, ledger, label }) => {
          const flagged = job.flags.length > 0
          const burning = ledger.burning || ledger.materialPct > 100
          const spentPct = Math.round((ledger.known / job.estimate) * 100)
          const displayName = label?.displayName ?? label?.label ?? job.name
          const reference = label?.reference ?? job.reference

          return (
            <article
              key={job.uuid}
              className="rounded-[16px] bg-graphite transition-colors"
              style={{ boxShadow: 'inset 0 0 0 0.5px var(--line)' }}
            >
              <button
                type="button"
                onClick={() => setOpenId(job.uuid)}
                aria-haspopup="dialog"
                className="focus-ring flex w-full items-center gap-2.5 rounded-[14px] px-3 py-2.5 text-left transition-colors hover:bg-soft-2 sm:gap-4 sm:rounded-[16px] sm:px-4 sm:py-3.5"
              >
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-2xs text-fog">
                    <span className="num tracking-[0.06em] text-steel">{reference || job.id}</span>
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
                    {displayName}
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
          <p className="px-1 py-8 text-base text-fog">
            {q
              ? `No jobs match “${query.trim()}”.`
              : filter === 'risk'
                ? 'No jobs at risk right now.'
                : 'No jobs yet.'}
          </p>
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
