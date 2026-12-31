'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { ChevronRight, Plus, RefreshCw, TriangleAlert } from 'lucide-react'
import { ApiError } from '@/lib/api'
import { cn } from '@/lib/utils'
import { useJobs } from '@/lib/jobs-store'
import { Spinner } from '../auth/field'
import { useQueue } from '../queue-store'
import { MoneyBar } from '../atoms'
import { PageHeader } from '../page-header'
import { JobDossierSheet } from './job-dossier-sheet'
import { NewJobDialog } from './new-job-dialog'

export function JobsView() {
  const {
    jobs,
    loading,
    error,
    connection,
    connectionLoaded,
    importing,
    importJobs,
    findJob,
    ledger: toLedger,
  } = useJobs()
  const { pushToast } = useQueue()
  const [filter, setFilter] = useState<'all' | 'risk'>('all')
  const [openId, setOpenId] = useState<string | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const handledReturn = useRef(false)

  const rows = jobs.map((job) => ({ job, ledger: toLedger(job) }))
  const isAtRisk = (r: (typeof rows)[number]) =>
    r.job.flags.length > 0 || r.ledger.burning || r.ledger.materialPct > 100
  const atRiskCount = rows.filter(isAtRisk).length
  const visible = filter === 'risk' ? rows.filter(isAtRisk) : rows

  const runImport = useCallback(async () => {
    try {
      const stats = await importJobs()
      if (stats) {
        const changed = stats.created + stats.updated
        pushToast(
          stats.fetched === 0
            ? 'No jobs found in Jobber.'
            : `${changed} job${changed === 1 ? '' : 's'} imported from Jobber.`,
        )
      }
    } catch (cause) {
      pushToast(cause instanceof ApiError ? cause.message : 'Could not import jobs from Jobber.')
    }
  }, [importJobs, pushToast])

  useEffect(() => {
    if (!connectionLoaded || handledReturn.current) return
    const params = new URLSearchParams(window.location.search)
    const status = params.get('status')
    if (!status) return
    handledReturn.current = true
    params.delete('status')
    const query = params.toString()
    window.history.replaceState(null, '', `/app/jobs${query ? `?${query}` : ''}`)
    if (status === 'connected' && connection) {
      void runImport()
    } else if (status === 'connected') {
      pushToast('Jobber connected. Import will be available in a moment.')
    } else if (status === 'denied') {
      pushToast('Jobber connection was cancelled.')
    } else {
      pushToast('Jobber connection failed. Check provider settings and try again.')
    }
  }, [connection, connectionLoaded, pushToast, runImport])

  const openJob = (uuid: string | undefined) => {
    if (uuid) setOpenId(uuid)
  }

  return (
    <div className="mx-auto max-w-[1080px] pb-16">
      <PageHeader
        eyebrow="Portfolio"
        info="Jobs and crew are read from Jobber. Scheduling stays in Jobber; the money side lives here."
        right={
          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="btn-bone h-[34px] gap-1.5 px-3 text-sm"
            >
              <Plus className="size-3.5" aria-hidden />
              New job
            </button>
            <button
              type="button"
              onClick={() => void runImport()}
              disabled={importing || !connectionLoaded}
              className="btn-ghost h-[34px] gap-1.5 px-3 text-sm disabled:opacity-60"
            >
              {importing ? (
                <Spinner className="size-3.5" />
              ) : (
                <RefreshCw className="size-3.5" aria-hidden />
              )}
              {importing ? 'Importing…' : connection ? 'Import from Jobber' : 'Connect Jobber'}
            </button>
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
          </div>
        }
      />

      {error ? <p className="px-3 pb-3 text-sm text-coral sm:px-5">{error}</p> : null}

      <div className="space-y-2 px-3 sm:px-5">
        {visible.map(({ job, ledger }) => {
          const flagged = job.flags.length > 0
          const burning = ledger.burning || ledger.materialPct > 100
          const spentPct = job.estimate > 0 ? Math.round((ledger.known / job.estimate) * 100) : 0
          const key = job.uuid ?? job.id

          return (
            <article
              key={key}
              className="rounded-[16px] bg-graphite transition-colors"
              style={{ boxShadow: 'inset 0 0 0 0.5px var(--line)' }}
            >
              <button
                type="button"
                onClick={() => openJob(job.uuid)}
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

        {visible.length === 0 && loading ? (
          <p className="px-1 py-8 text-base text-fog">Loading jobs…</p>
        ) : null}
        {visible.length === 0 && !loading && jobs.length === 0 ? (
          <section className="surface rounded-[16px] px-6 py-10 text-center">
            <h2 className="text-xl font-[450] tracking-[-0.022em] text-snow">Create your first job</h2>
            <p className="mx-auto mt-2 max-w-[440px] text-sm leading-relaxed text-fog">
              Add a job manually, or connect Jobber and import the jobs already in the field.
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              <button
                type="button"
                onClick={() => setCreateOpen(true)}
                className="btn-bone h-[38px] gap-1.5 px-4 text-sm"
              >
                <Plus className="size-3.5" aria-hidden />
                Create a job
              </button>
              <button
                type="button"
                onClick={() => void runImport()}
                disabled={importing || !connectionLoaded}
                className="btn-ghost h-[38px] gap-1.5 px-4 text-sm disabled:opacity-60"
              >
                {importing ? (
                  <Spinner className="size-3.5" />
                ) : (
                  <RefreshCw className="size-3.5" aria-hidden />
                )}
                {importing ? 'Importing…' : connection ? 'Import from Jobber' : 'Connect Jobber'}
              </button>
            </div>
          </section>
        ) : null}
        {visible.length === 0 && !loading && jobs.length > 0 ? (
          <p className="px-1 py-8 text-base text-fog">No jobs at risk right now.</p>
        ) : null}
      </div>

      <JobDossierSheet
        jobId={openId}
        onOpenChange={(open) => {
          if (!open) setOpenId(null)
        }}
      />

      <NewJobDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreated={(job) => {
          pushToast(`${job.id} created.`)
          if (job.uuid) setOpenId(job.uuid)
          else {
            const saved = findJob(job.id)
            if (saved?.uuid) setOpenId(saved.uuid)
          }
        }}
      />
    </div>
  )
}
