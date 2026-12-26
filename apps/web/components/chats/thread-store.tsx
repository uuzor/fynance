'use client'

import { createContext, useCallback, useContext, useMemo, useState } from 'react'
import { TODAY, type Thread, type ThreadMessage } from '@/lib/data'
import { ApiError, sendThreadMessage } from '@/lib/api'
import { useReadData } from '@/lib/read-data'
import { useQueue } from '../queue-store'

interface ThreadsValue {
  threads: Thread[]
  send: (threadId: string, text: string, template?: string) => boolean
}

const ThreadsContext = createContext<ThreadsValue | null>(null)

export function ThreadsProvider({ children }: { children: React.ReactNode }) {
  const { pushToast } = useQueue()
  const { threads: readThreads, refresh, source } = useReadData()
  const [local, setLocal] = useState<Record<string, ThreadMessage[]>>({})

  const threads = useMemo<Thread[]>(
    () =>
      readThreads.map((thread) => {
        const extra = local[thread.id]
        if (!extra || extra.length === 0) return thread
        const last = extra[extra.length - 1]
        return {
          ...thread,
          status: thread.status === 'needs_reply' ? 'waiting' : thread.status,
          timeLabel: last.timeLabel,
          preview: last.text ?? thread.preview,
          messages: [...thread.messages, ...extra],
        }
      }),
    [local, readThreads],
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

      setLocal((previous) => ({
        ...previous,
        [threadId]: [...(previous[threadId] ?? []), message],
      }))
      const name = target.name.split(' ')[0]
      const channelLabel = target.channel === 'whatsapp' ? 'WhatsApp' : 'SMS'

      if (source === 'api' && target.workerId) {
        void sendThreadMessage(threadId, text, template)
          .then(async (sent) => {
            await refresh()
            setLocal((previous) => ({
              ...previous,
              [threadId]: (previous[threadId] ?? []).filter((entry) => entry.id !== message.id),
            }))
            if (sent.delivery === 'sent') {
              pushToast(`Sent to ${name} via ${channelLabel} · logged on the thread`)
            } else if (sent.delivery === 'logged') {
              pushToast(`Logged for ${name} via ${channelLabel} — the channel is not configured`)
            } else {
              pushToast(`Saved but delivery failed${sent.error ? `: ${sent.error}` : ''}`)
            }
          })
          .catch((cause: unknown) => {
            setLocal((previous) => ({
              ...previous,
              [threadId]: (previous[threadId] ?? []).filter((entry) => entry.id !== message.id),
            }))
            pushToast(cause instanceof ApiError ? cause.message : 'Could not send that message')
          })
      } else {
        pushToast(`Sent to ${name} via ${channelLabel} · logged on the thread`)
      }
      return true
    },
    [pushToast, refresh, source, threads],
  )

  const value = useMemo(() => ({ threads, send }), [threads, send])
  return <ThreadsContext.Provider value={value}>{children}</ThreadsContext.Provider>
}

export function useThreads() {
  const ctx = useContext(ThreadsContext)
  if (!ctx) throw new Error('useThreads must be used inside ThreadsProvider')
  return ctx
}
