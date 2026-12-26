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
  CONNECTIONS,
  JOBS,
  MATCHED_TODAY,
  MATCHED_TODAY_BASE,
  NOTIFICATIONS,
  QUEUE_BUFFER_SEED,
  QUEUE_SEED,
  THREADS,
  WORKERS,
  type Connection,
  type Job,
  type JobNotification,
  type MatchedEntry,
  type OwnerFlag,
  type QueueItem,
  type Thread,
  type Worker,
} from '@/lib/data'
import {
  ApiError,
  DATA_SOURCE,
  getConnectionHealth,
  getJob,
  listAlerts,
  listJobs,
  listMatched,
  listOwnerFlags,
  listReview,
  listThreads,
  listWorkers,
} from '@/lib/api'
import { createJobIndex, type JobIndex } from './adapters/common'
import { toJob, toJobDetail } from './adapters/jobs'
import { toMatchedEntry, toQueueItem } from './adapters/queue'
import { toWorker } from './adapters/workers'
import { toThreads } from './adapters/threads'
import { toNotification } from './adapters/notifications'
import { toConnection } from './adapters/connections'

export interface MatchedData {
  count: number
  total: number
  entries: MatchedEntry[]
}

export interface ReadData {
  source: 'mock' | 'api'
  loading: boolean
  error: string | null
  updatedAt: string | null
  jobs: Job[]
  queue: QueueItem[]
  buffered: QueueItem[]
  matched: MatchedData
  workers: Worker[]
  threads: Thread[]
  notifications: JobNotification[]
  connections: Connection[]
  ownerFlags: OwnerFlag[]
}

interface ReadDataContextValue extends ReadData {
  refresh: () => Promise<void>
  loadJobDetail: (jobId: string) => Promise<Job | null>
  findJob: (ref: string | null | undefined) => Job | undefined
  findWorker: (ref: string | null | undefined) => Worker | undefined
}

const mockMatched: MatchedData = {
  count: MATCHED_TODAY_BASE.count,
  total: MATCHED_TODAY_BASE.total,
  entries: MATCHED_TODAY,
}

const mockData: ReadData = {
  source: 'mock',
  loading: false,
  error: null,
  updatedAt: null,
  jobs: JOBS,
  queue: QUEUE_SEED,
  buffered: QUEUE_BUFFER_SEED,
  matched: mockMatched,
  workers: WORKERS,
  threads: THREADS,
  notifications: NOTIFICATIONS,
  connections: CONNECTIONS,
  ownerFlags: [],
}

const emptyData: ReadData = {
  ...mockData,
  source: 'api',
  loading: true,
  jobs: [],
  queue: [],
  buffered: [],
  matched: { count: 0, total: 0, entries: [] },
  workers: [],
  threads: [],
  notifications: [],
  connections: [],
  ownerFlags: [],
}

const initialData: ReadData = DATA_SOURCE === 'mock' ? mockData : emptyData

const ReadDataContext = createContext<ReadDataContextValue | null>(null)

function mergeDetail(previous: Job[], next: Job[], detailedIds: Set<string>): Job[] {
  const details = new Map(
    previous.filter((job) => detailedIds.has(job.uuid)).map((job) => [job.uuid, job]),
  )
  return next.map((job) => details.get(job.uuid) ?? job)
}

export function ReadDataProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<ReadData>(initialData)
  const inFlight = useRef(false)
  const detailedIds = useRef(new Set<string>())

  useEffect(() => {
    if (data.source === 'api') detailedIds.current.clear()
  }, [data.source])

  const refresh = useCallback(async () => {
    if (DATA_SOURCE === 'mock' || inFlight.current) return
    inFlight.current = true
    try {
      const [
        jobsResult,
        reviewResult,
        matchedResult,
        workersResult,
        threadsResult,
        alertsResult,
        connectionsResult,
        ownerFlagsResult,
      ] = await Promise.allSettled([
        listJobs({ limit: 200 }),
        listReview({ limit: 200 }),
        listMatched(200),
        listWorkers(),
        listThreads(),
        listAlerts('open'),
        getConnectionHealth(),
        listOwnerFlags(),
      ])

      const results = [
        jobsResult,
        reviewResult,
        matchedResult,
        workersResult,
        threadsResult,
        alertsResult,
        connectionsResult,
        ownerFlagsResult,
      ]
      if (
        results.every(
          (result) => result.status === 'rejected' && result.reason instanceof ApiError && result.reason.status === 0,
        )
      ) {
        setData({
          ...mockData,
          error: 'API unreachable — showing demo data',
          updatedAt: new Date().toISOString(),
        })
        return
      }

      if (jobsResult.status !== 'fulfilled') {
        setData((previous) => ({
          ...previous,
          loading: false,
          error: jobsResult.reason instanceof Error ? jobsResult.reason.message : 'Jobs could not load',
        }))
        return
      }

      setData((previous) => {
        const jobs = mergeDetail(
          previous.jobs,
          jobsResult.value.items.map((row) => toJob(row)),
          detailedIds.current,
        )
        const index: JobIndex = createJobIndex(jobs)
        const queue =
          reviewResult.status === 'fulfilled'
            ? reviewResult.value.items.map((item) => toQueueItem(item, index))
            : previous.queue
        const matched =
          matchedResult.status === 'fulfilled'
            ? (() => {
                const entries = matchedResult.value.items.map((row) => toMatchedEntry(row, index))
                return {
                  count: entries.length,
                  total: entries.reduce((sum, entry) => sum + entry.amount, 0),
                  entries,
                }
              })()
            : previous.matched
        const workers =
          workersResult.status === 'fulfilled'
            ? workersResult.value.map((row) => toWorker(row, index))
            : previous.workers
        const threads =
          threadsResult.status === 'fulfilled' ? toThreads(threadsResult.value, index) : previous.threads
        const notifications =
          alertsResult.status === 'fulfilled'
            ? alertsResult.value.map((alert) => toNotification(alert, index))
            : previous.notifications
        const connections =
          connectionsResult.status === 'fulfilled'
            ? connectionsResult.value.map(toConnection)
            : previous.connections
        const ownerFlags =
          ownerFlagsResult.status === 'fulfilled'
            ? ownerFlagsResult.value.map((row) => ({
                id: row.id,
                jobId: index.idFor(row.jobId) ?? row.jobId,
                text: row.text,
                at: row.at,
                author: row.author,
              }))
            : previous.ownerFlags
        const failures = [
          reviewResult,
          matchedResult,
          workersResult,
          threadsResult,
          alertsResult,
          connectionsResult,
          ownerFlagsResult,
        ].filter((result) => result.status === 'rejected')

        return {
          ...previous,
          source: 'api',
          loading: false,
          error:
            failures.length > 0
              ? `${failures.length} read ${failures.length === 1 ? 'endpoint' : 'endpoints'} unavailable`
              : null,
          updatedAt: new Date().toISOString(),
          jobs,
          queue,
          buffered: reviewResult.status === 'fulfilled' ? [] : previous.buffered,
          matched,
          workers,
          threads,
          notifications,
          connections,
          ownerFlags,
        }
      })
    } finally {
      inFlight.current = false
    }
  }, [])

  useEffect(() => {
    if (DATA_SOURCE === 'mock') return
    void refresh()
    const timer = setInterval(() => void refresh(), 15_000)
    return () => clearInterval(timer)
  }, [refresh])

  const loadJobDetail = useCallback(
    async (jobId: string): Promise<Job | null> => {
      if (DATA_SOURCE === 'mock') {
        return JOBS.find((job) => job.uuid === jobId || job.id === jobId) ?? null
      }
      try {
        const detail = toJobDetail(await getJob(jobId))
        detailedIds.current.add(detail.uuid)
        setData((previous) => ({
          ...previous,
          jobs: previous.jobs.some((job) => job.uuid === detail.uuid)
            ? previous.jobs.map((job) => (job.uuid === detail.uuid ? detail : job))
            : [...previous.jobs, detail],
          error: null,
        }))
        return detail
      } catch (error) {
        setData((previous) => ({
          ...previous,
          error: error instanceof Error ? error.message : 'Job detail could not load',
        }))
        return null
      }
    },
    [],
  )

  const findJob = useCallback(
    (ref: string | null | undefined) =>
      ref
        ? data.jobs.find((job) => job.id === ref || job.uuid === ref || job.reference === ref)
        : undefined,
    [data.jobs],
  )

  const findWorker = useCallback(
    (ref: string | null | undefined) => (ref ? data.workers.find((worker) => worker.id === ref) : undefined),
    [data.workers],
  )

  const value = useMemo<ReadDataContextValue>(
    () => ({ ...data, refresh, loadJobDetail, findJob, findWorker }),
    [data, refresh, loadJobDetail, findJob, findWorker],
  )

  return <ReadDataContext.Provider value={value}>{children}</ReadDataContext.Provider>
}

export function useReadData() {
  const context = useContext(ReadDataContext)
  if (!context) throw new Error('useReadData must be used inside ReadDataProvider')
  return context
}
