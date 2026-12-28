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
  addOwnerFlag as addOwnerFlagRequest,
  authorizeJobber,
  createJob as createJobRequest,
  getCurrentJobberConnection,
  getJob,
  listJobs,
  listOwnerFlags,
  syncJobberJobs,
  type ConnectionRow,
  type CreateJobInput,
  type JobImportStats,
  type OwnerFlagDto,
} from '@/lib/api'
import type { Job } from '@/lib/data'
import { toJob, toJobDetail, type JobLedger, ledgerFor } from '@/lib/adapters/jobs'

interface JobsContextValue {
  jobs: Job[]
  loading: boolean
  error: string | null
  refreshedAt: string | null
  connection: ConnectionRow | null
  connectionLoaded: boolean
  creating: boolean
  importing: boolean
  ownerFlags: OwnerFlagDto[]
  findJob: (id: string) => Job | undefined
  ledger: (job: Job) => JobLedger
  ensureJob: (id: string) => Promise<Job | undefined>
  refreshJob: (id: string) => Promise<Job | undefined>
  detailLoading: (id: string) => boolean
  detailError: (id: string) => string | null
  refresh: () => Promise<void>
  createJob: (input: CreateJobInput) => Promise<Job>
  importJobs: () => Promise<JobImportStats | null>
  addOwnerFlag: (jobId: string, text: string) => Promise<OwnerFlagDto>
}

const JobsContext = createContext<JobsContextValue | null>(null)

function errorMessage(cause: unknown, fallback: string): string {
  return cause instanceof ApiError ? cause.message : cause instanceof Error ? cause.message : fallback
}

function mergeJob(list: Job[], job: Job): Job[] {
  const index = list.findIndex((row) => row.uuid === job.uuid)
  if (index === -1) return [job, ...list]
  const next = [...list]
  next[index] = job
  return next
}

export function JobsProvider({ children }: { children: ReactNode }) {
  const [jobs, setJobs] = useState<Job[]>([])
  const [details, setDetails] = useState<Record<string, Job>>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [refreshedAt, setRefreshedAt] = useState<string | null>(null)
  const [connection, setConnection] = useState<ConnectionRow | null>(null)
  const [connectionLoaded, setConnectionLoaded] = useState(false)
  const [creating, setCreating] = useState(false)
  const [importing, setImporting] = useState(false)
  const [ownerFlags, setOwnerFlags] = useState<OwnerFlagDto[]>([])
  const [detailLoadingIds, setDetailLoadingIds] = useState<Set<string>>(new Set())
  const [detailErrors, setDetailErrors] = useState<Record<string, string>>({})
  const detailsRef = useRef<Record<string, Job>>({})
  const inFlight = useRef<Map<string, Promise<Job | undefined>>>(new Map())
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const refresh = useCallback(async () => {
    setError(null)
    try {
      const [response, flags] = await Promise.all([
        listJobs({ limit: 200 }),
        listOwnerFlags().catch(() => [] as OwnerFlagDto[]),
      ])
      if (!mounted.current) return
      setJobs(response.items.map(toJob))
      setOwnerFlags(flags)
      setRefreshedAt(new Date().toISOString())
      detailsRef.current = {}
      setDetails({})
    } catch (cause) {
      if (!mounted.current) return
      setError(errorMessage(cause, 'Could not load jobs'))
    }
  }, [])

  useEffect(() => {
    void (async () => {
      setLoading(true)
      await refresh()
      try {
        const current = await getCurrentJobberConnection()
        if (mounted.current) setConnection(current)
      } catch {
        if (mounted.current) setConnection(null)
      } finally {
        if (mounted.current) {
          setConnectionLoaded(true)
          setLoading(false)
        }
      }
    })()
  }, [refresh])

  const ensureJob = useCallback(async (id: string): Promise<Job | undefined> => {
    const cached = detailsRef.current[id]
    if (cached) return cached
    const pending = inFlight.current.get(id)
    if (pending) return pending

    setDetailLoadingIds((prev) => {
      const next = new Set(prev)
      next.add(id)
      return next
    })
    setDetailErrors((prev) => {
      if (!(id in prev)) return prev
      const next = { ...prev }
      delete next[id]
      return next
    })

    const request = getJob(id)
      .then((response) => {
        const job = toJobDetail(response)
        detailsRef.current = { ...detailsRef.current, [id]: job }
        if (mounted.current) {
          setDetails(detailsRef.current)
          setJobs((prev) => mergeJob(prev, job))
        }
        return job
      })
      .catch((cause: unknown) => {
        if (mounted.current) {
          setDetailErrors((prev) => ({
            ...prev,
            [id]: errorMessage(cause, 'Could not load this job'),
          }))
        }
        return undefined
      })
      .finally(() => {
        inFlight.current.delete(id)
        if (mounted.current) {
          setDetailLoadingIds((prev) => {
            const next = new Set(prev)
            next.delete(id)
            return next
          })
        }
      })
    inFlight.current.set(id, request)
    return request
  }, [])

  const refreshJob = useCallback(
    async (id: string): Promise<Job | undefined> => {
      if (!id) return undefined
      const next = { ...detailsRef.current }
      delete next[id]
      detailsRef.current = next
      if (mounted.current) setDetails(next)
      inFlight.current.delete(id)
      return ensureJob(id)
    },
    [ensureJob],
  )

  const createJob = useCallback(async (input: CreateJobInput): Promise<Job> => {
    setCreating(true)
    try {
      const response = await createJobRequest(input)
      const job = toJobDetail(response)
      detailsRef.current = { ...detailsRef.current, [job.uuid as string]: job }
      setDetails(detailsRef.current)
      setJobs((prev) => mergeJob(prev, job))
      setRefreshedAt(new Date().toISOString())
      return job
    } finally {
      if (mounted.current) setCreating(false)
    }
  }, [])

  const addOwnerFlag = useCallback(async (jobId: string, text: string) => {
    const flag = await addOwnerFlagRequest(jobId, text)
    if (mounted.current) setOwnerFlags((prev) => [flag, ...prev])
    return flag
  }, [])

  const importJobs = useCallback(async (): Promise<JobImportStats | null> => {
    if (!connection) {
      const response = await authorizeJobber('/app/jobs')
      window.location.assign(response.url)
      return null
    }
    setImporting(true)
    try {
      const stats = await syncJobberJobs(connection.id)
      await refresh()
      return stats
    } finally {
      if (mounted.current) setImporting(false)
    }
  }, [connection, refresh])

  const findJob = useCallback(
    (id: string) => details[id] ?? jobs.find((job) => job.uuid === id),
    [details, jobs],
  )
  const detailLoading = useCallback((id: string) => detailLoadingIds.has(id), [detailLoadingIds])
  const detailError = useCallback((id: string) => detailErrors[id] ?? null, [detailErrors])

  const value = useMemo<JobsContextValue>(
    () => ({
      jobs,
      loading,
      error,
      refreshedAt,
      connection,
      connectionLoaded,
      creating,
      importing,
      ownerFlags,
      findJob,
      ledger: ledgerFor,
      ensureJob,
      refreshJob,
      detailLoading,
      detailError,
      refresh,
      createJob,
      importJobs,
      addOwnerFlag,
    }),
    [
      jobs,
      loading,
      error,
      refreshedAt,
      connection,
      connectionLoaded,
      creating,
      importing,
      ownerFlags,
      findJob,
      ensureJob,
      refreshJob,
      detailLoading,
      detailError,
      refresh,
      createJob,
      importJobs,
      addOwnerFlag,
    ],
  )

  return <JobsContext.Provider value={value}>{children}</JobsContext.Provider>
}

export function useJobs(): JobsContextValue {
  const value = useContext(JobsContext)
  if (!value) throw new Error('useJobs must be used inside JobsProvider')
  return value
}
