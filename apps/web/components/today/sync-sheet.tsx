'use client'

import Link from 'next/link'
import { useState } from 'react'
import { ArrowUpRight, ChevronRight, RefreshCw } from 'lucide-react'
import { TODAY, usd } from '@/lib/data'
import { useQueue } from '../queue-store'
import { Eyebrow, SourceChip } from '../atoms'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'

const FEEDS = [
  { name: 'QuickBooks', detail: 'Card feed', synced: '40s ago' },
  { name: 'Jobber', detail: 'Jobs & crew', synced: '12s ago' },
]

type Feed = (typeof FEEDS)[number]['name']

export function SyncStrip() {
  const { state, flushBuffer, pushToast } = useQueue()
  const [open, setOpen] = useState(false)
  const buffered = state.buffered
  const bufferedSum = buffered.reduce((sum, item) => sum + item.amount, 0)

  const syncFeed = (name: Feed) => pushToast(`${name} synced — 0 changes.`)

  const letArrivalsIn = () => {
    if (buffered.length === 0) return
    flushBuffer()
    pushToast(`${buffered.length} arrival${buffered.length > 1 ? 's' : ''} entered the queue.`)
    setOpen(false)
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-label={`Feeds and sync. ${buffered.length} new arrivals waiting. Open details.`}
        className="surface focus-ring flex w-full items-center gap-2 rounded-[12px] px-3 py-2 text-left text-2xs text-fog transition-colors hover:bg-soft-2"
      >
        <span className="inline-flex items-center gap-1">
          <span className="pulse-dot size-[6px] rounded-full bg-mint" aria-hidden />
          QuickBooks
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="pulse-dot size-[6px] rounded-full bg-mint" aria-hidden />
          Jobber
        </span>
        <span aria-hidden className="hidden h-3 w-px bg-line sm:block" />
        <span className="num ml-auto truncate text-chalk sm:ml-0">
          {buffered.length > 0 ? `${buffered.length} new · ${usd(bufferedSum)}` : 'No new arrivals'}
        </span>
        <ChevronRight className="size-3.5 shrink-0 text-steel" aria-hidden />
      </button>

      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          side="right"
          className="w-full gap-0 border-line-strong bg-graphite p-0 data-[side=right]:w-full sm:max-w-[420px]"
        >
          <SheetHeader className="hair-b gap-1 px-4 py-3.5">
            <Eyebrow>Feeds</Eyebrow>
            <SheetTitle className="text-lg font-medium tracking-[-0.02em] text-snow">Sync &amp; new arrivals</SheetTitle>
            <SheetDescription className="text-sm leading-relaxed text-fog">
              JobOS reads QuickBooks and Jobber. Nothing writes back until you send the day’s batch.
            </SheetDescription>
          </SheetHeader>

          <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
            <div className="flex items-center justify-between gap-2">
              <Eyebrow>Live mirrors</Eyebrow>
              <span className="num text-2xs text-steel">as of {TODAY.nowLabel}</span>
            </div>
            <ul className="mt-2 space-y-2">
              {FEEDS.map((feed) => (
                <li key={feed.name} className="surface flex items-center gap-3 rounded-[12px] px-3 py-2.5">
                  <span className="pulse-dot size-[7px] shrink-0 rounded-full bg-mint" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm text-snow">{feed.name}</span>
                    <span className="num block truncate text-2xs text-fog">
                      {feed.detail} · synced {feed.synced}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => syncFeed(feed.name)}
                    className="btn-ghost h-[30px] shrink-0 px-2.5 text-2xs"
                  >
                    <RefreshCw className="size-3" aria-hidden />
                    Sync
                  </button>
                </li>
              ))}
            </ul>

            <div className="mt-5 flex items-center justify-between gap-2">
              <Eyebrow>Waiting to enter the queue</Eyebrow>
              <span className="num text-2xs text-steel">{buffered.length}</span>
            </div>
            {buffered.length > 0 ? (
              <>
                <ul className="surface mt-2 overflow-hidden rounded-[12px]">
                  {buffered.map((item) => (
                    <li
                      key={item.id}
                      className="hair-b flex items-center gap-2.5 px-3 py-2.5 text-sm last:border-b-0"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-chalk">{item.vendor}</span>
                        <span className="num block truncate text-2xs text-steel">
                          {item.source === 'qbo' ? 'QuickBooks purchase' : 'Texted receipt'} · {item.arrivalLabel}
                        </span>
                      </span>
                      <SourceChip kind={item.source} />
                      <span className="num shrink-0 text-snow">{usd(item.amount)}</span>
                    </li>
                  ))}
                </ul>
                <button type="button" onClick={letArrivalsIn} className="btn-bone mt-3 h-[38px] w-full text-sm">
                  Let {buffered.length} in now
                </button>
                <p className="mt-2 text-2xs leading-relaxed text-fog">
                  Arrivals wait so the item in front of you does not change mid-decision.
                </p>
              </>
            ) : (
              <p className="mt-2 text-sm text-fog">Nothing waiting. New texts and purchases enter the queue as they sync.</p>
            )}
          </div>

          <div className="hair-t flex items-center justify-between gap-2 px-4 py-3">
            <Link
              href="/app/connections"
              className="focus-ring inline-flex items-center gap-1 rounded-[6px] text-sm text-arc hover:underline"
            >
              Connections
              <ArrowUpRight className="size-3.5" aria-hidden />
            </Link>
            <span className="text-2xs text-steel">Read-only</span>
          </div>
        </SheetContent>
      </Sheet>
    </>
  )
}
