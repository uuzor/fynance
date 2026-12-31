'use client'

import Image from 'next/image'
import Link from 'next/link'
import { useEffect, useState } from 'react'
import {
  ChevronDown,
  ChevronRight,
  CornerDownLeft,
  ImageOff,
  Maximize2,
  MoreHorizontal,
  PanelRight,
  Plus,
  Trash2,
  TriangleAlert,
  X,
} from 'lucide-react'
import { WHY_OPTIONS, usd, type Candidate, type QueueItem } from '@/lib/data'
import { useJobs } from '@/lib/jobs-store'
import { cn } from '@/lib/utils'
import { useQueue } from '../queue-store'
import {
  CandidateReason,
  ConfidenceDots,
  Eyebrow,
  ItemStatusChip,
  Kbd,
  PaneHeader,
  SourceChip,
} from '../atoms'

export interface SplitRow {
  jobId: string
  amount: string
}

interface ItemPaneProps {
  item: QueueItem
  index: number
  count: number
  targetJobId: string | null
  onPickTarget: (jobId: string) => void
  onPreviewJob: (jobId: string) => void
  onConfirm: () => void
  onRequestReassign: () => void
  onRequestSplit: () => void
  onDismiss: () => void
  onWriteOff: () => void
  splitOpen: boolean
  splitRows: SplitRow[]
  onSplitRowsChange: (rows: SplitRow[]) => void
  onSplitConfirm: () => void
  onSplitCancel: () => void
  pickerOpen: boolean
  onPickerSelect: (jobId: string) => void
  onPickerCancel: () => void
  whyPrompt: { resolutionId: string; label: string } | null
  onWhy: (reason: string) => void
  onSkipWhy: () => void
  onNotice: (text: string) => void
  mobile?: boolean
  onRequestClose?: () => void
  onOpenActions?: () => void
  onOpenContext?: () => void
}

const CONFIDENCE_NOTE: Record<Candidate['confidence'], string> = {
  strong: 'Strong match',
  medium: 'Medium match',
  weak: 'Weak match',
}

function Field({
  label,
  value,
  onChange,
  onCommit,
  inputMode,
  disabled = false,
}: {
  label: string
  value: string
  onChange: (v: string) => void
  onCommit: () => void
  inputMode?: 'decimal'
  disabled?: boolean
}) {
  return (
    <label className="block">
      <span className="eyebrow block text-steel">{label}</span>
      <input
        value={value}
        inputMode={inputMode}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        onBlur={onCommit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            e.currentTarget.blur()
          }
        }}
        className="focus-ring -mx-1.5 mt-0.5 h-[40px] w-[calc(100%+12px)] rounded-[8px] bg-transparent px-1.5 text-base text-snow outline-none transition-colors hover:bg-soft-2 focus:bg-soft disabled:cursor-not-allowed disabled:text-steel disabled:hover:bg-transparent"
      />
    </label>
  )
}

export function ItemPane(props: ItemPaneProps) {
  const {
    item,
    index,
    count,
    targetJobId,
    onPickTarget,
    onPreviewJob,
    onConfirm,
    onRequestReassign,
    onRequestSplit,
    onDismiss,
    onWriteOff,
    splitOpen,
    splitRows,
    onSplitRowsChange,
    onSplitConfirm,
    onSplitCancel,
    pickerOpen,
    onPickerSelect,
    onPickerCancel,
    whyPrompt,
    onWhy,
    onSkipWhy,
    onNotice,
    mobile = false,
    onRequestClose,
    onOpenActions,
    onOpenContext,
  } = props

  const { state, correctField, nudgeItem } = useQueue()
  const { jobs, findJob } = useJobs()
  const [draft, setDraft] = useState(item.fields)
  const [zoom, setZoom] = useState(false)

  useEffect(() => {
    setDraft(item.fields)
  }, [item.id, item.fields])

  useEffect(() => {
    if (!zoom) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setZoom(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [zoom])

  const edits = state.corrections.filter((c) => c.itemId === item.id)
  const isDuplicate = item.status === 'duplicate'
  const isLabour = item.kind === 'time_entry'
  const canSplit = !isLabour && !isDuplicate
  const targetCandidate = item.candidates.find((c) => c.jobId === targetJobId)
  const targetJob = targetJobId ? findJob(targetJobId) : undefined

  const commit = async (field: 'vendor' | 'amount' | 'date') => {
    const value = draft[field]
    if (value.trim() === item.fields[field]) return
    if (await correctField(item.id, field, value)) {
      onNotice(`Corrected ${field} — saved`)
    }
  }

  /* ── split math ── */
  const splitTotal = splitRows.reduce((s, r) => s + (Number(r.amount) || 0), 0)
  const splitDiff = Math.round((item.amount - splitTotal) * 100) / 100
  const splitJobs = splitRows.map((r) => r.jobId)
  const splitProblems: string[] = []
  if (Math.abs(splitDiff) > 0.004) {
    splitProblems.push(splitDiff > 0 ? `${usd(splitDiff)} left to place` : `${usd(Math.abs(splitDiff))} over the total`)
  }
  if (splitRows.some((r) => !(Number(r.amount) > 0))) splitProblems.push('every job needs an amount')
  if (new Set(splitJobs).size !== splitJobs.length) splitProblems.push('the same job is listed twice')
  if (splitRows.length < 2) splitProblems.push('split needs at least two jobs')
  const splitValid = splitProblems.length === 0

  const updateRow = (i: number, patch: Partial<SplitRow>) => {
    onSplitRowsChange(splitRows.map((r, idx) => (idx === i ? { ...r, ...patch } : r)))
  }

  /* ── action bar copy ── */
  let reasonLine: React.ReactNode
  if (isDuplicate && item.duplicateOf) {
    reasonLine = (
      <>
        Duplicate of <span className="num text-chalk">{item.duplicateOf.ref}</span> · {item.duplicateOf.vendor}{' '}
        {usd(item.duplicateOf.amount)} · {item.duplicateOf.dayLabel}, on {findJob(item.duplicateOf.jobId)?.id ?? item.duplicateOf.jobId.slice(0, 8)}.
      </>
    )
  } else if (!targetJobId || !targetJob) {
    reasonLine = item.waitingOn
      ? `Waiting on ${item.waitingOn.name.split(' ')[0]} since ${item.waitingOn.askedAt}. Pick a job (1–${item.candidates.length}) to assign it now.`
      : isLabour
        ? 'Pick a job with Reassign to place this labour entry.'
        : item.candidates.length > 0
          ? `Pick a suggested job (1–${item.candidates.length}) to enable confirm.`
          : 'No suggested job — press R to pick one.'
  } else {
    reasonLine = (
      <>
        {targetCandidate?.confidence === 'strong'
          ? '↵ confirms to '
          : '↵ assigns to '}
        <span className="text-chalk">
          {targetJob.id} {targetJob.name}
        </span>
        {targetCandidate?.reasons[0] ? ` · ${targetCandidate.reasons[0]}` : ''}
        {item.caution && targetCandidate && item.candidates[0]?.jobId === targetJobId ? (
          <>
            {' · '}
            <span className="inline-flex items-center gap-1 text-coral">
              <TriangleAlert className="size-3" aria-hidden />
              {item.caution}
            </span>
          </>
        ) : null}
      </>
    )
  }

  const assignJobIds = item.duplicateOf ? [item.duplicateOf.jobId, ...item.candidates.map((c) => c.jobId)] : item.candidates.map((c) => c.jobId)

  return (
    <section className="flex min-h-0 flex-1 flex-col bg-graphite" aria-label="The item">
      {mobile ? (
        <div className="flex h-[18px] shrink-0 items-center justify-center">
          <span className="h-[4px] w-10 rounded-full bg-soft-4" aria-hidden />
        </div>
      ) : null}
      <PaneHeader
        className={mobile ? 'h-[60px] px-4' : undefined}
        left={
          <>
            {mobile ? null : <Eyebrow>The item</Eyebrow>}
            <ItemStatusChip status={item.status} />
          </>
        }
        right={
          <>
            {!mobile && onOpenContext ? (
              <button
                type="button"
                onClick={onOpenContext}
                aria-label={
                  targetJob ? `Open job context for ${targetJob.id} ${targetJob.name}` : 'Open job context'
                }
                className="focus-ring hair inline-flex h-[34px] items-center gap-1.5 rounded-[10px] px-2.5 text-xs text-chalk transition-colors hover:bg-soft hover:text-snow"
              >
                <PanelRight className="size-4 shrink-0 text-fog" aria-hidden />
                Job context
                {targetJob ? <span className="num text-steel">{targetJob.id}</span> : null}
              </button>
            ) : null}
            <span className="num text-sm text-steel">
              {index + 1} of {count}
            </span>
            {mobile && onRequestClose ? (
              <button
                type="button"
                onClick={onRequestClose}
                aria-label="Close item"
                className="focus-ring -mr-1.5 inline-flex size-[44px] items-center justify-center rounded-[10px] text-fog transition-colors hover:bg-soft hover:text-snow"
              >
                <X className="size-5" aria-hidden />
              </button>
            ) : null}
          </>
        }
      />

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[840px] px-4 pt-5 pb-3 sm:px-6 sm:pt-6">
          {/* Headline */}
          <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
            <div className="min-w-0">
              <div className="num text-4xl leading-none font-normal tracking-[-0.035em] text-snow sm:text-5xl">
                {usd(item.amount)}
              </div>
              <div className="mt-1 text-lg text-chalk">
                {item.vendor}
                <span className="text-steel"> · </span>
                <span className="text-fog">{item.dateLabel}</span>
              </div>
            </div>
            <div className="flex flex-col items-start gap-0.5 text-2xs text-steel sm:items-end">
              <span className="inline-flex items-center gap-1.5">
                <SourceChip kind={item.source} />
                {item.messageCaption ?? (item.qbo ? `QuickBooks purchase · ${item.qbo.id}` : item.sender?.name)}
              </span>
              <span className="num">arrived {item.arrivalLabel}</span>
            </div>
          </div>

          {/* Job context shortcut — desktop opens the same panel from the pane header */}
          {mobile && targetJob ? (
            <button
              type="button"
              onClick={onOpenContext}
              className="focus-ring hair mt-4 flex w-full items-center gap-3 rounded-[12px] bg-soft-2 px-3.5 py-3 text-left transition-colors hover:bg-soft"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate text-base text-snow">
                  {targetJob.id} · {targetJob.name}
                </span>
                <span className="num block truncate text-xs text-fog">
                  est {usd(targetJob.estimate).replace('.00', '')} · {targetJob.status} · view money &amp; pace
                </span>
              </span>
              <ChevronRight className="size-4 shrink-0 text-steel" aria-hidden />
            </button>
          ) : null}

          {/* Evidence */}
          <div className="mt-4 grid grid-cols-1 gap-4 sm:mt-5 sm:grid-cols-[248px_minmax(0,1fr)]">
            {item.receipt ? (
              <button
                type="button"
                onClick={() => setZoom(true)}
                className="focus-ring hair group relative h-[180px] w-full overflow-hidden rounded-[12px] bg-charcoal sm:h-[220px]"
                aria-label={`Enlarge receipt photo for ${item.vendor}`}
              >
                <Image
                  src={item.receipt}
                  alt={item.receiptAlt ?? `Receipt for ${item.vendor}`}
                  fill
                  sizes="200px"
                  className="object-cover object-top transition-transform duration-300 group-hover:scale-[1.02]"
                />
                <span className="absolute bottom-1.5 left-1.5 rounded-[6px] bg-black/60 px-1.5 py-0.5 text-2xs text-chalk backdrop-blur-sm">
                  Receipt photo
                </span>
                <span className="absolute top-1.5 right-1.5 flex size-6 items-center justify-center rounded-[8px] bg-black/55 text-chalk opacity-0 backdrop-blur-sm transition-opacity group-hover:opacity-100">
                  <Maximize2 className="size-3" aria-hidden />
                </span>
              </button>
            ) : (
              <div className="hair flex h-[140px] w-full flex-col items-center justify-center gap-2 rounded-[12px] bg-soft-2 px-3 text-center sm:h-[220px]">
                <ImageOff className="size-4 text-steel" aria-hidden />
                <span className="text-xs leading-snug text-fog">{item.receiptNote ?? 'No receipt photo yet.'}</span>
              </div>
            )}

            <div className="min-w-0">
              <div className="mb-1.5 flex items-center justify-between">
                <Eyebrow>{isLabour ? 'Timesheet' : 'Extracted'}</Eyebrow>
                <span className="text-2xs text-steel">{isLabour ? 'read-only' : 'edit any field'}</span>
              </div>
              <div className="space-y-1.5">
                <Field
                  label={isLabour ? 'Worker' : 'Vendor'}
                  value={draft.vendor}
                  disabled={isLabour}
                  onChange={(v) => setDraft((d) => ({ ...d, vendor: v }))}
                  onCommit={() => commit('vendor')}
                />
                <div className="grid grid-cols-2 gap-2.5">
                  <Field
                    label={isLabour ? 'Labour cost' : 'Amount'}
                    value={draft.amount}
                    inputMode="decimal"
                    disabled={isLabour}
                    onChange={(v) => setDraft((d) => ({ ...d, amount: v }))}
                    onCommit={() => commit('amount')}
                  />
                  <Field
                    label="Date"
                    value={draft.date}
                    disabled={isLabour}
                    onChange={(v) => setDraft((d) => ({ ...d, date: v }))}
                    onCommit={() => commit('date')}
                  />
                </div>
              </div>
              <div className="mt-2.5 space-y-1 text-2xs leading-relaxed text-steel">
                {item.qbo ? (
                  <p className="flex items-center gap-1.5">
                    <SourceChip kind="qbo" />
                    <span className="num text-fog">{item.qbo.id}</span> · synced {item.qbo.synced}
                  </p>
                ) : isLabour ? (
                  <p>Imported from Jobber timesheets. Assign it to the job it belongs to.</p>
                ) : (
                  <p>{item.receipt ? 'Read from the receipt photo' : 'Read from the message — no photo to read'}</p>
                )}
                {item.receipt && item.receiptNote ? <p>{item.receiptNote}</p> : null}
                {edits.length > 0 ? (
                  <p className="text-ash">
                    {edits.length} correction{edits.length > 1 ? 's' : ''} · audited{' '}
                    <span className="num">{edits[edits.length - 1].at}</span>
                  </p>
                ) : null}
              </div>
            </div>
          </div>

          {/* Original message / waiting / duplicate */}
          <div className="mt-4 space-y-3">
            {item.message ? (
              <div>
                <Eyebrow>Original message</Eyebrow>
                <blockquote className="mt-2 border-l-2 border-line-strong pl-3 text-lg leading-snug text-snow">
                  “{item.message}”
                </blockquote>
                <div className="mt-2 flex items-center justify-between gap-2 text-2xs text-steel">
                  <span>{item.messageCaption}</span>
                  {item.threadHref ? (
                    <Link href={item.threadHref} className="focus-ring num rounded-[6px] text-arc hover:underline">
                      open thread ▸
                    </Link>
                  ) : null}
                </div>
              </div>
            ) : item.qbo ? (
              <div>
                <Eyebrow>Source</Eyebrow>
                <p className="mt-2 text-base leading-snug text-chalk">
                  Card purchase imported from QuickBooks. No message or receipt came with it.
                </p>
                <div className="mt-1.5 flex items-center gap-3 text-2xs text-steel">
                  <span className="num">{item.qbo.id}</span>
                  <span>synced {item.qbo.synced}</span>
                  {item.threadHref ? (
                    <Link href={item.threadHref} className="focus-ring num rounded-[6px] text-arc hover:underline">
                      open thread ▸
                    </Link>
                  ) : null}
                </div>
              </div>
            ) : isLabour ? (
              <div>
                <Eyebrow>Source</Eyebrow>
                <p className="mt-2 text-base leading-snug text-chalk">
                  Timesheet from Jobber. No job was attached, so the labour cost has nowhere to land.
                </p>
              </div>
            ) : null}

            {item.waitingOn ? (
              <div className="hair rounded-[12px] bg-soft-2 px-3 py-2.5">
                <div className="flex items-center gap-2 text-2xs text-steel">
                  <span className="inline-flex size-[7px] rounded-full" style={{ boxShadow: 'inset 0 0 0 1px #9d9e9f' }} aria-hidden />
                  Waiting on {item.waitingOn.name} — asked {item.waitingOn.askedAt}
                </div>
                <p className="mt-1.5 text-base leading-snug text-chalk">{item.waitingOn.question}</p>
                <div className="mt-2 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void nudgeItem(item.id)}
                    className="focus-ring hair h-[36px] rounded-[8px] px-2 text-xs text-chalk transition-colors hover:bg-soft"
                  >
                    Remind once
                  </button>
                  <span className="text-2xs text-steel">no reply yet</span>
                </div>
              </div>
            ) : null}

            {item.duplicateOf ? (
              <div className="hair rounded-[12px] bg-soft-2 px-3 py-2.5">
                <div className="flex items-center gap-2 text-2xs text-steel">
                  <span className="hatch-line w-4" aria-hidden />
                  Same vendor, card and amount as the charge below
                </div>
                <div className="mt-1.5 flex items-center justify-between gap-2 text-base">
                  <span className="text-chalk">
                    {item.duplicateOf.vendor} {usd(item.duplicateOf.amount)} · {item.duplicateOf.dayLabel}
                  </span>
                  {item.duplicateOf.jobId ? (
                    <Link
                      href={`/app/jobs/${item.duplicateOf.jobId}`}
                      className="focus-ring num rounded-[6px] text-arc hover:underline"
                    >
                      {item.duplicateOf.ref} · on{' '}
                      {findJob(item.duplicateOf.jobId)?.id ??
                        item.duplicateOf.jobId.slice(0, 8)}{' '}
                      ▸
                    </Link>
                  ) : (
                    <span className="num text-2xs text-steel">{item.duplicateOf.ref}</span>
                  )}
                </div>
              </div>
            ) : null}
          </div>

          {/* Suggestions / picker / split */}
          <div id={mobile ? 'mobile-item-actions' : undefined} className="mt-5 scroll-mt-2">
            {splitOpen ? (
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <Eyebrow>Split across jobs</Eyebrow>
                  <span className="text-sm text-steel">
                    total <span className="num text-chalk">{usd(item.amount)}</span>
                  </span>
                </div>
                <div className="hair space-y-2 rounded-[12px] p-3">
                  {splitRows.map((row, i) => (
                    <div key={i} className="flex items-center gap-2">
                      <select
                        value={row.jobId}
                        onChange={(e) => updateRow(i, { jobId: e.target.value })}
                        aria-label={`Job for split line ${i + 1}`}
                        className="focus-ring h-[48px] min-w-0 flex-1 rounded-[10px] bg-charcoal px-2 text-base text-snow"
                      >
                        {jobs.map((j) => (
                          <option key={j.uuid ?? j.id} value={j.uuid ?? j.id}>
                            {j.id} · {j.name}
                          </option>
                        ))}
                      </select>
                      <div className="relative w-[92px] shrink-0 sm:w-[150px]">
                        <span className="absolute top-1/2 left-2 -translate-y-1/2 text-base text-steel">$</span>
                        <input
                          value={row.amount}
                          inputMode="decimal"
                          onChange={(e) => updateRow(i, { amount: e.target.value.replace(/[^0-9.]/g, '') })}
                          aria-label={`Amount for split line ${i + 1}`}
                          className="focus-ring num h-[48px] w-full rounded-[10px] bg-charcoal pr-2 pl-5 text-right text-base text-snow"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => onSplitRowsChange(splitRows.filter((_, idx) => idx !== i))}
                        disabled={splitRows.length <= 2}
                        className="focus-ring btn-quiet h-[48px] w-[36px] shrink-0 justify-center px-0 disabled:opacity-30"
                        aria-label={`Remove split line ${i + 1}`}
                      >
                        <Trash2 className="size-3.5" aria-hidden />
                      </button>
                    </div>
                  ))}
                  <div className="flex items-center justify-between pt-1">
                    <button
                      type="button"
                      onClick={() =>
                        onSplitRowsChange([
                          ...splitRows,
                          {
                            jobId:
                              jobs.find(
                                (job) =>
                                  !splitRows.some(
                                    (row) => row.jobId === (job.uuid ?? job.id),
                                  ),
                              )?.uuid ??
                              jobs[0]?.uuid ??
                              jobs[0]?.id ??
                              '',
                            amount: '',
                          },
                        ])
                      }
                      disabled={splitRows.length >= jobs.length}
                      className="btn-quiet h-[42px] px-1.5 text-sm text-chalk"
                    >
                      <Plus className="size-3.5" aria-hidden />
                      Add job
                    </button>
                    <span className={cn('num text-sm', splitValid ? 'text-mint' : 'text-coral')}>
                      {splitValid ? 'adds up' : splitProblems[0]}
                    </span>
                  </div>
                </div>
                <p className="mt-2 text-sm leading-snug text-steel">
                  Each line becomes its own cost record.
                </p>
              </div>
            ) : pickerOpen ? (
              <div>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <Eyebrow>Move to another job</Eyebrow>
                  <span className="flex items-center gap-1.5 text-sm text-steel">
                    <span className="hidden items-center gap-1.5 sm:inline-flex">
                      press a number <Kbd>esc</Kbd>
                    </span>
                    <button
                      type="button"
                      onClick={onPickerCancel}
                      className="focus-ring h-[40px] rounded-[8px] px-2.5 text-sm text-chalk transition-colors hover:bg-soft"
                    >
                      Cancel
                    </button>
                  </span>
                </div>
                <ul className="hair rounded-[12px] p-1.5">
                  {jobs.map((j, i) => {
                    const jobId = j.uuid ?? j.id
                    const cand = item.candidates.find((c) => c.jobId === jobId)
                    return (
                      <li key={jobId}>
                        <button
                          type="button"
                          onClick={() => onPickerSelect(jobId)}
                          onMouseEnter={() => onPreviewJob(jobId)}
                          className="focus-ring flex w-full items-center gap-2.5 rounded-[9px] px-2.5 py-3 text-left transition-colors hover:bg-soft"
                        >
                          <span className="kbd">{i + 1}</span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-base text-snow">
                              {j.id} · {j.name}
                            </span>
                            <span className="block truncate text-sm text-fog">
                              {j.customer} · {j.address} · {j.status}
                            </span>
                          </span>
                          {cand ? <ConfidenceDots level={cand.confidence} /> : null}
                        </button>
                      </li>
                    )
                  })}
                </ul>
              </div>
            ) : (
              <div>
                <div className="mb-2.5 flex items-center justify-between">
                  <Eyebrow>
                    {isDuplicate ? 'Possible job' : isLabour ? 'Assign to a job' : 'Suggested jobs'}
                  </Eyebrow>
                </div>
                <div className="space-y-3">
                  {item.candidates.map((c, i) => {
                    const job = findJob(c.jobId)
                    const isTarget = targetJobId === c.jobId
                    return (
                      <div
                        key={c.jobId}
                        onMouseEnter={() => onPreviewJob(c.jobId)}
                        onClick={() => onPickTarget(c.jobId)}
                        role="button"
                        tabIndex={0}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault()
                            onPickTarget(c.jobId)
                          }
                        }}
                        aria-pressed={isTarget}
                        className={cn(
                          'focus-ring cursor-pointer rounded-[12px] p-3.5 transition-colors',
                          isTarget ? 'bg-soft' : 'bg-soft-2 hover:bg-soft-2',
                        )}
                        style={{
                          boxShadow: isTarget
                            ? '0 0 0 0.75px var(--signal-ring), inset 0 1px 0 var(--line)'
                            : '0 0 0 0.5px var(--line)',
                        }}
                      >
                        <div className="flex items-start gap-2.5">
                          <span
                            className={cn(
                              'num mt-[1px] inline-flex size-[22px] shrink-0 items-center justify-center rounded-[7px] text-2xs',
                              isTarget ? 'bg-bone text-ink' : 'bg-soft text-ash',
                            )}
                          >
                            {i + 1}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate text-base font-[450] text-snow">
                                {job?.id ?? c.reference ?? c.jobNumber ?? c.jobId.slice(0, 8)}{' '}
                                {job?.name ?? c.label ?? 'Job'}
                              </span>
                              <ConfidenceDots level={c.confidence} />
                            </div>
                            <div className="mt-0.5 text-2xs text-steel">
                              {job
                                ? `${job.customer} · ${job.address} · ${job.statusNote}`
                                : c.customer ?? 'Open the job to see its details'}
                            </div>
                            <div className="mt-2">
                              <CandidateReason candidate={c} />
                            </div>
                          </div>
                        </div>
                        <div className="mt-2.5 flex items-center justify-between gap-2 pl-[34px]">
                          <span className="text-2xs text-steel">{CONFIDENCE_NOTE[c.confidence]}</span>
                          {isTarget ? (
                            <span className="inline-flex items-center gap-1 text-2xs text-snow">
                              <CornerDownLeft className="size-3" aria-hidden />
                              ready to confirm
                            </span>
                          ) : (
                            <span className="num text-2xs text-steel">Press {i + 1}</span>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
                {assignJobIds.length === 0 ? (
                  <p className="mt-2 text-sm text-fog">No candidate jobs. Press R to pick one.</p>
                ) : null}
              </div>
            )}
          </div>
        </div>
        <div className="h-4" />
      </div>

      {/* Why was this wrong? */}
      {whyPrompt ? (
        <div className="hair-b enter-up bg-soft-2 px-6 py-3">
          <div className="mx-auto flex w-full max-w-[840px] flex-wrap items-center gap-x-2 gap-y-2">
          <span className="mr-1 shrink-0 text-sm text-chalk" title={whyPrompt.label}>
            Why was that wrong?
          </span>
          {WHY_OPTIONS.map((reason) => (
            <button
              key={reason}
              type="button"
              onClick={() => onWhy(reason)}
              className="focus-ring hair h-[44px] shrink-0 rounded-[10px] px-3 text-sm whitespace-nowrap text-chalk transition-colors hover:bg-soft hover:text-snow"
            >
              {reason}
            </button>
          ))}
          <button type="button" onClick={onSkipWhy} className="btn-quiet ml-auto h-[44px] shrink-0 px-3 text-sm text-fog">
            Skip
          </button>
          </div>
        </div>
      ) : null}

      {/* Action bar */}
      {splitOpen ? (
        <div className="hair-t sticky bottom-0 z-10 flex shrink-0 flex-wrap items-center justify-between gap-3 bg-graphite px-4 py-3.5 sm:px-6 sm:py-4 lg:static">
          <span className={cn('num text-sm', splitValid ? 'text-fog' : 'text-coral')}>
            {splitValid ? `${splitRows.length} cost records · totals ${usd(item.amount)}` : splitProblems[0]}
          </span>
          <div className="flex items-center gap-2">
            <button type="button" className="btn-ghost" onClick={onSplitCancel}>
              Cancel <span className="hidden sm:inline-flex"><Kbd>esc</Kbd></span>
            </button>
            <button type="button" className="btn-bone" onClick={onSplitConfirm} disabled={!splitValid}>
              Confirm split <span className="num hidden text-sm text-ink/55 sm:inline">↵</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="hair-t sticky bottom-0 z-10 shrink-0 bg-graphite px-4 py-3 sm:px-6 sm:py-4 lg:static">
          <div className="mx-auto w-full max-w-[840px]">
          {mobile ? (
            pickerOpen ? (
              <button
                type="button"
                onClick={onPickerCancel}
                className="btn-ghost h-[46px] w-full text-sm"
              >
                Cancel
              </button>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  className="btn-bone h-[46px] min-w-0 flex-1 px-3 text-sm"
                  onClick={isDuplicate ? onDismiss : onConfirm}
                  disabled={!isDuplicate && !targetJobId}
                >
                  <span className="truncate">
                    {isDuplicate
                      ? 'Dismiss duplicate'
                      : targetJobId
                        ? `Confirm to ${targetJob?.id ?? targetJobId.slice(0, 8)}`
                        : 'Confirm'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={onOpenActions}
                  className="btn-ghost h-[46px] shrink-0 gap-1.5 px-3 text-sm"
                >
                  <MoreHorizontal className="size-[20px]" aria-hidden />
                  Actions
                </button>
              </div>
            )
          ) : (
            <>
              <div className="flex items-center gap-2 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible sm:pb-0">
                {isDuplicate ? (
                  <button
                    type="button"
                    className="btn-bone h-[42px] shrink-0 px-4 text-sm sm:h-[46px] sm:px-5 sm:text-base"
                    onClick={onDismiss}
                  >
                    Dismiss duplicate <span className="num hidden text-sm text-ink/55 sm:inline">D</span>
                  </button>
                ) : targetJobId ? (
                  <button
                    type="button"
                    className="btn-bone h-[42px] shrink-0 px-4 text-sm sm:h-[46px] sm:px-5 sm:text-base"
                    onClick={onConfirm}
                  >
                    Confirm to {targetJob?.id ?? targetJobId.slice(0, 8)}{' '}
                    <span className="num hidden text-sm text-ink/55 sm:inline">↵</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn-bone h-[42px] shrink-0 px-4 text-sm sm:h-[46px] sm:px-5 sm:text-base"
                    onClick={onConfirm}
                    disabled
                  >
                    Confirm <span className="num hidden text-sm text-ink/55 sm:inline">↵</span>
                  </button>
                )}
                <button
                  type="button"
                  className="btn-ghost h-[42px] shrink-0 px-3.5 text-sm sm:h-[46px] sm:px-4 sm:text-base"
                  onClick={onRequestReassign}
                >
                  Reassign <span className="hidden sm:inline-flex"><Kbd>R</Kbd></span>
                </button>
                {canSplit ? (
                  <button
                    type="button"
                    className="btn-ghost h-[42px] shrink-0 px-3.5 text-sm sm:h-[46px] sm:px-4 sm:text-base"
                    onClick={onRequestSplit}
                  >
                    Split <span className="hidden sm:inline-flex"><Kbd>S</Kbd></span>
                  </button>
                ) : null}
                {!isDuplicate ? (
                  <button
                    type="button"
                    className="btn-ghost h-[42px] shrink-0 px-3.5 text-sm sm:h-[46px] sm:px-4 sm:text-base"
                    onClick={onDismiss}
                  >
                    Dismiss <span className="hidden sm:inline-flex"><Kbd>D</Kbd></span>
                  </button>
                ) : null}
              </div>
              <div className="mt-2.5 hidden items-start justify-between gap-4 sm:flex">
                <p className="text-sm leading-relaxed text-fog">{reasonLine}</p>
                {!isDuplicate ? (
                  <button
                    type="button"
                    onClick={onWriteOff}
                    className="focus-ring btn-quiet h-[36px] shrink-0 px-3 text-xs text-ash hover:text-snow"
                  >
                    Write off <Kbd>W</Kbd>
                  </button>
                ) : null}
              </div>
            </>
          )}
          </div>
        </div>
      )}

      {zoom && item.receipt ? (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/85 p-5"
          role="dialog"
          aria-modal="true"
          aria-label={`Receipt photo for ${item.vendor}`}
          onClick={() => setZoom(false)}
        >
          <div
            className="hair relative h-[82vh] w-full max-w-[680px] overflow-hidden rounded-[16px] bg-void"
            onClick={(e) => e.stopPropagation()}
          >
            <Image
              src={item.receipt}
              alt={item.receiptAlt ?? `Receipt for ${item.vendor}`}
              fill
              sizes="540px"
              className="object-contain"
            />
            <button
              type="button"
              onClick={() => setZoom(false)}
              className="focus-ring absolute top-2 right-2 inline-flex size-8 items-center justify-center rounded-[10px] bg-black/60 text-snow backdrop-blur-sm"
              aria-label="Close receipt photo"
            >
              <X className="size-4" aria-hidden />
            </button>
          </div>
        </div>
      ) : null}
    </section>
  )
}

export function QueueEmpty() {
  return (
    <section className="flex min-h-0 flex-col items-center justify-center bg-graphite px-8 py-16 text-center" aria-label="Queue clear">
      <Eyebrow>Queue clear</Eyebrow>
      <h2 className="mt-2.5 max-w-[24ch] text-3xl leading-[1.15] font-normal tracking-[-0.03em] text-balance text-snow">
        Nothing is waiting on a person.
      </h2>
      <p className="mt-2 max-w-[44ch] text-base leading-relaxed text-fog">
        Everything today is matched or written off.
      </p>
      <Link href="/app/today?tab=close-day" className="btn-bone mt-5">
        Close the day
      </Link>
      <ChevronDown className="mt-8 size-4 text-steel" aria-hidden />
    </section>
  )
}
