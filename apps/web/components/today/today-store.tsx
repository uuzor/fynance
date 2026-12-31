'use client'

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import {
  getTodayFloor,
  syncConnection,
  type ApiTodayFloor,
} from '@/lib/api'

interface TodayState {
  data: ApiTodayFloor | null
  loading: boolean
  refreshing: boolean
  error: string | null
  refresh: () => Promise<void>
  syncFeed: (connectionId: string) => Promise<void>
}

const TodayContext = createContext<TodayState | null>(null)

export function TodayProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<ApiTodayFloor | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    setRefreshing(true)
    try {
      const next = await getTodayFloor()
      setData(next)
      setError(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load today')
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const syncFeed = useCallback(
    async (connectionId: string) => {
      await syncConnection(connectionId)
      await refresh()
    },
    [refresh],
  )

  const value = useMemo(
    () => ({ data, loading, refreshing, error, refresh, syncFeed }),
    [data, loading, refreshing, error, refresh, syncFeed],
  )

  return <TodayContext.Provider value={value}>{children}</TodayContext.Provider>
}

export function useToday(): TodayState {
  const value = useContext(TodayContext)
  if (!value) throw new Error('useToday must be used inside TodayProvider')
  return value
}
