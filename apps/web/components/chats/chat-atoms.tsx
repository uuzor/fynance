import { Phone } from 'lucide-react'
import type { Thread } from '@/lib/data'
import { cn } from '@/lib/utils'

export function ThreadChip({ status }: { status: Thread['status'] }) {
  if (status === 'needs_reply')
    return (
      <span
        className="inline-flex h-[20px] shrink-0 items-center gap-1 rounded-[5px] bg-soft px-1.5 text-2xs font-medium text-snow"
        style={{ boxShadow: '0 0 0 0.5px var(--line-bold)' }}
      >
        Needs reply
      </span>
    )
  if (status === 'waiting')
    return (
      <span
        className="inline-flex h-[20px] shrink-0 items-center rounded-[5px] px-1.5 text-2xs font-medium text-ash"
        style={{ boxShadow: '0 0 0 0.5px var(--line-strong)' }}
      >
        Waiting on worker
      </span>
    )
  if (status === 'done')
    return (
      <span
        className="inline-flex h-[20px] shrink-0 items-center rounded-[5px] px-1.5 text-2xs font-medium text-mint"
        style={{ boxShadow: '0 0 0 0.5px var(--mint-ring)' }}
      >
        Matched
      </span>
    )
  return (
    <span
      className="inline-flex h-[20px] shrink-0 items-center rounded-[5px] px-1.5 text-2xs font-medium text-coral"
      style={{ boxShadow: '0 0 0 0.5px var(--coral-ring)' }}
    >
      Held for approval
    </span>
  )
}

export function threadInitials(thread: Thread) {
  if (thread.channel === 'unknown') return null
  return thread.name
    .split(' ')
    .filter((part) => /^[A-Za-z]/.test(part))
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('')
}

export function ThreadAvatar({ thread, className }: { thread: Thread; className?: string }) {
  const initials = threadInitials(thread)
  return (
    <span
      aria-hidden
      className={cn(
        'num flex size-[38px] shrink-0 items-center justify-center rounded-full bg-soft text-2xs font-medium text-chalk',
        className,
      )}
    >
      {initials ?? <Phone className="size-[15px] text-fog" />}
    </span>
  )
}
