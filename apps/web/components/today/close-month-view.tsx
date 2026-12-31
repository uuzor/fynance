'use client'

import { useEffect, useState } from 'react'
import { Check } from 'lucide-react'
import { usd } from '@/lib/data'
import {
  closePeriod,
  downloadMonthExport,
  getClosePeriod,
  getMonthExport,
  reopenClosePeriod,
  type ApiClosePeriod,
  type ApiMonthExport,
} from '@/lib/api'
import { SectionTitle } from '@/components/page-header'
import { useQueue } from '../queue-store'
import type { TodayTab } from './today-tabs'
import { useToday } from './today-store'

function monthLabel(month: string) {
  const date = new Date(`${month}-01T00:00:00Z`)
  if (Number.isNaN(date.getTime())) return month
  return new Intl.DateTimeFormat('en-US', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date)
}

export function CloseMonthView({ onOpenTab }: { onOpenTab?: (tab: TodayTab) => void }) {
  const { data } = useToday()
  const { pushToast } = useQueue()
  const [month, setMonth] = useState<ApiMonthExport | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [downloading, setDownloading] = useState(false)
  const [closeRecord, setCloseRecord] = useState<ApiClosePeriod | null>(null)
  const [closing, setClosing] = useState(false)

  useEffect(() => {
    let active = true
    getMonthExport()
      .then((next) => {
        if (active) setMonth(next)
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Could not load the month export.')
      })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (!month?.month) return
    let active = true
    getClosePeriod('month', month.month)
      .then((record) => {
        if (active) setCloseRecord(record)
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [month?.month])

  const recordClose = async () => {
    if (!month || closing) return
    setClosing(true)
    try {
      if (closeRecord?.status === 'closed') {
        setCloseRecord(await reopenClosePeriod('month', month.month, 'Reopened from close month'))
        pushToast('Month reopened. Make the correction, then record the close again.')
      } else {
        setCloseRecord(
          await closePeriod({
            periodType: 'month',
            periodKey: month.month,
            totals: month.summary,
            jobIds: month.closedJobs.map((job) => job.id),
            batchId: month.batches[0]?.batchId ?? null,
          }),
        )
        pushToast('Close month recorded. The bookkeeper snapshot is saved.', true)
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not record close month.')
    } finally {
      setClosing(false)
    }
  }

  const unallocated =
    month?.costs.filter((cost) => !cost.jobId && cost.status !== 'ignored').length ?? 0
  const draftedChangeOrders =
    data?.changeOrders.filter((row) => ['draft', 'sent'].includes(row.status)).length ?? 0
  const approvedChangeOrders =
    data?.changeOrders.filter((row) => row.status === 'approved').length ?? 0
  const pendingExtras =
    data?.alerts.filter((alert) => alert.type === 'unbilled_extra').length ?? 0
  const receiptChase = data?.receiptChase.length ?? 0
  const batchCount = month?.summary.batches ?? 0
  const batchDone = Boolean(month && batchCount > 0 && !month.summary.missingBatches)

  const checklist = month
    ? [
        {
          id: 'cm1',
          label: 'Reconcile QuickBooks purchases to cost records',
          detail: `${month.summary.costRecords} cost records read · ${unallocated} unplaced`,
          done: unallocated === 0,
        },
        {
          id: 'cm2',
          label: 'Close outstanding receipts over $100',
          detail:
            receiptChase > 0
              ? `${receiptChase} item${receiptChase === 1 ? '' : 's'} still missing a receipt`
              : 'nothing missing',
          done: receiptChase === 0,
        },
        {
          id: 'cm3',
          label: `Send the ${monthLabel(month.month)} QuickBooks batch`,
          detail: batchCount > 0 ? `${batchCount} batch${batchCount === 1 ? '' : 'es'} · ${usd(month.summary.succeededCents / 100)} succeeded` : 'No batch yet',
          done: batchDone,
        },
        {
          id: 'cm4',
          label: 'Bill approved change orders',
          detail: `${draftedChangeOrders} drafted · ${approvedChangeOrders} approved`,
          done: pendingExtras === 0,
        },
        {
          id: 'cm5',
          label: 'Review labour against schedule by job',
          detail: `${month.summary.closedJobs} job${month.summary.closedJobs === 1 ? '' : 's'} closed this month`,
          done: month.summary.closedJobs > 0,
        },
        {
          id: 'cm6',
          label: 'Export the month for the bookkeeper',
          detail: `CSV ready · ${monthLabel(month.month)}`,
          done: true,
        },
      ]
    : []
  const done = checklist.filter((item) => item.done).length
  const closedJobs = month?.closedJobs ?? []

  const download = async () => {
    setDownloading(true)
    try {
      const blob = await downloadMonthExport(month?.month)
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `jobos-${month?.month ?? 'month'}.csv`
      document.body.appendChild(link)
      link.click()
      link.remove()
      URL.revokeObjectURL(url)
      pushToast('Month export downloaded.')
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not download the export.')
    } finally {
      setDownloading(false)
    }
  }

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="num text-2xs text-steel">
          {month ? `${done} of ${checklist.length} done · bookkeeper export and one QuickBooks batch` : error ?? 'Loading month…'}
          {closeRecord?.status === 'closed' ? ` · close recorded ${new Date(closeRecord.closed_at).toLocaleDateString()}` : ''}
        </p>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void recordClose()}
            disabled={!month || closing}
            className={closeRecord?.status === 'closed' ? 'btn-ghost h-[38px] px-3.5 text-2xs' : 'btn-bone h-[38px] px-3.5 text-2xs'}
          >
            {closeRecord?.status === 'closed' ? 'Reopen month' : 'Record close'}
          </button>
          <button
            type="button"
            onClick={() => void download()}
            disabled={!month || downloading}
            className="btn-ghost h-[38px] px-3.5 text-2xs"
          >
            {downloading ? 'Downloading…' : 'Download CSV'}
          </button>
          <button type="button" onClick={() => onOpenTab?.('close-day')} className="btn-ghost h-[38px] px-3.5 text-2xs">
            Close the day
          </button>
        </div>
      </div>

      <div className="space-y-9">
        <section aria-label="Checklist">
          <SectionTitle right={<span className="num text-steel">as of {data?.dayLabel ?? monthLabel(month?.month ?? '')}</span>}>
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
            {checklist.length === 0 ? (
              <li className="px-3.5 py-3 text-sm text-fog">{error ?? 'Loading the bookkeeper checklist…'}</li>
            ) : null}
          </ul>
        </section>

        <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
          <section aria-label="What the bookkeeper gets">
            <SectionTitle>What the bookkeeper gets</SectionTitle>
            <div className="surface rounded-[16px] p-6">
              <dl className="space-y-2.5 text-sm">
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-fog">Cost records attached to jobs</dt>
                  <dd className="num text-snow">{month?.summary.costRecords ?? '—'}</dd>
                </div>
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-fog">Jobs closed in {month ? monthLabel(month.month) : 'the month'}</dt>
                  <dd className="num text-snow">
                    {month?.summary.closedJobs ?? 0} ·{' '}
                    {closedJobs.map((job) => job.reference ?? job.jobNumber ?? job.label).join(', ') || '—'}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-fog">Written-off items</dt>
                  <dd className="num text-snow">
                    {month ? `${month.summary.writtenOff} · ${usd(month.summary.writtenOffCents / 100)}` : 'listed separately, with the reason'}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-fog">QuickBooks batch receipt</dt>
                  <dd className="num text-snow">
                    {month && month.batches.length > 0
                      ? `#${month.batches[0].batchId} · ${month.batches.length} batch${month.batches.length === 1 ? '' : 'es'}`
                      : 'no batch yet'}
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
                  Bill approved change orders — {draftedChangeOrders} drafted.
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
