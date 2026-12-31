'use client'

import { createContext, useCallback, useContext, useMemo, useState } from 'react'
import { THREADS, TODAY, type Thread, type ThreadMessage } from '@/lib/data'
import { useQueue } from '../queue-store'

interface ThreadsValue {
  threads: Thread[]
  send: (threadId: string, text: string, template?: string) => boolean
}

const ThreadsContext = createContext<ThreadsValue | null>(null)

export function ThreadsProvider({ children }: { children: React.ReactNode }) {
  const { pushToast } = useQueue()
  const [threads, setThreads] = useState<Thread[]>(() =>
    THREADS.map((t) => ({ ...t, messages: [...t.messages] })),
  )

  const send = useCallback(
    (threadId: string, raw: string, template?: string) => {
      const text = raw.trim()
      if (!text) return false
      const target = threads.find((t) => t.id === threadId)
      if (!target) return false

      const message: ThreadMessage = {
        id: `local-${Date.now()}`,
        from: 'office',
        timeLabel: TODAY.nowLabel,
        text,
        template,
      }

      setThreads((prev) =>
        prev.map((t) =>
          t.id === threadId
            ? {
                ...t,
                status: t.status === 'needs_reply' ? 'waiting' : t.status,
                timeLabel: TODAY.nowLabel,
                preview: text,
                messages: [...t.messages, message],
              }
            : t,
        ),
      )
      pushToast(
        `Sent to ${target.name.split(' ')[0]} via ${target.channel === 'whatsapp' ? 'WhatsApp' : 'SMS'} · logged on the thread`,
      )
      return true
    },
    [pushToast, threads],
  )

  const value = useMemo(() => ({ threads, send }), [threads, send])
  return <ThreadsContext.Provider value={value}>{children}</ThreadsContext.Provider>
}

export function useThreads() {
  const ctx = useContext(ThreadsContext)
  if (!ctx) throw new Error('useThreads must be used inside ThreadsProvider')
  return ctx
}
