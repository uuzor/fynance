'use client'

import { useCallback, useEffect, useState } from 'react'
import { Check, Download, RefreshCw } from 'lucide-react'
import { CLOSE_DAY_EXTRAS, CLOSE_MONTH_CHECKLIST, TODAY, usd } from '@/lib/data'
import {
  ApiError,
  DATA_SOURCE,
  downloadMonthExportCsv,
  getMonthExport,
  getQuickBooksReconciliation,
  runQuickBooksSync,
  type MonthExportDto,
  type QuickBooksReconciliationDto,
} from '@/lib/api'
import { useReadData } from '@/lib/read-data'
import { SectionTitle } from '@/components/page-header'
import { useQueue } from '@/components/queue-store'
import type { TodayTab } from './today-tabs'

export function CloseMonthView({ onOpenTab }: { onOpenTab?: (tab: TodayTab) => void }) {
  const { jobs } = useReadData()
  const { state } = useQueue()
  const [month] = useState(() => new Date().toISOString().slice(0, 7))
  const [exportData, setExportData] = useState<MonthExportDto | null>(null)
  const [reconciliation, setReconciliation] = useState<QuickBooksReconciliationDto | null>(null)
  const [loading, setLoading] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [downloading, setDownloading] = useState(false)
  const [exported, setExported] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (DATA_SOURCE === 'mock') return
    setLoading(true)
    const [exportResult, reconResult] = await Promise.allSettled([
      getMonthExport(month),
      getQuickBooksReconciliation(),
    ])
    if (exportResult.status === 'fulfilled') {
      setExportData(exportResult.value)
      setError(null)
    } else {
      setError(
        exportResult.reason instanceof ApiError
          ? exportResult.reason.message
          : 'Month export unavailable',
      )
    }
    if (reconResult.status === 'fulfilled') setReconciliation(reconResult.value)
    setLoading(false)
  }, [month])

  useEffect(() => {
    void load()
  }, [load])

  const handleSync = async () => {
    if (syncing) return
    setSyncing(true)
    try {
      await runQuickBooksSync('incremental')
      await load()
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'QuickBooks sync failed')
    } finally {
      setSyncing(false)
    }
  }

  const handleDownload = async () => {
    if (downloading) return
    if (DATA_SOURCE === 'mock') {
      setError('Mock mode does not download the API export.')
      return
    }
    setDownloading(true)
    try {
      const blob = await downloadMonthExportCsv(month)
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `fynance-${month}.csv`
      link.click()
      URL.revokeObjectURL(url)
      setExported(true)
      setError(null)
      await load()
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : 'Month export failed')
    } finally {
      setDownloading(false)
    }
  }

  const fallbackClosed = jobs.filter((j) => j.status === 'Closed')
  const costRecords = exportData?.summary.costRecords ?? jobs.reduce((s, j) => s + j.costs.length, 0)
  const closedCount = exportData ? exportData.summary.closedJobs : fallbackClosed.length
  const closedLabels = exportData
    ? exportData.closedJobs
        .map((job) => job.reference ?? job.jobNumber ?? job.id.slice(0, 8))
        .join(', ')
    : fallbackClosed.map((job) => job.id).join(', ')
  const batches = exportData?.batches ?? []
  const latestBatch = batches.at(-1)
  const extrasDone = CLOSE_DAY_EXTRAS.every((e) => state.changeOrders.includes(e.id))
  const reconciliationDone = Boolean(reconciliation && reconciliation.summary.unmatched === 0)
  const missingReceipts = reconciliation?.summary.missingReceipts

  const checklist = CLOSE_MONTH_CHECKLIST.map((item) => {
    if (item.id === 'cm1') {
      return {
        ...item,
        done: reconciliationDone,
        detail: reconciliation
          ? `${reconciliation.summary.purchases} purchases read · ${reconciliation.summary.matchedToJob} matched to jobs · ${reconciliation.summary.unmatched} unmatched`
          : item.detail,
      }
    }
    if (item.id === 'cm2') {
      return {
        ...item,
        done: missingReceipts === 0,
        detail: reconciliation
          ? `${missingReceipts ?? 0} purchases missing receipts · ${reconciliation.summary.vendorLinked}/${reconciliation.summary.purchases} vendor-linked`
          : item.detail,
      }
    }
    if (item.id === 'cm3') {
      return {
        ...item,
        done: batches.length > 0,
        detail: latestBatch
          ? `Batch #${latestBatch.batchId} · ${latestBatch.succeeded}/${latestBatch.entries} written`
          : exportData
            ? 'No QuickBooks batch sent this month yet'
            : item.detail,
      }
    }
    if (item.id === 'cm4') {
      return {
        ...item,
        done: extrasDone,
        detail: extrasDone ? 'All approved extras drafted' : item.detail,
      }
    }
    if (item.id === 'cm6') {
      return {
        ...item,
        done: exported,
        detail: exported ? `CSV exported for ${month}` : item.detail,
      }
    }
    return item
  })
  const done = checklist.filter((i) => i.done).length

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="num text-2xs text-steel">
          {done} of {checklist.length} done · bookkeeper export and one QuickBooks batch
          {loading ? ' · loading…' : ''}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleSync()}
            disabled={syncing}
            className="btn-ghost h-[38px] gap-1.5 px-3.5 text-2xs disabled:opacity-50"
          >
            <RefreshCw className={syncing ? 'size-3 animate-spin' : 'size-3'} aria-hidden />
            {syncing ? 'Syncing…' : 'Sync QuickBooks'}
          </button>
          <button
            type="button"
            onClick={() => void handleDownload()}
            disabled={downloading}
            className="btn-ghost h-[38px] gap-1.5 px-3.5 text-2xs disabled:opacity-50"
          >
            <Download className="size-3" aria-hidden />
            {downloading ? 'Exporting…' : 'Export CSV'}
          </button>
          <button type="button" onClick={() => onOpenTab?.('close-day')} className="btn-ghost h-[38px] px-3.5 text-2xs">
            Close the day
          </button>
        </div>
      </div>

      {error ? <p className="mb-4 text-2xs text-coral">{error}</p> : null}

      <div className="space-y-9">
        <section aria-label="Checklist">
          <SectionTitle right={<span className="num text-steel">as of {TODAY.dayLabel}</span>}>
            Bookkeeper checklist
          </SectionTitle>
          <ul className="surface overflow-hidden rounded-[16px]">
            {checklist.map((item) => (
              <li key={item.id} className="hair-b flex items-start gap-3 px-3.5 py-3 last:border-b-0">
                <span
                  className={
                    item.done
                      ? 'mt-[1px] inline-flex size-[24px] shrink-0 items-center justify-center rounded-full bg-mint text-ink'
                      : 'mt-[1px] inline-flex size-[24px] shrink-0 items-center justify-center rounded-full text-steel'
                  }
                  style={item.done ? undefined : { boxShadow: '0 0 0 0.5px var(--line-strong)' }}
                  aria-hidden
                >
                  {item.done ? <Check className="size-3" /> : null}
                </span>
                <span className="min-w-0 flex-1">
                  <span className={item.done ? 'block text-base text-fog line-through' : 'block text-base text-snow'}>
                    {item.label}
                  </span>
                  <span className="mt-0.5 block text-2xs leading-snug text-fog">{item.detail}</span>
                </span>
                <span className={item.done ? 'text-2xs text-mint' : 'text-2xs text-steel'}>
                  {item.done ? 'done' : 'open'}
                </span>
              </li>
            ))}
          </ul>
        </section>

        <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
          <section aria-label="What the bookkeeper gets">
            <SectionTitle>What the bookkeeper gets</SectionTitle>
            <div className="surface rounded-[16px] p-6">
              <dl className="space-y-2.5 text-sm">
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-fog">Cost records attached to jobs</dt>
                  <dd className="num text-snow">
                    {costRecords}
                    {exportData ? (
                      <span className="text-steel"> · {usd(exportData.summary.allocatedCents / 100)}</span>
                    ) : null}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-fog">Jobs closed in {month}</dt>
                  <dd className="num max-w-[28ch] truncate text-snow" title={closedLabels}>
                    {closedCount}
                    {closedLabels ? ` · ${closedLabels}` : ''}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-fog">Written-off items</dt>
                  <dd className="num text-snow">
                    {exportData
                      ? exportData.summary.writtenOff > 0
                        ? `${exportData.summary.writtenOff} · ${usd(exportData.summary.writtenOffCents / 100)} listed separately`
                        : 'none this month'
                      : 'listed separately, with the reason'}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-fog">QuickBooks batch receipt</dt>
                  <dd className="num max-w-[28ch] truncate text-snow" title={batches.map((b) => b.batchId).join(', ')}>
                    {exportData
                      ? batches.length > 0
                        ? batches.map((batch) => `#${batch.batchId}`).join(' · ')
                        : 'no batch yet'
                      : '#QBO-2212-01 · one batch'}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-fog">QuickBooks purchases reconciled</dt>
                  <dd className="num text-snow">
                    {reconciliation
                      ? `${reconciliation.summary.matchedToJob}/${reconciliation.summary.purchases} matched`
                      : 'not loaded'}
                  </dd>
                </div>
              </dl>
            </div>
          </section>

          <section aria-label="Order of operations">
            <SectionTitle>Order of operations</SectionTitle>
            <div className="surface rounded-[16px] p-6">
              <ol className="space-y-2.5 text-sm text-fog">
                <li>
                  <span className="num mr-2 text-steel">1</span>
                  Clear the workbench until money at risk is <span className="text-chalk">$0.00</span>.
                </li>
                <li>
                  <span className="num mr-2 text-steel">2</span>
                  Run{' '}
                  <button
                    type="button"
                    onClick={() => onOpenTab?.('close-day')}
                    className="focus-ring rounded-[4px] text-arc hover:underline"
                  >
                    Close the day
                  </button>{' '}
                  and send the QuickBooks batch.
                </li>
                <li>
                  <span className="num mr-2 text-steel">3</span>
                  Bill approved change orders — one is drafted on 1042.
                </li>
                <li>
                  <span className="num mr-2 text-steel">4</span>
                  Export the month for the bookkeeper and attach the batch receipt.
                </li>
              </ol>
            </div>
          </section>
        </div>
      </div>
    </div>
  )
}
