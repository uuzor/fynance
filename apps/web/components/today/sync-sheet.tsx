'use client'

import Link from 'next/link'
import { useState } from 'react'
import { ArrowUpRight, ChevronRight, RefreshCw } from 'lucide-react'
import { usd } from '@/lib/data'
import { cn } from '@/lib/utils'
import { useQueue } from '../queue-store'
import { Eyebrow, SourceChip } from '../atoms'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { useToday } from './today-store'

function timeLabel(value: string) {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  })
    .format(date)
    .replace(' ', '')
    .toLowerCase()
}

function relative(value: string | null) {
  if (!value) return 'never'
  const then = new Date(value).getTime()
  if (!Number.isFinite(then)) return 'never'
  const minutes = Math.max(0, Math.round((Date.now() - then) / 60000))
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  return `${Math.round(hours / 24)}d ago`
}

export function SyncStrip() {
  const { pushToast } = useQueue()
  const { data, syncFeed } = useToday()
  const [open, setOpen] = useState(false)
  const [syncing, setSyncing] = useState<string | null>(null)

  const feeds = data?.feeds ?? []
  const arrivals = data?.review.items ?? []
  const arrivalsSum = (data?.review.totalCents ?? 0) / 100
  const connected = feeds.filter((feed) => feed.status === 'Connected').length

  const sync = async (connectionId: string | null, name: string) => {
    if (!connectionId) {
      pushToast(`${name} is not connected yet.`)
      return
    }
    setSyncing(connectionId)
    try {
      await syncFeed(connectionId)
      pushToast(`${name} synced.`)
    } catch (err) {
      pushToast(err instanceof Error ? err.message : `${name} sync failed.`)
    } finally {
      setSyncing(null)
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-label={`Feeds and sync. ${arrivals.length} new arrivals waiting. Open details.`}
        className="surface focus-ring flex w-full items-center gap-2 rounded-[12px] px-3 py-2 text-left text-2xs text-fog transition-colors hover:bg-soft-2"
      >
        {feeds.length > 0 ? (
          feeds.map((feed) => (
            <span key={feed.id} className="inline-flex items-center gap-1">
              <span
                className={cn(
                  'pulse-dot size-[6px] rounded-full',
                  feed.status === 'Connected' ? 'bg-mint' : 'bg-steel',
                )}
                aria-hidden
              />
              {feed.name}
            </span>
          ))
        ) : (
          <span className="inline-flex items-center gap-1">
            <span className="pulse-dot size-[6px] rounded-full bg-steel" aria-hidden />
            Feeds
          </span>
        )}
        <span aria-hidden className="hidden h-3 w-px bg-line sm:block" />
        <span className="num ml-auto truncate text-chalk sm:ml-0">
          {arrivals.length > 0 ? `${arrivals.length} new · ${usd(arrivalsSum)}` : 'No new arrivals'}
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
              <span className="num text-2xs text-steel">
                {data ? `as of ${timeLabel(data.asOf)}` : 'not loaded'}
              </span>
            </div>
            <ul className="mt-2 space-y-2">
              {feeds.map((feed) => {
                const isSyncing = Boolean(feed.connectionId) && syncing === feed.connectionId
                return (
                  <li key={feed.id} className="surface flex items-center gap-3 rounded-[12px] px-3 py-2.5">
                    <span
                      className={cn(
                        'pulse-dot size-[7px] shrink-0 rounded-full',
                        feed.status === 'Connected' ? 'bg-mint' : 'bg-steel',
                      )}
                      aria-hidden
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm text-snow">{feed.name}</span>
                      <span className="num block truncate text-2xs text-fog">
                        {feed.role.split('.')[0]} · synced {relative(feed.lastSyncAt)}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => void sync(feed.connectionId, feed.name)}
                      disabled={!feed.connectionId || isSyncing}
                      title={feed.connectionId ? undefined : 'Connect this feed first'}
                      className="btn-ghost h-[30px] shrink-0 px-2.5 text-2xs disabled:opacity-40"
                    >
                      <RefreshCw
                        className={cn('size-3', isSyncing && 'animate-spin')}
                        aria-hidden
                      />
                      {isSyncing ? 'Syncing' : 'Sync'}
                    </button>
                  </li>
                )
              })}
              {feeds.length === 0 ? (
                <li className="text-sm text-fog">No feeds are connected yet.</li>
              ) : null}
            </ul>

            <div className="mt-5 flex items-center justify-between gap-2">
              <Eyebrow>In the review queue</Eyebrow>
              <span className="num text-2xs text-steel">{arrivals.length}</span>
            </div>
            {arrivals.length > 0 ? (
              <>
                <ul className="surface mt-2 overflow-hidden rounded-[12px]">
                  {arrivals.slice(0, 8).map((item) => (
                    <li
                      key={`${item.kind}-${item.id}`}
                      className="hair-b flex items-center gap-2.5 px-3 py-2.5 text-sm last:border-b-0"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-chalk">{item.vendor}</span>
                        <span className="num block truncate text-2xs text-steel">
                          {item.source === 'qbo' ? 'QuickBooks purchase' : 'Texted receipt'} · {relative(item.createdAt)}
                        </span>
                      </span>
                      <SourceChip kind={item.source} />
                      <span className="num shrink-0 text-snow">{usd(item.amountCents / 100)}</span>
                    </li>
                  ))}
                </ul>
                <Link href="/app" onClick={() => setOpen(false)} className="btn-bone mt-3 inline-flex h-[38px] w-full items-center justify-center text-sm">
                  Open the workbench
                </Link>
                <p className="mt-2 text-2xs leading-relaxed text-fog">
                  These items are already in the review queue. Clear them there before sending the day’s batch.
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
            <span className="text-2xs text-steel">
              {connected}/{feeds.length || 0} live
            </span>
          </div>
        </SheetContent>
      </Sheet>
    </>
  )
}
