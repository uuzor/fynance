'use client'

import { useState } from 'react'
import { Plus } from 'lucide-react'
import { cn } from '@/lib/utils'

export function FaqItem({ question, answer }: { question: string; answer: string }) {
  const [open, setOpen] = useState(false)

  return (
    <li className="hair-b">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="focus-ring flex w-full items-start justify-between gap-6 rounded-[8px] py-5 text-left text-lg leading-snug font-medium tracking-[-0.015em] text-snow"
      >
        {question}
        <Plus
          className={cn('mt-1 size-4 shrink-0 text-steel transition-transform duration-200', open && 'rotate-45')}
          aria-hidden
        />
      </button>
      <div
        className={cn(
          'grid transition-[grid-template-rows] duration-200 ease-out',
          open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]',
        )}
      >
        <div className="overflow-hidden">
          <p className="max-w-[62ch] pb-6 text-[14px] leading-relaxed text-fog">{answer}</p>
        </div>
      </div>
    </li>
  )
}
