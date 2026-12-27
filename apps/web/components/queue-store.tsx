'use client'

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {
  QUEUE_BUFFER_SEED,
  TODAY,
  pct,
  type CostRow,
  type Job,
  type MatchedEntry,
  type OwnerFlag,
  type QueueItem,
} from '@/lib/data'
import {
  addOwnerFlag as addOwnerFlagRequest,
  allocateCost,
  allocateTimeEntry,
  ApiError,
  DATA_SOURCE,
  confirmDuplicate,
  correctCost,
  dismissCost,
  dismissTimeEntry,
  nudgeCost,
  rejectDuplicate,
  sendQuickBooksBatch,
  writeOffCost,
  writeOffTimeEntry,
  type CostCorrectionInput,
  type OutboundMessage,
} from '@/lib/api'
import { useReadData } from '@/lib/read-data'

export type DecisionKind = 'confirmed' | 'reassigned' | 'split' | 'dismissed' | 'written_off'

export interface Allocation {
  jobId: string
  amount: number
}

export interface Resolution {
  id: string
  item: QueueItem
  index: number
  kind: DecisionKind
  allocations: Allocation[]
  why?: string
  at: string
}

export interface Correction {
  id: string
  itemId: string
  field: 'vendor' | 'amount' | 'date'
  from: string
  to: string
  at: string
}


export interface JobLabel {
  displayName: string | null
  reference: string | null
  label: string
}

export interface JobLedger {
  job: Job
  estimate: number
  known: number
  unknown: number
  materialSpent: number
  materialBudget: number
  materialPct: number
  labourSpent: number
  labourBudget: number
  labourPct: number
  schedulePct: number
  variance: number
  variancePct: number
  projectedVariance: number
  burning: boolean
  costRows: CostRow[]
}

export interface MatchedSummary {
  count: number
  total: number
  entries: MatchedEntry[]
}

export interface SendBatchResult {
  ok: boolean
  batchId: string | null
  message: string
}

interface Toast {
  id: number
  text: string
  undoable: boolean
}

interface State {
  open: QueueItem[]
  buffered: QueueItem[]
  resolutions: Resolution[]
  corrections: Correction[]
  snoozed: string[]
  batchSentAt: string | null
  batchId: string | null
  changeOrders: string[]
  ownerFlags: OwnerFlag[]
  jobLabels: Record<string, JobLabel>
}

const initialState: State = {
  open: [],
  buffered: QUEUE_BUFFER_SEED,
  resolutions: [],
  corrections: [],
  snoozed: [],
  batchSentAt: null,
  batchId: null,
  changeOrders: [],
  ownerFlags: [],
  jobLabels: {},
}

export const isStrong = (item: QueueItem) =>
  item.status !== 'duplicate' && item.candidates[0]?.confidence === 'strong'

function appendUnique(list: QueueItem[], additions: QueueItem[]) {
  const seen = new Set(list.map((i) => i.id))
  return [...list, ...additions.filter((a) => !seen.has(a.id))]
}

function isoFromInput(value: string): string | null {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value
  const parsed = Date.parse(value)
  if (Number.isNaN(parsed)) return null
  return new Date(parsed).toISOString().slice(0, 10)
}

function buildLedger(job: Job, open: QueueItem[], resolutions: Resolution[]): JobLedger {
  const baseMaterial =
    job.knownMaterial ?? job.costs.filter((c) => c.category === 'material').reduce((s, c) => s + c.amount, 0)
  const baseLabour =
    job.knownLabour ?? job.costs.filter((c) => c.category === 'labour').reduce((s, c) => s + c.amount, 0)

  const addedRows: CostRow[] = []
  for (const r of resolutions) {
    if (r.kind === 'dismissed' || r.kind === 'written_off') continue
    r.allocations
      .filter((a) => a.jobId === job.id || a.jobId === job.uuid)
      .forEach((a, idx) => {
        addedRows.push({
          id: `${r.id}-${job.id}-${idx}`,
          vendor: r.item.vendor,
          amount: a.amount,
          dayLabel: 'Today',
          source: r.item.source === 'voice' ? 'whatsapp' : (r.item.source as CostRow['source']),
          category: r.item.kind === 'time_entry' ? 'labour' : 'material',
          ref: r.kind === 'split' ? `split of ${r.item.id}` : `decision ${r.id}`,
          receipt: Boolean(r.item.receipt),
          fromResolution: true,
        })
      })
  }

  const materialSpent =
    baseMaterial +
    addedRows.filter((row) => row.category === 'material').reduce((sum, row) => sum + row.amount, 0)
  const labourSpent =
    baseLabour +
    addedRows.filter((row) => row.category === 'labour').reduce((sum, row) => sum + row.amount, 0)
  const known = materialSpent + labourSpent
  const unknown = open
    .filter(
      (i) =>
        i.status !== 'duplicate' &&
        (i.candidates[0]?.jobId === job.id || i.candidates[0]?.jobId === job.uuid),
    )
    .reduce((s, i) => s + i.amount, 0)

  const variance = known - job.estimate
  return {
    job,
    estimate: job.estimate,
    known,
    unknown,
    materialSpent,
    materialBudget: job.materialBudget,
    materialPct: pct(materialSpent, job.materialBudget),
    labourSpent,
    labourBudget: job.labourBudget,
    labourPct: pct(labourSpent, job.labourBudget),
    schedulePct: job.schedulePct,
    variance,
    variancePct: pct(variance, job.estimate),
    projectedVariance: known + unknown - job.estimate,
    burning: pct(labourSpent, job.labourBudget) > job.schedulePct + 10,
    costRows: [...job.costs, ...addedRows],
  }
}

interface QueueContextValue {
  state: State
  openCount: number
  atRisk: number
  strongItems: QueueItem[]
  ledgers: Record<string, JobLedger>
  ledger: (jobId: string) => JobLedger | undefined
  matched: MatchedSummary
  notificationsOpen: number
  decide: (itemId: string, kind: DecisionKind, allocations: Allocation[]) => string
  undo: () => void
  setWhy: (resolutionId: string, why: string) => void
  flushBuffer: () => void
  correctField: (itemId: string, field: 'vendor' | 'amount' | 'date', value: string) => void
  snoozeNotification: (id: string) => void
  raiseChangeOrder: (id: string) => void
  sendBatch: () => Promise<SendBatchResult>
  recallBatch: () => void
  addOwnerFlag: (jobId: string, text: string) => Promise<boolean>
  nudge: (itemId: string) => Promise<void>
  jobLabels: Record<string, JobLabel>
  setJobLabel: (jobId: string, label: JobLabel) => void
  toast: Toast | null
  pushToast: (text: string, undoable?: boolean) => void
  clearToast: () => void
}

const QueueContext = createContext<QueueContextValue | null>(null)

let toastSeq = 0
let resolutionSeq = 0
let correctionSeq = 0

export function QueueProvider({ children }: { children: ReactNode }) {
  const read = useReadData()
  const [state, setState] = useState<State>(() => ({
    ...initialState,
    open: read.queue,
    buffered: read.buffered,
    ownerFlags: read.ownerFlags,
  }))
  const [toast, setToast] = useState<Toast | null>(null)
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    setState((previous) => {
      const decided = new Set(previous.resolutions.map((resolution) => resolution.item.id))
      return {
        ...previous,
        open: read.queue.filter((item) => !decided.has(item.id)),
        buffered: read.buffered,
      }
    })
  }, [read.queue, read.buffered])

  const pushToast = useCallback((text: string, undoable = false) => {
    toastSeq += 1
    setToast({ id: toastSeq, text, undoable })
    if (toastTimer.current) clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(null), 5200)
  }, [])

  const clearToast = useCallback(() => {
    if (toastTimer.current) clearTimeout(toastTimer.current)
    setToast(null)
  }, [])

  const decide = useCallback(
    (itemId: string, kind: DecisionKind, allocations: Allocation[]): string => {
      resolutionSeq += 1
      const resolutionId = `res-${resolutionSeq}`
      const item = read.queue.find((entry) => entry.id === itemId)
      const primaryDuplicateJob =
        item?.status === 'duplicate' && item.duplicateOf
          ? read.findJob(item.duplicateOf.jobId)
          : null
      const duplicateConfirmOnly =
        primaryDuplicateJob != null &&
        allocations.length === 1 &&
        read.findJob(allocations[0].jobId)?.uuid === primaryDuplicateJob.uuid
      const duplicateConfirmed =
        item?.status === 'duplicate' &&
        (duplicateConfirmOnly || (kind === 'confirmed' && allocations.length === 0))
      const effectiveKind: DecisionKind =
        item?.status === 'duplicate' && (kind === 'dismissed' || duplicateConfirmed)
          ? 'dismissed'
          : kind
      const effectiveAllocations =
        effectiveKind === 'dismissed' || effectiveKind === 'written_off' ? [] : allocations
      setState((prev) => {
        const index = prev.open.findIndex((i) => i.id === itemId)
        if (index < 0) return prev
        const resolution: Resolution = {
          id: resolutionId,
          item: prev.open[index],
          index,
          kind: effectiveKind,
          allocations: effectiveAllocations,
          at: TODAY.nowLabel,
        }
        const openAfter = prev.open.filter((i) => i.id !== itemId)
        // Arrivals wait behind the pill and enter only once a decision is finished.
        const openNext = appendUnique(openAfter, prev.buffered)
        return {
          ...prev,
          open: openNext,
          buffered: [],
          resolutions: [...prev.resolutions, resolution],
        }
      })

      if (!item || !/^[0-9a-f-]{36}$/i.test(item.id)) return resolutionId

      const restore = () => {
        setState((prev) => {
          const resolution = prev.resolutions.find((entry) => entry.id === resolutionId)
          if (!resolution) return prev
          const open = [...prev.open]
          open.splice(Math.min(resolution.index, open.length), 0, resolution.item)
          return {
            ...prev,
            open,
            resolutions: prev.resolutions.filter((entry) => entry.id !== resolutionId),
          }
        })
        pushToast('Could not save that decision — the item is back in the queue')
      }

      const send = async () => {
        if (item.status === 'duplicate') {
          if (kind === 'dismissed') {
            await rejectDuplicate(item.id)
          } else if (kind === 'confirmed' && allocations.length === 0) {
            await confirmDuplicate(item.id)
          } else {
            const rows = allocations
              .map((allocation) => {
                const job = read.findJob(allocation.jobId)
                return job ? { jobId: job.uuid, amountCents: Math.round(allocation.amount * 100) } : null
              })
              .filter((row): row is { jobId: string; amountCents: number } => row !== null)
            if (rows.length !== 1) {
              throw new Error('Reassign a duplicate to one job, or confirm it as a duplicate')
            }
            const primaryJob = item.duplicateOf ? read.findJob(item.duplicateOf.jobId) : null
            if (primaryJob && primaryJob.uuid === rows[0].jobId) {
              await confirmDuplicate(item.id)
            } else {
              await rejectDuplicate(item.id, rows[0].jobId, rows[0].amountCents)
            }
          }
        } else if (kind === 'dismissed') {
          if (item.kind === 'time_entry') {
            await dismissTimeEntry(item.id, 'dismissed from the workbench')
          } else {
            await dismissCost(item.id, 'dismissed from the workbench')
          }
        } else if (kind === 'written_off') {
          const reason = 'No job found — written off from the workbench'
          if (item.kind === 'time_entry') await writeOffTimeEntry(item.id, reason)
          else await writeOffCost(item.id, reason)
        } else {
          const rows = allocations
            .map((allocation) => {
              const job = read.findJob(allocation.jobId)
              return job ? { jobId: job.uuid, amountCents: Math.round(allocation.amount * 100) } : null
            })
            .filter((row): row is { jobId: string; amountCents: number } => row !== null)
          if (rows.length === 0) throw new Error('No job was selected')
          if (item.kind === 'time_entry') {
            await allocateTimeEntry(item.id, rows[0].jobId)
          } else {
            await allocateCost(item.id, rows)
          }
        }
        await read.refresh()
      }

      void send().catch(restore)
      return resolutionId
    },
    [pushToast, read],
  )

  const undo = useCallback(() => {
    setState((prev) => {
      const last = prev.resolutions[prev.resolutions.length - 1]
      if (!last) return prev
      const open = [...prev.open]
      const at = Math.min(last.index, open.length)
      open.splice(at, 0, last.item)
      return { ...prev, open, resolutions: prev.resolutions.slice(0, -1) }
    })
  }, [])

  const setWhy = useCallback((resolutionId: string, why: string) => {
    setState((prev) => ({
      ...prev,
      resolutions: prev.resolutions.map((r) => (r.id === resolutionId ? { ...r, why } : r)),
    }))
  }, [])

  const flushBuffer = useCallback(() => {
    setState((prev) => {
      if (prev.buffered.length === 0) return prev
      return { ...prev, open: appendUnique(prev.open, prev.buffered), buffered: [] }
    })
  }, [])

  const correctField = useCallback(
    (itemId: string, field: 'vendor' | 'amount' | 'date', value: string) => {
      const target = read.queue.find((i) => i.id === itemId)
      if (!target) return
      if (target.kind === 'time_entry') {
        pushToast('Labour entries are corrected in Jobber — this queue only places them')
        return
      }

      const from = target.fields[field]
      const next = value.trim()
      if (!next || next === from) return

      let amount: number | null = null
      if (field === 'amount') {
        amount = Number(next.replace(/[$,\s]/g, ''))
        if (!Number.isFinite(amount) || amount <= 0) return
      }
      const incurredOn = field === 'date' ? isoFromInput(next) : null
      if (field === 'date' && !incurredOn) {
        pushToast('Use a real date, for example 26 Dec or 2026-12-26')
        return
      }

      correctionSeq += 1
      const correctionId = `cor-${correctionSeq}`
      setState((prev) => ({
        ...prev,
        open: prev.open.map((item) => {
          if (item.id !== itemId) return item
          if (field === 'amount' && amount !== null) {
            return {
              ...item,
              amount: Math.round(amount * 100) / 100,
              fields: { ...item.fields, amount: amount.toFixed(2) },
            }
          }
          const fields = { ...item.fields, [field]: next }
          return {
            ...item,
            fields,
            ...(field === 'vendor' ? { vendor: next } : {}),
            ...(field === 'date' ? { dateLabel: next, incurredOn: incurredOn ?? undefined } : {}),
          }
        }),
        corrections: [
          ...prev.corrections,
          {
            id: correctionId,
            itemId,
            field,
            from,
            to: field === 'amount' && amount !== null ? amount.toFixed(2) : next,
            at: TODAY.nowLabel,
          },
        ],
      }))

      if (!/^[0-9a-f-]{36}$/i.test(target.id)) {
        pushToast(`Corrected ${field} — audited`)
        return
      }
      const payload: CostCorrectionInput =
        field === 'vendor'
          ? { vendor: next }
          : field === 'amount' && amount !== null
            ? { amountCents: Math.round(amount * 100) }
            : { incurredOn: incurredOn as string }

      void correctCost(target.id, payload)
        .then(async () => {
          pushToast(`Corrected ${field} — audited`)
          await read.refresh()
        })
        .catch((cause: unknown) => {
          setState((prev) => ({
            ...prev,
            open: prev.open.map((item) =>
              item.id === itemId
                ? {
                    ...item,
                    vendor: target.vendor,
                    amount: target.amount,
                    dateLabel: target.dateLabel,
                    incurredOn: target.incurredOn,
                    fields: target.fields,
                  }
                : item,
            ),
            corrections: prev.corrections.filter((correction) => correction.id !== correctionId),
          }))
          pushToast(cause instanceof ApiError ? cause.message : 'Could not save that correction')
        })
    },
    [pushToast, read],
  )

  const snoozeNotification = useCallback((id: string) => {
    setState((prev) => (prev.snoozed.includes(id) ? prev : { ...prev, snoozed: [...prev.snoozed, id] }))
  }, [])

  const raiseChangeOrder = useCallback((id: string) => {
    setState((prev) =>
      prev.changeOrders.includes(id) ? prev : { ...prev, changeOrders: [...prev.changeOrders, id] },
    )
  }, [])

  const sendBatch = useCallback(async (): Promise<SendBatchResult> => {
    if (DATA_SOURCE === 'mock') {
      const batchId = 'QBO-MOCK'
      setState((prev) => ({ ...prev, batchSentAt: TODAY.nowLabel, batchId }))
      return { ok: true, batchId, message: `Batch ${batchId} recorded in mock mode.` }
    }
    try {
      const result = await sendQuickBooksBatch()
      if (!result.batchId) {
        return {
          ok: false,
          batchId: null,
          message:
            result.approved === 0
              ? 'No matched costs are eligible for QuickBooks right now.'
              : 'QuickBooks did not create a batch.',
        }
      }
      const batch = result.batch
      if (batch && batch.status === 'needs_attention') {
        setState((prev) => ({ ...prev, batchId: result.batchId, batchSentAt: null }))
        return {
          ok: false,
          batchId: result.batchId,
          message: `Batch ${result.batchId} needs attention: ${batch.failed + batch.needsManual} entr${
            batch.failed + batch.needsManual === 1 ? 'y' : 'ies'
          } not written.`,
        }
      }
      setState((prev) => ({
        ...prev,
        batchId: result.batchId,
        batchSentAt: TODAY.nowLabel,
      }))
      return {
        ok: true,
        batchId: result.batchId,
        message: `Batch ${result.batchId} sent to QuickBooks · ${batch?.succeeded ?? result.approved} entries.`,
      }
    } catch (error) {
      return {
        ok: false,
        batchId: null,
        message: error instanceof ApiError ? error.message : 'Could not send the batch to QuickBooks.',
      }
    }
  }, [])

  const recallBatch = useCallback(() => {
    setState((prev) => ({ ...prev, batchSentAt: null, batchId: null }))
  }, [])

  const addOwnerFlag = useCallback(
    async (jobId: string, text: string): Promise<boolean> => {
      const trimmed = text.trim()
      if (!trimmed) return false
      const target = read.findJob(jobId)
      const optimistic: OwnerFlag = {
        id: `flag-${Date.now()}`,
        jobId,
        text: trimmed,
        at: TODAY.nowLabel,
        pending: true,
      }
      setState((prev) => ({ ...prev, ownerFlags: [...prev.ownerFlags, optimistic] }))

      if (!target || !/^[0-9a-f-]{36}$/i.test(target.uuid)) {
        setState((prev) => ({
          ...prev,
          ownerFlags: prev.ownerFlags.map((flag) =>
            flag.id === optimistic.id ? { ...flag, pending: false } : flag,
          ),
        }))
        pushToast(`Flagged for the office · ${jobId}`)
        return true
      }

      try {
        const saved = await addOwnerFlagRequest(target.uuid, trimmed)
        setState((prev) => ({
          ...prev,
          ownerFlags: prev.ownerFlags.map((flag) =>
            flag.id === optimistic.id ? { ...saved, jobId, pending: false } : flag,
          ),
        }))
        await read.refresh()
        pushToast(`Flagged for the office · ${jobId}`)
        return true
      } catch (cause: unknown) {
        setState((prev) => ({
          ...prev,
          ownerFlags: prev.ownerFlags.filter((flag) => flag.id !== optimistic.id),
        }))
        pushToast(cause instanceof ApiError ? cause.message : 'Could not save that flag')
        return false
      }
    },
    [pushToast, read],
  )

  const nudge = useCallback(
    async (itemId: string) => {
      const item = read.queue.find((entry) => entry.id === itemId)
      if (!item) return
      try {
        const sent: OutboundMessage = await nudgeCost(item.id)
        await read.refresh()
        if (sent.delivery === 'sent') {
          pushToast(`Nudge sent to ${item.waitingOn?.name ?? 'the worker'}`)
        } else if (sent.delivery === 'logged') {
          pushToast(`Nudge logged for ${item.waitingOn?.name ?? 'the worker'} — the channel is not configured`)
        } else {
          pushToast(`Nudge saved but delivery failed${sent.error ? `: ${sent.error}` : ''}`)
        }
      } catch (cause) {
        pushToast(cause instanceof ApiError ? cause.message : 'Could not send that nudge')
      }
    },
    [pushToast, read],
  )

  const setJobLabel = useCallback((jobId: string, label: JobLabel) => {
    setState((prev) => ({ ...prev, jobLabels: { ...prev.jobLabels, [jobId]: label } }))
  }, [])

  const value = useMemo<QueueContextValue>(() => {
    const atRisk = state.open.reduce((s, i) => s + i.amount, 0)
    const strongItems = state.open.filter(isStrong)
    const ledgers: Record<string, JobLedger> = {}
    for (const job of read.jobs) {
      const ledger = buildLedger(job, state.open, state.resolutions)
      ledgers[job.id] = ledger
      ledgers[job.uuid] = ledger
    }

    const matchedEntries: MatchedEntry[] = [
      ...read.matched.entries,
      ...state.resolutions
        .filter((r) => r.kind !== 'dismissed' && r.kind !== 'written_off' && r.allocations.length > 0)
        .map((r) => ({
          id: r.id,
          vendor: r.item.vendor,
          amount: r.item.amount,
          jobId: r.allocations.length > 1 ? r.allocations.map((a) => a.jobId).join(' + ') : r.allocations[0].jobId,
          channel: r.item.source === 'qbo' ? ('qbo' as const) : ('whatsapp' as const),
          dayLabel: 'Today',
        })),
    ]

    return {
      state,
      openCount: state.open.length,
      atRisk,
      strongItems,
      ledgers,
      ledger: (jobId: string) => ledgers[jobId],
      matched: {
        count: read.matched.count + (matchedEntries.length - read.matched.entries.length),
        total: matchedEntries.reduce((s, e) => s + e.amount, 0),
        entries: matchedEntries,
      },
      batchId: state.batchId,
      notificationsOpen: read.notifications.filter((n) => !state.snoozed.includes(n.id)).length,
      decide,
      undo,
      setWhy,
      flushBuffer,
      correctField,
      snoozeNotification,
      raiseChangeOrder,
      sendBatch,
      recallBatch,
      addOwnerFlag,
      nudge,
      jobLabels: state.jobLabels,
      setJobLabel,
      toast,
      pushToast,
      clearToast,
    }
  }, [
    state,
    read.jobs,
    read.matched,
    read.notifications,
    decide,
    undo,
    setWhy,
    flushBuffer,
    correctField,
    snoozeNotification,
    raiseChangeOrder,
    sendBatch,
    recallBatch,
    addOwnerFlag,
    nudge,
    setJobLabel,
    toast,
    pushToast,
    clearToast,
  ])

  return <QueueContext.Provider value={value}>{children}</QueueContext.Provider>
}

export function useQueue() {
  const ctx = useContext(QueueContext)
  if (!ctx) throw new Error('useQueue must be used inside QueueProvider')
  return ctx
}
