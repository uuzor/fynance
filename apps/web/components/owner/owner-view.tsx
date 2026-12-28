'use client'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Flag, TriangleAlert } from 'lucide-react'
import { timeAgo, usd, type Job } from '@/lib/data'
import { dayLabel, timeLabel } from '@/lib/adapters/common'
import { cn } from '@/lib/utils'
import { useAuth } from '../auth/auth-provider'
import { Eyebrow, MoneyBar, PaceBars, SourceChip } from '../atoms'
import { useJobs } from '@/lib/jobs-store'
import { useQueue } from '../queue-store'

type Panel = 'photos' | 'timeline' | null

export function OwnerView() {
  const { user } = useAuth()
  const { jobs, findJob, ensureJob, ownerFlags, addOwnerFlag } = useJobs()
  const { ledgers, atRisk, matched, pushToast } = useQueue()
  const scroller = useRef<HTMLDivElement>(null)
  const [index, setIndex] = useState(0)
  const [panels, setPanels] = useState<Record<string, Panel>>({})
  const [flagJob, setFlagJob] = useState<string | null>(null)
  const [flagText, setFlagText] = useState('')

  const ledgerFor = (job: Job) => ledgers[job.uuid ?? job.id] ?? ledgers[job.id]
  const needsAttention = (job: Job) => {
    const ledger = ledgerFor(job)
    if (!ledger) return false
    return job.flags.length > 0 || ledger.burning || ledger.unknown > 0
  }

  const ordered = [...jobs].sort((a, b) => Number(needsAttention(b)) - Number(needsAttention(a)))
  const attentionCount = jobs.filter(needsAttention).length
  const current = ordered[index]
  const todayLabel = dayLabel(new Date().toISOString())
  const nowLabel = timeLabel(new Date().toISOString())

  useEffect(() => {
    if (current?.uuid) void ensureJob(current.uuid)
  }, [current?.uuid, ensureJob])

  const goTo = (i: number) => {
    const n = Math.max(0, Math.min(ordered.length - 1, i))
    setIndex(n)
    const el = scroller.current
    if (el) el.scrollTo({ left: n * el.clientWidth })
  }

  const submitFlag = async (job: Job) => {
    const text = flagText.trim()
    if (!text) return
    try {
      await addOwnerFlag(job.uuid ?? job.id, text)
      pushToast(`Flagged for the office · ${job.id}`)
      setFlagText('')
      setFlagJob(null)
    } catch (cause) {
      pushToast(cause instanceof Error ? cause.message : 'Could not send the flag.')
    }
  }

  return (
    <div className="flex min-h-full justify-center bg-void">
      <div className="w-full max-w-[560px] border-x border-line bg-void px-4 pt-6 pb-12 lg:my-10 lg:rounded-[32px] lg:border lg:shadow-[0_40px_120px_rgba(0,0,0,0.45)]">
        <div className="px-1">
          <Eyebrow>{user?.name ?? 'Owner'}</Eyebrow>
          <h1 className="mt-2.5 text-4xl leading-[1.12] font-normal tracking-[-0.03em] text-snow">
            {attentionCount} jobs need attention
          </h1>
          <p className="mt-1 text-2xs text-steel">
            {todayLabel} · {nowLabel} · read-only
          </p>
        </div>

        {/* Carousel */}
        <div
          ref={scroller}
          onScroll={(e) => {
            const el = e.currentTarget
            if (el.clientWidth > 0) setIndex(Math.round(el.scrollLeft / el.clientWidth))
          }}
          className="mt-4 flex snap-x snap-mandatory overflow-x-auto pb-1 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {ordered.map((job) => {
            const ledger = ledgerFor(job)
            if (!ledger) return null
            const panel = panels[job.id] ?? null
            const over = ledger.known > job.estimate
            const timeline = [...job.timeline].sort((a, b) => a.minutesAgo - b.minutesAgo)
            const lastReceipt = timeline.find((ev) => ev.source === 'whatsapp' || ev.source === 'voice')
            const receipts = ledger.costRows.filter((r) => r.receipt || r.source === 'whatsapp' || r.source === 'both')
            const toggle = (next: Exclude<Panel, null>) =>
              setPanels((p) => ({ ...p, [job.id]: p[job.id] === next ? null : next }))

            return (
              <article key={job.id} className="w-full shrink-0 snap-start px-0.5" aria-label={`${job.id} ${job.name}`}>
                <div className="surface rounded-[20px] p-6">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <Link
                        href={`/app/jobs/${job.uuid ?? job.id}`}
                        className="focus-ring num rounded-[6px] text-2xs tracking-[0.07em] text-arc hover:underline"
                      >
                        {job.id}
                      </Link>
                      <h2 className="mt-0.5 text-2xl leading-tight font-normal tracking-[-0.025em] text-snow">
                        {job.name}
                      </h2>
                      <p className="mt-0.5 truncate text-xs text-fog">
                        {job.customer} · {job.address}
                      </p>
                    </div>
                    <span
                      className="hair inline-flex h-[24px] shrink-0 items-center rounded-[7px] px-2 text-2xs text-chalk"
                    >
                      {job.status}
                    </span>
                  </div>
                  <p className="mt-1 text-2xs text-steel">
                    {job.statusNote} · {job.visitsNote}
                  </p>

                  <div className="mt-6 grid grid-cols-3 gap-4">
                    <div>
                      <div className="eyebrow text-steel">Sold</div>
                      <div className="num mt-1 text-xl leading-none text-chalk">
                        {usd(job.estimate).replace('.00', '')}
                      </div>
                    </div>
                    <div>
                      <div className="eyebrow text-steel">Spent</div>
                      <div className="num mt-1 text-xl leading-none text-snow">
                        {usd(ledger.known).replace('.00', '')}
                      </div>
                    </div>
                    <div>
                      <div className="eyebrow flex items-center gap-1.5 text-steel">
                        <span aria-hidden className="hatch h-[7px] w-3.5 rounded-[2px]" />
                        Unknown
                      </div>
                      <div className={cn('num mt-1 text-xl leading-none', ledger.unknown > 0 ? 'text-chalk' : 'text-steel')}>
                        {ledger.unknown > 0 ? usd(ledger.unknown) : '—'}
                      </div>
                    </div>
                  </div>
                  <MoneyBar className="mt-3.5" estimate={job.estimate} known={ledger.known} unknown={ledger.unknown} />
                  <p className={cn('mt-1.5 text-2xs', over ? 'text-coral' : 'text-fog')}>
                    {over
                      ? `spent ${usd(ledger.known - job.estimate)} over the estimate`
                      : `${Math.round((ledger.known / job.estimate) * 100)}% of the estimate spent`}
                    {ledger.unknown > 0 ? ` · ${usd(ledger.unknown)} still unplaced` : ''}
                  </p>

                  <div className="hair-t mt-4 pt-4">
                    <PaceBars
                      schedulePct={ledger.schedulePct}
                      labourPct={ledger.labourPct}
                      burning={ledger.burning}
                      compact
                    />
                    <p className="mt-2 flex items-center gap-1.5 text-xs">
                      {ledger.burning ? (
                        <>
                          <TriangleAlert className="size-3.5 shrink-0 text-coral" aria-hidden />
                          <span className="text-coral">burning faster than the schedule</span>
                        </>
                      ) : (
                        <span className="text-fog">
                          {job.status === 'Closed' ? 'closed' : 'on pace with the schedule'}
                        </span>
                      )}
                    </p>
                  </div>

                  <div className="hair-t mt-4 grid grid-cols-2 gap-4 pt-4 text-sm">
                    <div>
                      <div className="text-fog">crew on site</div>
                      <div className="mt-0.5 text-chalk">
                        {job.crewOnSite.length > 0 ? `${job.crewOnSite.length} now` : 'nobody right now'}
                      </div>
                    </div>
                    <div>
                      <div className="text-fog">last capture</div>
                      <div className="mt-0.5 truncate text-chalk">
                        {job.status === 'Closed'
                          ? 'closed · no capture today'
                          : lastReceipt
                            ? timeAgo(lastReceipt.minutesAgo)
                            : 'nothing today'}
                      </div>
                    </div>
                  </div>

                  {/* Panels */}
                  {panel === 'timeline' ? (
                    <ul className="hair-t mt-4 space-y-2.5 pt-4">
                      {timeline.map((ev) => (
                        <li key={ev.id} className="flex items-start gap-2.5">
                          <span className="mt-[1px] w-[52px] shrink-0">
                            <SourceChip kind={ev.source} />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block text-sm leading-snug text-chalk">{ev.label}</span>
                            <span className="block text-2xs text-steel">{timeAgo(ev.minutesAgo)}</span>
                          </span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {panel === 'photos' ? (
                    <ul className="hair-t mt-4 space-y-2 pt-4">
                      {receipts.length === 0 ? (
                        <li className="text-sm text-fog">No receipt on file for this job yet.</li>
                      ) : (
                        receipts.map((r) => (
                          <li key={r.id} className="flex items-center justify-between gap-2 text-sm">
                            <span className="min-w-0 truncate text-chalk">{r.vendor}</span>
                            <span className="num shrink-0 text-2xs text-fog">
                              {usd(r.amount)} · {r.dayLabel}
                            </span>
                          </li>
                        ))
                      )}
                    </ul>
                  ) : null}

                  <div className="mt-5 flex flex-wrap items-center gap-2">
                    {(
                      [
                        { id: 'photos' as const, label: 'Photos' },
                        { id: 'timeline' as const, label: 'Timeline' },
                      ]
                    ).map((b) => (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => toggle(b.id)}
                        aria-pressed={panel === b.id}
                        className={cn(
                          'focus-ring hair min-h-[40px] rounded-[10px] px-3.5 py-2 text-sm transition-colors',
                          panel === b.id ? 'bg-soft-3 text-snow' : 'text-chalk hover:bg-soft',
                        )}
                      >
                        {b.label}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => {
                        setFlagJob(flagJob === job.id ? null : job.id)
                        setFlagText('')
                      }}
                      className="btn-ghost ml-auto h-[40px] px-3.5 text-sm"
                      aria-expanded={flagJob === job.id}
                    >
                      <Flag className="size-3.5 text-arc" aria-hidden />
                      Flag for office
                    </button>
                  </div>

                  {flagJob === job.id ? (
                    <form
                      className="mt-3"
                      onSubmit={(e) => {
                        e.preventDefault()
                        void submitFlag(job)
                      }}
                    >
                      <label className="sr-only" htmlFor={`owner-flag-${job.id}`}>
                        Flag {job.id} for the office
                      </label>
                      <textarea
                        id={`owner-flag-${job.id}`}
                        rows={2}
                        value={flagText}
                        onChange={(e) => setFlagText(e.target.value)}
                        placeholder="What should the office know?"
                        className="focus-ring hair w-full resize-none rounded-[12px] bg-soft-2 p-2.5 text-base leading-relaxed text-snow placeholder:text-steel"
                      />
                      <div className="mt-2 flex items-center justify-between gap-3">
                        <span className="text-2xs leading-snug text-steel">
                          Sent to the office with {job.id} attached.
                        </span>
                        <button
                          type="submit"
                          className="btn-bone h-[40px] shrink-0 px-4 text-sm"
                          disabled={!flagText.trim()}
                        >
                          Send to office
                        </button>
                      </div>
                    </form>
                  ) : null}
                </div>
              </article>
            )
          })}
        </div>

        {/* Pager */}
        <div className="mt-3 flex items-center justify-between px-1">
          <button
            type="button"
            onClick={() => goTo(index - 1)}
            disabled={index === 0}
            className="focus-ring hair inline-flex size-[48px] items-center justify-center rounded-full text-chalk transition-colors hover:bg-soft disabled:opacity-30"
            aria-label="Previous job"
          >
            <ChevronLeft className="size-4" aria-hidden />
          </button>
          <div className="flex items-center gap-1.5">
            {ordered.map((j, i) => (
              <button
                key={j.id}
                type="button"
                onClick={() => goTo(i)}
                aria-label={`Show ${j.id} ${j.name}`}
                aria-current={i === index ? 'true' : undefined}
                className={cn(
                  'h-[10px] rounded-full transition-all',
                  i === index ? 'w-7 bg-snow' : 'w-[10px] bg-soft-4 hover:bg-line-bold',
                )}
              />
            ))}
          </div>
          <button
            type="button"
            onClick={() => goTo(index + 1)}
            disabled={index === ordered.length - 1}
            className="focus-ring hair inline-flex size-[48px] items-center justify-center rounded-full text-chalk transition-colors hover:bg-soft disabled:opacity-30"
            aria-label="Next job"
          >
            <ChevronRight className="size-4" aria-hidden />
          </button>
        </div>

        {/* Flagged */}
        {ownerFlags.length > 0 ? (
          <section className="mt-6 px-1" aria-label="Flagged for the office">
            <Eyebrow>Flagged for the office</Eyebrow>
            <ul className="mt-3 space-y-3">
              {ownerFlags.map((f) => {
                const job = findJob(f.jobId)
                return (
                  <li key={f.id} className="hair rounded-[12px] bg-soft-2 px-4 py-3 text-sm">
                    <div className="flex items-center justify-between gap-2 text-2xs text-steel">
                      <span className="num">{job?.id ?? f.jobId.slice(0, 8)}</span>
                      <span className="num">{timeLabel(f.at)}</span>
                    </div>
                    <p className="mt-1 leading-snug text-chalk">{f.text}</p>
                  </li>
                )
              })}
            </ul>
          </section>
        ) : null}

        {/* Money found this week */}
        <section className="mt-6 px-1" aria-label="Money found this week">
          <div className="surface rounded-[20px] p-6">
            <Eyebrow>Money found this week</Eyebrow>
            <div className="num mt-2.5 text-5xl leading-none tracking-[-0.035em] font-normal text-snow">
              {usd(matched.total).replace('.00', '')}
            </div>
            <p className="mt-1.5 text-sm leading-relaxed text-fog">
              {matched.count} receipts and charges put on the right job.
            </p>
            <div className="hair-t mt-4 flex items-end justify-between gap-3 pt-4">
              <div>
                <div className="eyebrow flex items-center gap-1.5 text-steel">
                  <span aria-hidden className="hatch h-[7px] w-3.5 rounded-[2px]" />
                  Still at risk
                </div>
                <div className="num mt-1 text-xl leading-none text-chalk">{usd(atRisk)}</div>
              </div>
              <span className="max-w-[200px] text-right text-2xs leading-snug text-steel">
                clearing at the office
              </span>
            </div>
            {atRisk > 0 ? <div className="hatch-line mt-3 w-full" aria-hidden /> : <div className="mt-3 h-[4px] w-full rounded-[1px] bg-mint" aria-hidden />}
          </div>
        </section>
      </div>
    </div>
  )
}
