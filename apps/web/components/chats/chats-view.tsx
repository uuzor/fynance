'use client'

import { MessagesSquare } from 'lucide-react'
import { cn } from '@/lib/utils'
import { ChatList } from './chat-list'
import { ChatThread } from './chat-thread'
import { useThreads } from './thread-store'

export function ChatsView({ threadId }: { threadId?: string }) {
  const { threads } = useThreads()
  const active = threadId ? threads.find((t) => t.id === threadId) : undefined

  return (
    <div className="grid h-full min-h-0 grid-cols-1 grid-rows-[minmax(0,1fr)] overflow-hidden bg-graphite lg:grid-cols-[360px_minmax(0,1fr)]">
      <div className={cn('min-h-0 flex-col lg:flex lg:border-r lg:border-line', threadId ? 'hidden' : 'flex')}>
        <ChatList threads={threads} activeId={active?.id} />
      </div>

      <div className={cn('min-h-0 min-w-0 flex-col lg:flex', threadId ? 'flex' : 'hidden')}>
        {active ? (
          <ChatThread thread={active} />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-2 px-8 text-center">
            <MessagesSquare className="size-6 text-steel" aria-hidden />
            <p className="text-base text-chalk">Pick a conversation</p>
            <p className="max-w-[38ch] text-sm leading-relaxed text-fog">
              Every thread keeps the worker’s texts, receipt photos and the parse card right beside them.
            </p>
          </div>
        )}
      </div>
    </div>
  )
}
