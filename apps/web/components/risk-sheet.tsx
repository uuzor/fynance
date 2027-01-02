'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useMemo } from 'react'
import { X } from 'lucide-react'
import { usd, type ItemStatus } from '@/lib/data'
import { useQueue } from './queue-store'
import { ItemStatusChip } from './atoms'
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet'

export function RiskSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const router = useRouter()
  const { state, atRisk, openCount, matched } = useQueue()

  const groups = useMemo(() => {
    const order: ItemStatus[] = ['needs_you', 'waiting_worker', 'duplicate']
    return order
      .map((status) => {
        const items = state.open.filter((i) => i.status === status)
        return { status, count: items.length, total: items.reduce((s, i) => s + i.amount, 0) }
      })
      .filter((g) => g.count > 0)
  }, [state.open])

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        showCloseButton={false}
        className="w-full gap-0 border-line-strong bg-graphite p-0 data-[side=right]:w-full sm:max-w-[520px]"
      >
        <SheetClose
          render={
            <button
              type="button"
              aria-label="Close money at risk"
              className="focus-ring absolute top-4 right-4 z-10 inline-flex size-[44px] items-center justify-center rounded-[10px] text-fog transition-colors hover:bg-soft hover:text-snow"
            />
          }
        >
          <X className="size-5" aria-hidden />
        </SheetClose>
        <SheetHeader className="hair-b gap-1 py-4 pr-16 pl-5">
          <SheetTitle className="text-xl font-medium text-snow">Money at risk</SheetTitle>
          <SheetDescription className="text-sm leading-snug">
            Unmatched items and anything waiting on a worker. Hatched means not final.
          </SheetDescription>
        </SheetHeader>

        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="px-5 py-5">
            <div className="num text-6xl leading-none font-normal tracking-[-0.025em] text-snow">{usd(atRisk)}</div>
            {atRisk > 0 ? (
              <div className="hatch-line mt-3 w-full" aria-hidden />
            ) : (
              <div className="mt-3 h-[4px] w-full rounded bg-mint" aria-hidden />
            )}
            <p className="mt-2.5 text-sm leading-relaxed text-fog">
              {openCount === 0 ? 'Queue clear.' : `${openCount} open ${openCount === 1 ? 'item' : 'items'}.`}
            </p>
            <p className="num mt-1 text-2xs text-steel">
              {matched.count} matched today · {usd(matched.total)}
            </p>
          </div>

          {groups.length > 0 ? (
            <div className="hair-t flex flex-col gap-3 px-5 py-4">
              {groups.map((g) => (
                <div key={g.status} className="flex items-center justify-between gap-3">
                  <ItemStatusChip status={g.status} />
                  <span className="num text-base text-chalk">
                    {g.count} · {usd(g.total)}
                  </span>
                </div>
              ))}
            </div>
          ) : null}

          {state.open.length > 0 ? (
            <ul className="hair-t" aria-label="Open items">
              {state.open.map((item) => (
                <li key={item.id} className="hair-b last:border-b-0">
                  <button
                    type="button"
                    onClick={() => {
                      onOpenChange(false)
                      router.push('/app')
                    }}
                    className="focus-ring flex w-full items-center gap-3 px-5 py-3.5 text-left transition-colors hover:bg-soft-2"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-base text-snow">{item.vendor}</span>
                      <span className="block truncate text-2xs text-fog">{item.reason}</span>
                    </span>
                    <span className="num shrink-0 text-base text-snow">{usd(item.amount)}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>

        <SheetFooter className="hair-t flex flex-row gap-2 p-4">
          <Link href="/app" onClick={() => onOpenChange(false)} className="btn-bone min-w-0 flex-1 px-3 text-sm">
            Open workbench
          </Link>
          <Link href="/app/today?tab=close-day" onClick={() => onOpenChange(false)} className="btn-ghost min-w-0 flex-1 px-3 text-sm">
            Close the day
          </Link>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}
