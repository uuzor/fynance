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
  ApiError,
  allocateCostRecord,
  allocateTimeEntry,
  confirmDuplicateCostRecord,
  correctCostRecord,
  dismissCostRecord,
  dismissTimeEntry,
  getAlerts,
  getMatched,
  getReview,
  nudgeCostRecord,
  rejectDuplicateCostRecord,
  writeOffCostRecord,
  writeOffTimeEntry,
  type ApiMatchedItem,
  type ApiReviewItem,
} from '@/lib/api'
import { timeLabel } from '@/lib/adapters/common'
import { ledgerFor, type JobLedger as LiveJobLedger } from '@/lib/adapters/jobs'
import { useJobs } from '@/lib/jobs-store'
import type { Job, MatchedEntry, QueueItem } from '@/lib/data'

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

export interface JobLedger extends LiveJobLedger {
  job: Job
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
  open: [],
  buffered: [],
  resolutions: [],
  corrections: [],
  snoozed: [],
  batchSentAt: null,
  changeOrders: [],
  ownerFlags: [],
}

export const isStrong = (item: QueueItem) => item.candidates[0]?.confidence === 'strong'

function messageOf(cause: unknown, fallback: string): string {
  return cause instanceof ApiError
    ? cause.message
    : cause instanceof Error
      ? cause.message
      : fallback
}

function shortDate(iso: string): string {
  const date = new Date(`${iso.slice(0, 10)}T00:00:00Z`)
  if (Number.isNaN(date.getTime())) return iso.slice(0, 10)
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(date)
}

function dateOnlyLabel(iso: string): string {
  const date = new Date(`${iso.slice(0, 10)}T00:00:00Z`)
  if (Number.isNaN(date.getTime())) return iso.slice(0, 10)
  return new Intl.DateTimeFormat('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(date)
}

function isoDate(value: string): string | null {
  const trimmed = value.trim()
  if (!trimmed) return null
  const direct = new Date(trimmed)
  if (!Number.isNaN(direct.getTime())) return direct.toISOString().slice(0, 10)
  const withYear = new Date(`${trimmed} ${new Date().getFullYear()}`)
  return Number.isNaN(withYear.getTime())
    ? null
    : withYear.toISOString().slice(0, 10)
}

function toQueueItem(item: ApiReviewItem): QueueItem {
  const receipt =
    item.media[0]?.url ||
    (item.attachments[0] ? `/api/attachments/${item.attachments[0].id}` : null)
  const arrived = timeLabel(item.createdAt)
  const sender = item.sender
  return {
    id: item.id,
    kind: item.kind,
    vendor: item.vendor,
    amount: item.amountCents / 100,
    dateLabel: dateOnlyLabel(item.incurredOn),
    dayLabel: dateOnlyLabel(item.incurredOn),
    source: item.source,
    status: item.status,
    reason: item.reason,
    arrivalLabel: arrived,
    sender: sender ? { workerId: sender.workerId, name: sender.name } : undefined,
    message: item.message ?? undefined,
    messageCaption: sender
      ? `${sender.name} · ${arrived}`
      : item.sourceExternalId ?? undefined,
    receipt,
    receiptAlt: receipt ? `Receipt for ${item.vendor}` : undefined,
    receiptNote:
      receipt && item.attachments.length > 1
        ? `${item.attachments.length} pages attached`
        : undefined,
    fields: {
      vendor: item.vendor,
      amount: (item.amountCents / 100).toFixed(2),
      date: shortDate(item.incurredOn),
    },
    candidates: item.candidates.map((candidate) => ({
      jobId: candidate.jobId,
      confidence: candidate.confidence,
      reasons: candidate.reasons,
      counter: candidate.counter,
      label: candidate.label,
      reference: candidate.reference,
      jobNumber: candidate.jobNumber,
      customer: candidate.customer,
    })),
    duplicateOf: item.duplicateOf
      ? {
          ref:
            item.duplicateOf.reference ??
            item.duplicateOf.jobLabel ??
            'another charge',
          vendor: item.duplicateOf.vendor,
          amount: item.duplicateOf.amountCents / 100,
          dayLabel: dateOnlyLabel(item.duplicateOf.incurredOn),
          jobId: item.duplicateOf.jobId ?? '',
        }
      : undefined,
    qbo:
      item.source === 'qbo' && item.sourceExternalId
        ? { id: item.sourceExternalId, synced: timeLabel(item.createdAt) }
        : undefined,
    waitingOn: item.waitingOn
      ? {
          workerId: item.waitingOn.workerId,
          name: item.waitingOn.workerName,
          askedAt: timeLabel(item.waitingOn.askedAt),
          question: item.waitingOn.question,
        }
      : undefined,
    threadHref: sender ? `/app/chats/${sender.workerId}` : undefined,
  }
}

function toMatchedEntry(item: ApiMatchedItem): MatchedEntry {
  return {
    id: item.id,
    vendor: item.vendor ?? 'Purchase',
    amount: item.amountCents / 100,
    jobId: item.jobId,
    jobReference: item.reference ?? item.jobNumber ?? item.jobLabel,
    channel:
      item.source === 'qbo' || item.source === 'quickbooks' ? 'qbo' : 'whatsapp',
    dayLabel: dateOnlyLabel(item.incurredOn),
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
  loading: boolean
  error: string | null
  refresh: () => Promise<void>
  decide: (itemId: string, kind: DecisionKind, allocations: Allocation[]) => Promise<string>
  undo: () => void
  setWhy: (resolutionId: string, why: string) => void
  flushBuffer: () => void
  correctField: (itemId: string, field: 'vendor' | 'amount' | 'date', value: string) => Promise<boolean>
  nudgeItem: (itemId: string) => Promise<void>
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
  const { jobs } = useJobs()
  const [state, setState] = useState<State>(initialState)
  const [matched, setMatched] = useState<MatchedSummary>({ count: 0, total: 0, entries: [] })
  const [notificationsOpen, setNotificationsOpen] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [toast, setToast] = useState<Toast | null>(null)
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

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

  const refresh = useCallback(async () => {
    setError(null)
    try {
      const [review, matchedResponse, alerts] = await Promise.all([
        getReview(200),
        getMatched(200),
        getAlerts('open').catch(() => []),
      ])
      if (!mounted.current) return
      setState((prev) => ({
        ...prev,
        open: review.items.map(toQueueItem),
        buffered: [],
      }))
      const entries = matchedResponse.items.map(toMatchedEntry)
      setMatched({
        count: entries.length,
        total: entries.reduce((sum, entry) => sum + entry.amount, 0),
        entries,
      })
      setNotificationsOpen(alerts.length)
    } catch (cause) {
      if (!mounted.current) return
      setError(messageOf(cause, 'Could not load the workbench queue'))
    } finally {
      if (mounted.current) setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const decide = useCallback(
    async (itemId: string, kind: DecisionKind, allocations: Allocation[]): Promise<string> => {
      const item = state.open.find((row) => row.id === itemId)
      if (!item) throw new Error('This item is no longer in the queue.')
      const at = timeLabel(new Date().toISOString())
      const cents = allocations.map((allocation) => ({
        jobId: allocation.jobId,
        amountCents: Math.round(allocation.amount * 100),
      }))

      try {
        if (item.kind === 'time_entry') {
          if (kind === 'dismissed') {
            await dismissTimeEntry(item.id, 'Dismissed from the workbench')
          } else if (kind === 'written_off') {
            await writeOffTimeEntry(item.id, 'Written off from the workbench')
          } else {
            const jobId = cents[0]?.jobId
            if (!jobId || cents.length !== 1) {
              throw new Error('Labour entries can only be assigned to one job.')
            }
            await allocateTimeEntry(item.id, jobId)
          }
        } else if (item.status === 'duplicate') {
          if (kind === 'dismissed' || kind === 'written_off') {
            await confirmDuplicateCostRecord(item.id)
          } else {
            const jobId = cents[0]?.jobId
            if (!jobId || cents.length !== 1) {
              throw new Error('A duplicate can only be moved to one job.')
            }
            await rejectDuplicateCostRecord(item.id, {
              jobId,
              amountCents: cents[0].amountCents,
            })
          }
        } else if (kind === 'dismissed') {
          await dismissCostRecord(item.id, 'Dismissed from the workbench')
        } else if (kind === 'written_off') {
          await writeOffCostRecord(item.id, 'Written off from the workbench')
        } else {
          await allocateCostRecord(item.id, cents, 'Allocated from the workbench')
        }
      } catch (cause) {
        await refresh()
        throw new Error(messageOf(cause, 'Could not save this decision.'))
      }

      resolutionSeq += 1
      const resolutionId = `res-${resolutionSeq}`
      setState((prev) => {
        const index = prev.open.findIndex((row) => row.id === itemId)
        const resolution: Resolution = {
          id: resolutionId,
          item,
          index: index < 0 ? 0 : index,
          kind,
          allocations:
            kind === 'dismissed' || kind === 'written_off' ? [] : allocations,
          at,
        }
        return {
          ...prev,
          open: prev.open.filter((row) => row.id !== itemId),
          resolutions: [...prev.resolutions, resolution],
        }
      })
      await refresh()
      return resolutionId
    },
    [state.open, refresh],
  )

  const undo = useCallback(() => {
    pushToast('Live decisions cannot be undone here. Correct the job from its dossier.')
  }, [pushToast])

  const setWhy = useCallback((resolutionId: string, why: string) => {
    setState((prev) => ({
      ...prev,
      resolutions: prev.resolutions.map((row) =>
        row.id === resolutionId ? { ...row, why } : row,
      ),
    }))
  }, [])

  const flushBuffer = useCallback(() => {
    setState((prev) =>
      prev.buffered.length === 0
        ? prev
        : { ...prev, open: [...prev.open, ...prev.buffered], buffered: [] },
    )
  }, [])

  const correctField = useCallback(
    async (
      itemId: string,
      field: 'vendor' | 'amount' | 'date',
      value: string,
    ): Promise<boolean> => {
      const target = state.open.find((row) => row.id === itemId)
      if (!target) return false
      if (target.kind === 'time_entry') {
        pushToast('Labour entries cannot be corrected here.')
        return false
      }
      const next = value.trim()
      if (!next || next === target.fields[field]) return false

      const patch: { vendor?: string; amountCents?: number; incurredOn?: string } = {}
      let to = next
      if (field === 'vendor') {
        patch.vendor = next
      } else if (field === 'amount') {
        const parsed = Number(next.replace(/[$,\s]/g, ''))
        if (!Number.isFinite(parsed) || parsed <= 0) {
          pushToast('Enter a positive amount.')
          return false
        }
        patch.amountCents = Math.round(parsed * 100)
        to = parsed.toFixed(2)
      } else {
        const iso = isoDate(next)
        if (!iso) {
          pushToast('Enter a date like 17 Dec or 2026-12-17.')
          return false
        }
        patch.incurredOn = iso
        to = shortDate(iso)
      }

      try {
        await correctCostRecord(itemId, patch)
      } catch (cause) {
        pushToast(messageOf(cause, 'Could not save that correction.'))
        return false
      }

      correctionSeq += 1
      setState((prev) => ({
        ...prev,
        open: prev.open.map((row) => {
          if (row.id !== itemId) return row
          const fields = { ...row.fields, [field]: to }
          return {
            ...row,
            fields,
            ...(field === 'vendor' ? { vendor: to } : {}),
            ...(field === 'amount' ? { amount: Number(to) } : {}),
            ...(field === 'date' && patch.incurredOn ? { dateLabel: dateOnlyLabel(patch.incurredOn) } : {}),
          }
        }),
        corrections: [
          ...prev.corrections,
          {
            id: `cor-${correctionSeq}`,
            itemId,
            field,
            from: target.fields[field],
            to,
            at: timeLabel(new Date().toISOString()),
          },
        ],
      }))
      return true
    },
    [state.open, pushToast],
  )

  const nudgeItem = useCallback(
    async (itemId: string) => {
      try {
        await nudgeCostRecord(itemId)
        pushToast('Reminder sent — one per day, inside quiet hours.')
      } catch (cause) {
        pushToast(messageOf(cause, 'Could not send the reminder.'))
      }
    },
    [pushToast],
  )

  const snoozeNotification = useCallback((id: string) => {
    setState((prev) =>
      prev.snoozed.includes(id)
        ? prev
        : { ...prev, snoozed: [...prev.snoozed, id] },
    )
  }, [])

  const raiseChangeOrder = useCallback((id: string) => {
    setState((prev) =>
      prev.changeOrders.includes(id)
        ? prev
        : { ...prev, changeOrders: [...prev.changeOrders, id] },
    )
  }, [])

  const sendBatch = useCallback(() => {
    setState((prev) => ({ ...prev, batchSentAt: timeLabel(new Date().toISOString()) }))
  }, [])

  const recallBatch = useCallback(() => {
    setState((prev) => ({ ...prev, batchSentAt: null }))
  }, [])

  const addOwnerFlag = useCallback((jobId: string, text: string) => {
    setState((prev) => ({
      ...prev,
      ownerFlags: [
        ...prev.ownerFlags,
        {
          id: `flag-${prev.ownerFlags.length + 1}`,
          jobId,
          text,
          at: timeLabel(new Date().toISOString()),
        },
      ],
    }))
  }, [])

  const ledgers = useMemo<Record<string, JobLedger>>(() => {
    const out: Record<string, JobLedger> = {}
    for (const job of jobs) {
      const entry = { ...ledgerFor(job), job }
      const key = job.uuid ?? job.id
      out[key] = entry
      out[job.id] = entry
      if (job.reference) out[job.reference] = entry
    }
    return out
  }, [jobs])

  const value = useMemo<QueueContextValue>(() => {
    const atRisk = state.open.reduce((sum, item) => sum + item.amount, 0)
    const strongItems = state.open.filter(isStrong)
    return {
      state,
      openCount: state.open.length,
      atRisk,
      strongItems,
      ledgers,
      ledger: (jobId: string) => ledgers[jobId],
      matched,
      notificationsOpen,
      loading,
      error,
      refresh,
      decide,
      undo,
      setWhy,
      flushBuffer,
      correctField,
      nudgeItem,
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
    ledgers,
    matched,
    notificationsOpen,
    loading,
    error,
    refresh,
    decide,
    undo,
    setWhy,
    flushBuffer,
    correctField,
    nudgeItem,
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
