'use client'

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import {
  JOB_BY_ID,
  MATCHED_TODAY,
  MATCHED_TODAY_BASE,
  NOTIFICATIONS,
  QUEUE_BUFFER_SEED,
  QUEUE_SEED,
  TODAY,
  pct,
  type CostRow,
  type Job,
  type MatchedEntry,
  type QueueItem,
} from '@/lib/data'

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

export interface OwnerFlag {
  id: string
  jobId: string
  text: string
  at: string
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
  changeOrders: string[]
  ownerFlags: OwnerFlag[]
}

const initialState: State = {
  open: QUEUE_SEED,
  buffered: QUEUE_BUFFER_SEED,
  resolutions: [],
  corrections: [],
  snoozed: [],
  batchSentAt: null,
  changeOrders: [],
  ownerFlags: [],
}

export const isStrong = (item: QueueItem) => item.candidates[0]?.confidence === 'strong'

function appendUnique(list: QueueItem[], additions: QueueItem[]) {
  const seen = new Set(list.map((i) => i.id))
  return [...list, ...additions.filter((a) => !seen.has(a.id))]
}

function buildLedger(job: Job, open: QueueItem[], resolutions: Resolution[]): JobLedger {
  const baseMaterial = job.costs.filter((c) => c.category === 'material').reduce((s, c) => s + c.amount, 0)
  const baseLabour = job.costs.filter((c) => c.category === 'labour').reduce((s, c) => s + c.amount, 0)

  const addedRows: CostRow[] = []
  for (const r of resolutions) {
    if (r.kind === 'dismissed' || r.kind === 'written_off') continue
    r.allocations
      .filter((a) => a.jobId === job.id)
      .forEach((a, idx) => {
        addedRows.push({
          id: `${r.id}-${job.id}-${idx}`,
          vendor: r.item.vendor,
          amount: a.amount,
          dayLabel: 'Today',
          source: r.item.source === 'voice' ? 'whatsapp' : (r.item.source as CostRow['source']),
          category: 'material',
          ref: r.kind === 'split' ? `split of ${r.item.id}` : `decision ${r.id}`,
          receipt: Boolean(r.item.receipt),
          fromResolution: true,
        })
      })
  }

  const materialSpent = baseMaterial + addedRows.reduce((s, r) => s + r.amount, 0)
  const labourSpent = baseLabour
  const known = materialSpent + labourSpent
  const unknown = open
    .filter((i) => i.status !== 'duplicate' && i.candidates[0]?.jobId === job.id)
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
  sendBatch: () => void
  recallBatch: () => void
  addOwnerFlag: (jobId: string, text: string) => void
  toast: Toast | null
  pushToast: (text: string, undoable?: boolean) => void
  clearToast: () => void
}

const QueueContext = createContext<QueueContextValue | null>(null)

let toastSeq = 0
let resolutionSeq = 0
let correctionSeq = 0

export function QueueProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>(initialState)
  const [toast, setToast] = useState<Toast | null>(null)
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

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
      setState((prev) => {
        const index = prev.open.findIndex((i) => i.id === itemId)
        if (index < 0) return prev
        const item = prev.open[index]
        const resolution: Resolution = {
          id: resolutionId,
          item,
          index,
          kind,
          allocations: kind === 'dismissed' || kind === 'written_off' ? [] : allocations,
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
      return resolutionId
    },
    [],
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
      setState((prev) => {
        const target = prev.open.find((i) => i.id === itemId)
        if (!target) return prev
        const from = target.fields[field]
        const next = value.trim()
        if (!next || next === from) return prev
        if (field === 'amount') {
          const parsed = Number(next.replace(/[$,\s]/g, ''))
          if (!Number.isFinite(parsed) || parsed <= 0) return prev
          return {
            ...prev,
            open: prev.open.map((i) =>
              i.id === itemId
                ? {
                    ...i,
                    amount: Math.round(parsed * 100) / 100,
                    fields: { ...i.fields, amount: parsed.toFixed(2) },
                  }
                : i,
            ),
            corrections: [
              ...prev.corrections,
              { id: `cor-${++correctionSeq}`, itemId, field, from, to: parsed.toFixed(2), at: TODAY.nowLabel },
            ],
          }
        }
        return {
          ...prev,
          open: prev.open.map((i) => {
            if (i.id !== itemId) return i
            const fields = { ...i.fields, [field]: next }
            return {
              ...i,
              fields,
              ...(field === 'vendor' ? { vendor: next } : {}),
              ...(field === 'date' ? { dateLabel: next } : {}),
            }
          }),
          corrections: [
            ...prev.corrections,
            { id: `cor-${++correctionSeq}`, itemId, field, from, to: next, at: TODAY.nowLabel },
          ],
        }
      })
    },
    [],
  )

  const snoozeNotification = useCallback((id: string) => {
    setState((prev) => (prev.snoozed.includes(id) ? prev : { ...prev, snoozed: [...prev.snoozed, id] }))
  }, [])

  const raiseChangeOrder = useCallback((id: string) => {
    setState((prev) =>
      prev.changeOrders.includes(id) ? prev : { ...prev, changeOrders: [...prev.changeOrders, id] },
    )
  }, [])

  const sendBatch = useCallback(() => {
    setState((prev) => ({ ...prev, batchSentAt: TODAY.nowLabel }))
  }, [])

  const recallBatch = useCallback(() => {
    setState((prev) => ({ ...prev, batchSentAt: null }))
  }, [])

  const addOwnerFlag = useCallback((jobId: string, text: string) => {
    setState((prev) => ({
      ...prev,
      ownerFlags: [
        ...prev.ownerFlags,
        { id: `flag-${prev.ownerFlags.length + 1}`, jobId, text, at: TODAY.nowLabel },
      ],
    }))
  }, [])

  const value = useMemo<QueueContextValue>(() => {
    const atRisk = state.open.reduce((s, i) => s + i.amount, 0)
    const strongItems = state.open.filter(isStrong)
    const ledgers: Record<string, JobLedger> = {}
    for (const id of Object.keys(JOB_BY_ID)) {
      ledgers[id] = buildLedger(JOB_BY_ID[id], state.open, state.resolutions)
    }

    const matchedEntries: MatchedEntry[] = [
      ...MATCHED_TODAY,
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
        count: MATCHED_TODAY_BASE.count + (matchedEntries.length - MATCHED_TODAY.length),
        total: matchedEntries.reduce((s, e) => s + e.amount, 0),
        entries: matchedEntries,
      },
      notificationsOpen: NOTIFICATIONS.filter((n) => !state.snoozed.includes(n.id)).length,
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
      toast,
      pushToast,
      clearToast,
    }
  }, [
    state,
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
