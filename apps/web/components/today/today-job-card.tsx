'use client'

import Link from 'next/link'
import { useState } from 'react'
import { ArrowUpRight, ChevronDown, TriangleAlert } from 'lucide-react'
import { usd, type Job } from '@/lib/data'
import { cn } from '@/lib/utils'
import type { JobLedger } from '../queue-store'
import { JobberChip, MoneyBar, PaceBars } from '../atoms'

export function TodayJobCard({ job, ledger }: { job: Job; ledger: JobLedger }) {
  const [open, setOpen] = useState(false)
  const panelId = `today-details-${job.id}`

  return (
    <article className="surface rounded-[14px] px-3.5 py-3 sm:rounded-[16px] sm:px-4">
      <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2">
        <div className="min-w-0 flex-1 basis-[200px]">
          <Link
            href={`/app/jobs/${job.uuid ?? job.id}`}
            className="focus-ring inline-flex items-center gap-1.5 rounded-[6px] text-base font-[450] tracking-[-0.022em] text-snow hover:text-arc sm:text-lg"
          >
            {job.id} · {job.name}
            <ArrowUpRight className="size-3.5 text-steel" aria-hidden />
          </Link>
          <p className="mt-0.5 truncate text-xs text-fog">
            {job.customer} · {job.address} · {job.statusNote}
          </p>
          <div className="mt-1.5 flex items-center gap-1.5">
            <JobberChip />
            {ledger.burning ? (
              <span className="inline-flex items-center gap-1 text-2xs text-coral">
                <TriangleAlert className="size-3" aria-hidden />
                burning faster
              </span>
            ) : null}
          </div>
        </div>

        <div className="flex min-w-0 flex-1 basis-[220px] items-center gap-2.5 sm:max-w-[380px]">
          <MoneyBar
            className="flex-1"
            estimate={job.estimate}
            known={ledger.known}
            unknown={ledger.unknown}
            size="sm"
          />
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-controls={panelId}
            className="focus-ring hair inline-flex h-[28px] shrink-0 items-center gap-1 rounded-full px-2.5 text-2xs text-chalk transition-colors hover:bg-soft"
          >
            {open ? 'Hide detail' : 'Detail'}
            <ChevronDown
              className={cn('size-3 text-steel transition-transform duration-200', open && 'rotate-180')}
              aria-hidden
            />
          </button>
        </div>
      </div>

      <div
        id={panelId}
        inert={!open}
        aria-hidden={!open || undefined}
        className={cn(
          'grid transition-[grid-template-rows] duration-200 ease-out',
          open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]',
        )}
      >
        <div className="min-h-0 overflow-hidden">
          <div className="hair-t mt-3 space-y-3 pt-3">
            <p className="num text-2xs text-fog">
              known <span className="text-chalk">{usd(ledger.known).replace('.00', '')}</span>
              {ledger.unknown > 0 ? (
                <>
                  {' · '}unknown <span className="text-chalk">{usd(ledger.unknown)}</span>
                </>
              ) : null}
              {' · '}est <span className="text-chalk">{usd(job.estimate).replace('.00', '')}</span>
            </p>
            <div className="max-w-[420px]">
              <PaceBars
                schedulePct={ledger.schedulePct}
                labourPct={ledger.labourPct}
                burning={ledger.burning}
                compact
              />
            </div>
            {job.flags.length > 0 ? (
              <ul className="space-y-1">
                {job.flags.map((flag) => (
                  <li key={flag} className="flex items-start gap-1.5 text-xs leading-snug text-coral">
                    <span className="mt-[6px] size-[5px] shrink-0 rounded-full bg-coral" aria-hidden />
                    {flag}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        </div>
      </div>
    </article>
  )
}
