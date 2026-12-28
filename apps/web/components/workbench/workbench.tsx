'use client'

import { useRouter } from 'next/navigation'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRightLeft, ChevronDown, ChevronLeft, CircleSlash, Layers, Split, Trash2 } from 'lucide-react'
import { usd, type QueueItem } from '@/lib/data'
import { useJobs } from '@/lib/jobs-store'
import { cn } from '@/lib/utils'
import { isStrong, useQueue, type Allocation } from '../queue-store'
import { Eyebrow, ItemStatusChip, Kbd, PaneHeader, SourceChip } from '../atoms'
import { RiskSheet } from '../risk-sheet'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { ContextPane } from './context-pane'
import { ItemPane, QueueEmpty, type SplitRow } from './item-pane'

function defaultTarget(item: QueueItem | null): string | null {
  if (!item || item.status === 'duplicate') return null
  const top = item.candidates[0]
  return top?.confidence === 'strong' ? top.jobId : null
}

export function Workbench() {
  const router = useRouter()
  const {
    state,
    atRisk,
    openCount,
    strongItems,
    matched,
    decide,
    undo,
    setWhy,
    flushBuffer,
    pushToast,
    loading,
    error,
    refresh,
  } = useQueue()
  const { jobs, findJob, refreshJob } = useJobs()

  const items = state.open
  const buffered = state.buffered

  const [selectedId, setSelectedId] = useState<string>(items[0]?.id ?? '')
  const selected = items.find((i) => i.id === selectedId) ?? items[0] ?? null
  const selectedIndex = selected ? items.findIndex((i) => i.id === selected.id) : -1

  const [targetSel, setTargetSel] = useState<{ itemId: string; jobId: string } | null>(null)
  const targetJobId = selected
    ? targetSel?.itemId === selected.id
      ? targetSel.jobId
      : defaultTarget(selected)
    : null

  const [previewSel, setPreviewSel] = useState<{ itemId: string; jobId: string } | null>(null)
  const contextJobId = selected
    ? previewSel?.itemId === selected.id
      ? previewSel.jobId
      : (targetJobId ?? selected.candidates[0]?.jobId ?? selected.duplicateOf?.jobId ?? null)
    : null

  const [split, setSplit] = useState<{ itemId: string; rows: SplitRow[] } | null>(null)
  const splitOpen = Boolean(selected && split?.itemId === selected.id)

  const [picker, setPicker] = useState<{ itemId: string } | null>(null)
  const pickerOpen = Boolean(selected && picker?.itemId === selected.id)

  const [whyPrompt, setWhyPrompt] = useState<{ resolutionId: string; label: string } | null>(null)

  const [matchedOpen, setMatchedOpen] = useState(false)
  const [pendingG, setPendingG] = useState(false)
  const gTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const [mobileOpen, setMobileOpen] = useState(false)
  const [mobilePanel, setMobilePanel] = useState<'none' | 'actions' | 'context'>('none')
  const [riskOpen, setRiskOpen] = useState(false)
  const [contextOpen, setContextOpen] = useState(false)

  useEffect(() => {
    if (!selected) {
      setMobileOpen(false)
      setMobilePanel('none')
    }
  }, [selected])

  const bufferedSum = buffered.reduce((s, i) => s + i.amount, 0)
  const strongTotal = strongItems.reduce((s, i) => s + i.amount, 0)

  /* ── decision plumbing ─────────────────────────────────── */

  const jobLabel = useCallback(
    (id: string) => {
      const job = findJob(id)
      return job?.reference ?? job?.id ?? id.slice(0, 8)
    },
    [findJob],
  )

  const perform = useCallback(
    async (kind: 'confirmed' | 'reassigned' | 'split' | 'dismissed' | 'written_off', allocations: Allocation[]) => {
      if (!selected) return
      const item = selected
      const before = items
      const idx = before.findIndex((i) => i.id === item.id)
      const bufferedCount = buffered.length

      let resolutionId: string
      try {
        resolutionId = await decide(item.id, kind, allocations)
      } catch (cause) {
        pushToast(cause instanceof Error ? cause.message : 'Could not save this decision.')
        return
      }

      const remaining = before.filter((i) => i.id !== item.id)
      const next = remaining[Math.min(idx, remaining.length - 1)] ?? buffered[0] ?? null
      setSelectedId(next?.id ?? '')
      setSplit(null)
      setPicker(null)
      setPreviewSel(null)
      setTargetSel(null)
      setMobilePanel('none')
      for (const jobId of new Set(allocations.map((allocation) => allocation.jobId))) {
        if (jobId) void refreshJob(jobId)
      }

      const hadSuggestion = item.candidates.length > 0 && item.status !== 'duplicate'
      if ((kind === 'reassigned' || kind === 'dismissed') && hadSuggestion) {
        setWhyPrompt({ resolutionId, label: `${item.vendor} ${usd(item.amount)}` })
      } else {
        setWhyPrompt(null)
      }

      const suffix = bufferedCount > 0 ? ` · ${bufferedCount} new in queue` : ''
      let text = ''
      if (kind === 'confirmed')
        text = `Confirmed ${usd(item.amount)} to ${jobLabel(allocations[0]?.jobId ?? '')}${suffix}`
      else if (kind === 'reassigned')
        text = `Moved ${usd(item.amount)} to ${jobLabel(allocations[0]?.jobId ?? '')}${suffix}`
      else if (kind === 'split')
        text = `Split ${usd(item.amount)} across ${allocations.map((a) => jobLabel(a.jobId)).join(' + ')}${suffix}`
      else if (kind === 'dismissed') text = `Dismissed — ${usd(item.amount)} off money at risk${suffix}`
      else text = `Written off — ${usd(item.amount)} will never count again${suffix}`
      pushToast(text)
    },
    [selected, items, buffered, decide, pushToast, jobLabel, refreshJob],
  )

  const confirmErrors = (item: QueueItem, target: string | null) => {
    if (item.status === 'duplicate') {
      return 'Duplicate — press D to dismiss, or R to move it to a job.'
    }
    if (!target) {
      if (item.waitingOn) {
        return `Waiting on ${item.waitingOn.name.split(' ')[0]} since ${item.waitingOn.askedAt}. Pick a job (1–${item.candidates.length}).`
      }
      return item.candidates.length > 0
        ? `Pick a job first (1–${item.candidates.length}).`
        : 'No suggested job — press R to pick one.'
    }
    return null
  }

  const confirmSelected = useCallback(() => {
    if (!selected) return
    if (splitOpen && split) {
      const rows = split.rows
        .map((r) => ({ jobId: r.jobId, amount: Math.round((Number(r.amount) || 0) * 100) / 100 }))
        .filter((r) => r.amount > 0)
      const total = rows.reduce((s, r) => s + r.amount, 0)
      if (rows.length < 2 || Math.abs(total - selected.amount) > 0.004) {
        pushToast('Split doesn’t add up to the item total yet.')
        return
      }
      void perform('split', rows)
      return
    }
    if (pickerOpen) return
    const problem = confirmErrors(selected, targetJobId)
    if (problem) {
      pushToast(problem)
      return
    }
    const top = selected.candidates[0]?.jobId
    const kind = targetJobId === top ? 'confirmed' : 'reassigned'
    void perform(kind, [{ jobId: targetJobId as string, amount: selected.amount }])
  }, [selected, splitOpen, split, pickerOpen, targetJobId, pushToast, perform])

  const dismissSelected = useCallback(() => {
    if (!selected || splitOpen) return
    void perform('dismissed', [])
  }, [selected, splitOpen, perform])

  const writeOffSelected = useCallback(() => {
    if (!selected || splitOpen) return
    if (selected.status === 'duplicate') {
      pushToast('Duplicates can only be dismissed or moved to one job.')
      return
    }
    void perform('written_off', [])
  }, [selected, splitOpen, perform, pushToast])

  const openSplit = useCallback(() => {
    if (!selected) return
    if (selected.kind === 'time_entry') {
      pushToast('Labour entries can only be assigned to one job.')
      return
    }
    if (selected.status === 'duplicate') {
      pushToast('Duplicates can only be dismissed or moved to one job.')
      return
    }
    const fallback = jobs[0] ? jobs[0].uuid ?? jobs[0].id : null
    const a = selected.candidates[0]?.jobId ?? selected.duplicateOf?.jobId ?? fallback
    const b =
      selected.candidates[1]?.jobId ??
      jobs.find((job) => (job.uuid ?? job.id) !== a)?.uuid ??
      fallback
    if (!a || !b) {
      pushToast('No jobs are available to split across.')
      return
    }
    const half = Math.round((selected.amount / 2) * 100) / 100
    const rest = Math.round((selected.amount - half) * 100) / 100
    setSplit({
      itemId: selected.id,
      rows: [
        { jobId: a, amount: half.toFixed(2) },
        { jobId: b, amount: rest.toFixed(2) },
      ],
    })
    setPicker(null)
    setWhyPrompt(null)
  }, [selected, jobs, pushToast])

  const openPicker = useCallback(() => {
    if (!selected) return
    setPicker({ itemId: selected.id })
    setSplit(null)
    setWhyPrompt(null)
  }, [selected])

  const pickFromPicker = useCallback(
    (jobId: string) => {
      if (!selected) return
      const top = selected.candidates[0]?.jobId
      const kind = jobId === top ? 'confirmed' : 'reassigned'
      void perform(kind, [{ jobId, amount: selected.amount }])
    },
    [selected, perform],
  )

  const pickTarget = useCallback(
    (jobId: string) => {
      if (!selected) return
      setTargetSel({ itemId: selected.id, jobId })
      setPreviewSel({ itemId: selected.id, jobId })
    },
    [selected],
  )

  const confirmAllStrong = useCallback(async () => {
    const strong = items.filter(isStrong)
    if (strong.length === 0) {
      pushToast('No strong matches — everything in the queue needs a person.')
      return
    }
    const ids = new Set(strong.map((i) => i.id))
    const total = strong.reduce((s, i) => s + i.amount, 0)
    let confirmed = 0
    try {
      for (const item of strong) {
        await decide(item.id, 'confirmed', [
          { jobId: item.candidates[0].jobId, amount: item.amount },
        ])
        confirmed += 1
      }
    } catch (cause) {
      pushToast(
        cause instanceof Error
          ? cause.message
          : 'Could not confirm every strong match.',
      )
    }
    setWhyPrompt(null)
    setSplit(null)
    setPicker(null)
    setTargetSel(null)
    setPreviewSel(null)
    const remaining = items.filter((i) => !ids.has(i.id))
    const next = remaining[0] ?? buffered[0] ?? null
    setSelectedId(next?.id ?? '')
    for (const jobId of new Set(strong.map((item) => item.candidates[0].jobId))) {
      void refreshJob(jobId)
    }
    if (confirmed > 0) {
      pushToast(
        `Confirmed ${confirmed} strong match${confirmed > 1 ? 'es' : ''} · ${usd(total)} to their top job`,
      )
    }
  }, [items, buffered, decide, pushToast, refreshJob])

  const undoLast = useCallback(() => {
    undo()
  }, [undo])

  const handleFlushBuffer = useCallback(() => {
    if (buffered.length === 0) return
    flushBuffer()
    pushToast(`${buffered.length} new arrival${buffered.length > 1 ? 's' : ''} entered the queue.`)
  }, [buffered, flushBuffer, pushToast])

  const answerWhy = useCallback(
    (reason: string) => {
      if (!whyPrompt) return
      setWhy(whyPrompt.resolutionId, reason)
      setWhyPrompt(null)
      pushToast(`Reason noted: ${reason}`)
    },
    [whyPrompt, setWhy, pushToast],
  )

  /* ── selection ─────────────────────────────────────────── */

  const moveSelection = useCallback(
    (dir: 1 | -1) => {
      if (items.length === 0) return
      const next = (selectedIndex + dir + items.length) % items.length
      setSelectedId(items[next].id)
      setSplit(null)
      setPicker(null)
      setWhyPrompt(null)
    },
    [items, selectedIndex],
  )

  /* ── keyboard ──────────────────────────────────────────── */

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (document.querySelector('[role="dialog"]')) return

      const key = e.key
      const lower = key.toLowerCase()

      if (pendingG) {
        setPendingG(false)
        if (gTimer.current) clearTimeout(gTimer.current)
        const map: Record<string, string> = {
          t: '/app/today',
          w: '/app/workers',
          n: '/app/notifications',
          c: '/app/today?tab=close-day',
        }
        if (map[lower]) {
          e.preventDefault()
          router.push(map[lower])
        }
        return
      }

      if (lower === 'g') {
        setPendingG(true)
        if (gTimer.current) clearTimeout(gTimer.current)
        gTimer.current = setTimeout(() => setPendingG(false), 1400)
        return
      }

      if (key === 'Escape') {
        if (split || picker) {
          setSplit(null)
          setPicker(null)
        }
        return
      }

      if (/^[1-9]$/.test(key)) {
        const n = Number(key) - 1
        if (pickerOpen) {
          const job = jobs[n]
          if (job) {
            e.preventDefault()
            pickFromPicker(job.uuid ?? job.id)
          }
          return
        }
        if (!split && selected) {
          const cand = selected.candidates[n]
          if (cand) {
            e.preventDefault()
            pickTarget(cand.jobId)
          }
        }
        return
      }

      if (lower === 'j' || key === 'ArrowDown') {
        e.preventDefault()
        moveSelection(1)
      } else if (lower === 'k' || key === 'ArrowUp') {
        e.preventDefault()
        moveSelection(-1)
      } else if (key === 'Enter') {
        e.preventDefault()
        confirmSelected()
      } else if (lower === 'r') {
        e.preventDefault()
        if (selected) openPicker()
      } else if (lower === 's') {
        e.preventDefault()
        if (splitOpen) setSplit(null)
        else openSplit()
      } else if (lower === 'd') {
        e.preventDefault()
        dismissSelected()
      } else if (lower === 'w') {
        e.preventDefault()
        writeOffSelected()
      } else if (lower === 'a') {
        e.preventDefault()
        void confirmAllStrong()
      } else if (lower === 'z') {
        e.preventDefault()
        undoLast()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [
    pendingG,
    router,
    split,
    picker,
    splitOpen,
    pickerOpen,
    selected,
    confirmSelected,
    dismissSelected,
    writeOffSelected,
    openPicker,
    openSplit,
    confirmAllStrong,
    undoLast,
    moveSelection,
    pickFromPicker,
    pickTarget,
    jobs,
  ])

  useEffect(() => {
    return () => {
      if (gTimer.current) clearTimeout(gTimer.current)
    }
  }, [])

  const orderedMatched = useMemo(() => matched.entries, [matched.entries])

  const sharedItemProps = selected
    ? {
        item: selected,
        index: selectedIndex,
        count: items.length,
        targetJobId,
        onPickTarget: pickTarget,
        onPreviewJob: (jobId: string) => setPreviewSel({ itemId: selected.id, jobId }),
        onConfirm: confirmSelected,
        onRequestReassign: openPicker,
        onRequestSplit: splitOpen ? () => setSplit(null) : openSplit,
        onDismiss: dismissSelected,
        onWriteOff: writeOffSelected,
        splitOpen,
        splitRows: split?.itemId === selected.id ? split.rows : [],
        onSplitRowsChange: (rows: SplitRow[]) => setSplit({ itemId: selected.id, rows }),
        onSplitConfirm: confirmSelected,
        onSplitCancel: () => setSplit(null),
        pickerOpen,
        onPickerSelect: pickFromPicker,
        onPickerCancel: () => setPicker(null),
        whyPrompt,
        onWhy: answerWhy,
        onSkipWhy: () => setWhyPrompt(null),
        onNotice: (text: string) => pushToast(text),
        onOpenContext: () => setContextOpen(true),
      }
    : null

  const jumpToActions = () => {
    setMobilePanel('none')
    window.setTimeout(() => {
      document.getElementById('mobile-item-actions')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }, 80)
  }

  if (loading && items.length === 0) {
    return (
      <div className="grid min-h-full place-items-center px-6 text-center">
        <div>
          <p className="text-lg text-chalk">Loading the queue…</p>
          <p className="mt-1 text-sm text-fog">Reading live captures and matches.</p>
        </div>
      </div>
    )
  }

  if (error && items.length === 0) {
    return (
      <div className="grid min-h-full place-items-center px-6 text-center">
        <div>
          <p className="text-lg text-chalk">Could not load the workbench</p>
          <p className="mt-1 max-w-[42ch] text-sm text-fog">{error}</p>
          <button type="button" onClick={() => void refresh()} className="btn-bone mt-4 px-4 text-sm">
            Try again
          </button>
        </div>
      </div>
    )
  }

  return (
    <div className="flex min-h-full flex-col lg:h-full lg:min-h-0 lg:overflow-hidden">
      <div className="grid flex-1 grid-cols-1 lg:min-h-0 lg:grid-cols-[340px_minmax(0,1fr)]">
        {/* ── Feed ── */}
        <aside className="hair-r flex min-h-0 flex-col bg-graphite lg:overflow-hidden" aria-label="Live feed">
          <PaneHeader
            className="hidden lg:flex"
            left={
              <>
                <Eyebrow>Needs you</Eyebrow>
                <span className="num text-xs text-fog">{items.length}</span>
              </>
            }
            right={
              <span className="num hidden items-center gap-1 text-sm text-steel lg:flex">
                <Kbd>J</Kbd>
                <Kbd>K</Kbd>
              </span>
            }
          />

          <div className="shrink-0 space-y-1.5 px-2.5 pt-2.5 pb-2.5 lg:space-y-3 lg:px-3 lg:pt-4 lg:pb-4">
            <button
              type="button"
              onClick={() => setRiskOpen(true)}
              aria-label={`Money at risk ${usd(atRisk)}, ${openCount} open items. Open breakdown.`}
              className="focus-ring hair flex w-full flex-col gap-1 rounded-[12px] bg-soft-2 px-3 py-2 text-left transition-colors hover:bg-soft lg:gap-1.5 lg:px-4 lg:py-3"
            >
              {/* One line on a phone so the item itself stays on screen */}
              <span className="flex w-full items-baseline justify-between gap-2 lg:hidden">
                <span className="flex min-w-0 items-baseline gap-1.5">
                  <span className="num text-2xl leading-none tracking-[-0.03em] text-snow">{usd(atRisk)}</span>
                  <span className="eyebrow truncate text-fog">at risk</span>
                </span>
                <span className="num shrink-0 text-xs text-steel">
                  {openCount} open · <span className="text-arc">breakdown ›</span>
                </span>
              </span>
              <span className="hidden w-full items-baseline justify-between gap-3 lg:flex">
                <span className="eyebrow text-fog">Money at risk</span>
                <span className="num text-xs text-steel">{openCount} open</span>
              </span>
              <span className="hidden w-full items-baseline justify-between gap-3 lg:flex">
                <span className="num text-3xl leading-none tracking-[-0.03em] text-snow">{usd(atRisk)}</span>
                <span className="text-xs text-arc">Breakdown ›</span>
              </span>
              {atRisk > 0 ? (
                <span className="hatch-line w-full" aria-hidden />
              ) : (
                <span className="h-[4px] w-full rounded-[2px] bg-mint" aria-hidden />
              )}
            </button>

            {items.length > 0 ? (
            <button
              type="button"
              onClick={confirmAllStrong}
              disabled={strongItems.length === 0}
              className={cn(
                'focus-ring flex min-h-[36px] w-full items-center justify-between gap-2 rounded-[12px] px-3 py-1.5 text-left text-sm transition-colors lg:min-h-[44px] lg:px-4 lg:py-2.5',
                strongItems.length > 0
                  ? 'bg-soft text-snow hover:bg-soft-3'
                  : 'text-steel',
              )}
              style={{ boxShadow: 'inset 0 0 0 0.5px var(--line)' }}
            >
              {strongItems.length > 0 ? (
                <>
                  <span>
                    Confirm <span className="num">{strongItems.length}</span> strong ·{' '}
                    <span className="num">{usd(strongTotal)}</span>
                  </span>
                  <span className="hidden items-center gap-1.5 text-ash lg:inline-flex">
                    all <Kbd>A</Kbd>
                  </span>
                </>
              ) : (
                <span>No strong matches — each item needs a person</span>
              )}
            </button>
            ) : null}

            {/* Matched counter, not forty rows — desktop only; the at-risk sheet carries it on a phone */}
            <div className="hidden overflow-hidden rounded-[12px] bg-soft-2 lg:block" style={{ boxShadow: 'inset 0 0 0 0.5px var(--line)' }}>
              <button
                type="button"
                onClick={() => setMatchedOpen((v) => !v)}
                aria-expanded={matchedOpen}
                className="focus-ring flex min-h-[44px] w-full items-center justify-between gap-2 px-4 py-2 text-left text-sm transition-colors hover:bg-soft-2"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span className="size-[8px] shrink-0 rounded-full bg-mint" aria-hidden />
                  <span className="num truncate text-chalk">
                    {matched.count} matched today · {usd(matched.total)}
                  </span>
                </span>
                <ChevronDown
                  className={cn('size-3.5 shrink-0 text-fog transition-transform', matchedOpen && 'rotate-180')}
                  aria-hidden
                />
              </button>
              {matchedOpen ? (
                <ul className="hair-t max-h-[320px] overflow-y-auto px-3 py-2">
                  {orderedMatched.map((m) => (
                    <li key={m.id} className="flex items-center gap-2 py-2.5 text-sm">
                      <span className="min-w-0 flex-1 truncate text-chalk">{m.vendor}</span>
                      <span className="num shrink-0 text-snow">{usd(m.amount)}</span>
                      <a
                        href={`/app/jobs/${m.jobId}`}
                        className="num w-[52px] shrink-0 truncate text-right text-steel hover:text-arc"
                      >
                        {m.jobReference ?? m.jobId.slice(0, 8)}
                      </a>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>

            {/* Buffered arrivals */}
            {buffered.length > 0 ? (
              <button
                type="button"
                onClick={handleFlushBuffer}
                title="New arrivals wait until the current decision is finished"
                className="focus-ring flex min-h-[38px] w-full items-center justify-between gap-3 rounded-full px-3 py-1.5 text-sm text-chalk transition-colors hover:bg-soft lg:min-h-[44px] lg:px-4 lg:py-2.5"
                style={{ boxShadow: 'inset 0 0 0 0.5px var(--signal-ring)', background: 'var(--signal-wash)' }}
              >
                <span className="flex items-center gap-2">
                  <span className="pulse-dot size-[8px] rounded-full bg-arc" aria-hidden />
                  <span>
                    <span className="num">{buffered.length} new</span> · <span className="num">{usd(bufferedSum)}</span>
                  </span>
                </span>
                <span className="text-arc">enter ▸</span>
              </button>
            ) : null}
          </div>

          <ul
            className="min-h-0 flex-1 space-y-2 overflow-y-auto px-2.5 pb-4 lg:space-y-3 lg:px-3"
            role="listbox"
            aria-label="Open items"
          >
            {items.length === 0 ? (
              <li className="px-2 py-5 text-base leading-relaxed text-fog">Nothing open. Every item today is on a job or written off.</li>
            ) : null}
            {items.map((item) => {
              const isSelected = selected?.id === item.id
              return (
                <li key={item.id} role="option" aria-selected={isSelected}>
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedId(item.id)
                      setSplit(null)
                      setPicker(null)
                      setWhyPrompt(null)
                      setMobilePanel('none')
                      if (window.matchMedia('(max-width: 1023px)').matches) setMobileOpen(true)
                    }}
                    onMouseEnter={() => setPreviewSel({ itemId: item.id, jobId: item.candidates[0]?.jobId ?? item.duplicateOf?.jobId ?? '' })}
                    className={cn(
                      'focus-ring enter-up block w-full rounded-[12px] px-3.5 py-3 text-left transition-colors lg:px-4 lg:py-4',
                      isSelected ? 'bg-soft' : 'hover:bg-soft-2',
                    )}
                    style={{
                      boxShadow: isSelected
                        ? 'inset 0 0 0 0.75px var(--signal-ring)'
                        : 'inset 0 0 0 0.5px var(--line)',
                    }}
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="truncate text-lg font-[450] tracking-[-0.02em] text-snow">
                        {item.vendor}
                      </span>
                      <span className="num shrink-0 text-lg text-snow">{usd(item.amount)}</span>
                    </div>
                    <div className="mt-1.5 flex items-start gap-2">
                      <ItemStatusChip status={item.status} />
                      <span className="line-clamp-1 pt-[5px] text-sm leading-snug text-ash lg:line-clamp-2">
                        {item.reason}
                      </span>
                    </div>
                    <div className="mt-1.5 flex items-center justify-between gap-2 text-2xs text-steel">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <SourceChip kind={item.source} />
                        <span className="truncate">
                          {item.sender?.name ?? (item.source === 'qbo' ? 'QuickBooks' : item.vendor)}
                        </span>
                      </span>
                      <span className="num hidden shrink-0 lg:inline">{item.arrivalLabel}</span>
                    </div>
                  </button>
                </li>
              )
            })}
          </ul>

          <div className="hair-t hidden shrink-0 px-5 py-3.5 lg:block">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs text-steel">
              <span className="inline-flex items-center gap-1"><Kbd>↵</Kbd> confirm</span>
              <span className="inline-flex items-center gap-1"><Kbd>R</Kbd> reassign</span>
              {selected?.kind !== 'time_entry' && selected?.status !== 'duplicate' ? (
                <span className="inline-flex items-center gap-1"><Kbd>S</Kbd> split</span>
              ) : null}
              <span className="inline-flex items-center gap-1"><Kbd>D</Kbd> dismiss</span>
              {selected?.status !== 'duplicate' ? (
                <span className="inline-flex items-center gap-1"><Kbd>W</Kbd> write off</span>
              ) : null}
              <span className="inline-flex items-center gap-1"><Kbd>Z</Kbd> undo</span>
              <span className="inline-flex items-center gap-1"><Kbd>G</Kbd> then T/W/N/C</span>
            </p>
          </div>
        </aside>

        {/* ── Item + context: full panes on desktop, sheets on a phone ── */}
        <div className="hidden lg:contents">
          {selected && sharedItemProps ? (
            <ItemPane key={selected.id} {...sharedItemProps} />
          ) : (
            <QueueEmpty />
          )}
        </div>

      </div>

      {/* Mobile: one item at a time, actions and context slide in over it */}
      <Sheet
        open={mobileOpen && Boolean(selected)}
        onOpenChange={(open) => {
          setMobileOpen(open)
          if (!open) setMobilePanel('none')
        }}
      >
        <SheetContent
          side="bottom"
          showCloseButton={false}
          className="h-[92dvh] max-h-[92dvh] gap-0 overflow-hidden rounded-t-[20px] border-line-strong bg-graphite p-0"
        >
          {selected && sharedItemProps ? (
            <div className="relative flex min-h-0 flex-1 flex-col">
              <div
                className="flex min-h-0 flex-1 flex-col"
                inert={mobilePanel !== 'none'}
                aria-hidden={mobilePanel !== 'none' ? true : undefined}
              >
                <ItemPane
                  key={selected.id}
                  {...sharedItemProps}
                  mobile
                  onRequestClose={() => {
                    setMobileOpen(false)
                    setMobilePanel('none')
                  }}
                  onOpenActions={() => setMobilePanel('actions')}
                  onOpenContext={() => setMobilePanel('context')}
                />
              </div>

              {mobilePanel !== 'none' ? (
                <div className="panel-in absolute inset-0 z-20 flex flex-col bg-graphite">
                  {mobilePanel === 'actions' ? (
                    <>
                      <MobilePanelHeader title="Actions" onBack={() => setMobilePanel('none')} />
                      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
                        <div className="hair mb-4 flex items-baseline justify-between gap-3 rounded-[12px] bg-soft-2 px-4 py-3">
                          <span className="min-w-0 truncate text-lg text-snow">{selected.vendor}</span>
                          <span className="num shrink-0 text-lg text-snow">{usd(selected.amount)}</span>
                        </div>
                        <ul className="space-y-2.5">
                          <MobileActionRow
                            Icon={ArrowRightLeft}
                            label="Reassign to another job"
                            detail="Pick from every open job."
                            onClick={() => {
                              setMobilePanel('none')
                              openPicker()
                              jumpToActions()
                            }}
                          />
                          {selected.kind !== 'time_entry' && selected.status !== 'duplicate' ? (
                            <MobileActionRow
                              Icon={Split}
                              label="Split across jobs"
                              detail="Divide this cost between two or more jobs."
                              onClick={() => {
                                setMobilePanel('none')
                                openSplit()
                                jumpToActions()
                              }}
                            />
                          ) : null}
                          {selected.status !== 'duplicate' ? (
                            <MobileActionRow
                              Icon={CircleSlash}
                              label="Dismiss — not now"
                              detail="Leaves money at risk and comes back later."
                              onClick={dismissSelected}
                            />
                          ) : null}
                          {selected.status !== 'duplicate' ? (
                            <MobileActionRow
                              Icon={Trash2}
                              label="Write off — never counts again"
                              detail="Removes it from money at risk for good."
                              onClick={writeOffSelected}
                              tone="warn"
                            />
                          ) : null}
                          <MobileActionRow
                            Icon={Layers}
                            label="Job context"
                            detail="Money, pace and timeline for the selected job."
                            onClick={() => setMobilePanel('context')}
                          />
                        </ul>
                      </div>
                    </>
                  ) : (
                    <>
                      <MobilePanelHeader title="Job context" onBack={() => setMobilePanel('none')} />
                      <ContextPane embedded jobId={contextJobId} className="min-h-0 flex-1 overflow-hidden" />
                    </>
                  )}
                </div>
              ) : null}
            </div>
          ) : null}
        </SheetContent>
      </Sheet>

      {/* Desktop: job context slides in from the right so the feed and item keep full height */}
      <Sheet open={contextOpen} onOpenChange={setContextOpen}>
        <SheetContent
          side="right"
          showCloseButton={false}
          className="w-full gap-0 border-line-strong bg-graphite p-0 data-[side=right]:w-full sm:max-w-[420px]"
        >
          <SheetTitle className="sr-only">Job context</SheetTitle>
          <ContextPane
            key={contextJobId ?? 'none'}
            jobId={contextJobId}
            onClose={() => setContextOpen(false)}
            className="min-h-0 flex-1 overflow-hidden"
          />
        </SheetContent>
      </Sheet>

      <RiskSheet open={riskOpen} onOpenChange={setRiskOpen} />

      {/* At-risk legend for screen readers and first-timers */}
      <p className="sr-only">
        Money at risk is {usd(atRisk)}: the sum of everything unmatched, proposed, disputed or waiting on a worker.
        {atRisk > 0 ? ' Hatch marks mean the number is not final.' : ' The queue is clear.'}
      </p>
    </div>
  )
}

function MobilePanelHeader({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <div className="hair-b flex h-[60px] shrink-0 items-center gap-1.5 px-3">
      <button
        type="button"
        onClick={onBack}
        className="focus-ring inline-flex h-[44px] items-center gap-0.5 rounded-[10px] px-2 text-base text-chalk transition-colors hover:bg-soft"
      >
        <ChevronLeft className="size-5" aria-hidden />
        Back
      </button>
      <span className="min-w-0 flex-1 truncate text-lg font-medium text-snow">{title}</span>
    </div>
  )
}

function MobileActionRow({
  Icon,
  label,
  detail,
  onClick,
  tone,
}: {
  Icon: typeof ArrowRightLeft
  label: string
  detail: string
  onClick: () => void
  tone?: 'warn'
}) {
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        className="focus-ring hair flex w-full items-center gap-3.5 rounded-[14px] bg-soft-2 px-4 py-3.5 text-left transition-colors hover:bg-soft active:bg-soft-3"
      >
        <span
          className={cn(
            'inline-flex size-[44px] shrink-0 items-center justify-center rounded-[12px] bg-soft',
            tone === 'warn' ? 'text-coral' : 'text-chalk',
          )}
          aria-hidden
        >
          <Icon className="size-[22px]" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-base leading-snug text-snow">{label}</span>
          <span className="mt-0.5 block text-xs leading-snug text-fog">{detail}</span>
        </span>
      </button>
    </li>
  )
}
