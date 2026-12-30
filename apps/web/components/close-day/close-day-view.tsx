'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { Check, TriangleAlert } from 'lucide-react'
import { usd } from '@/lib/data'
import {
  closePeriod,
  createChangeOrder,
  createWriteBackBatch,
  getClosePeriod,
  nudgeCostRecord,
  recallWriteBackBatch,
  reopenClosePeriod,
  waiveReceipt,
  writeOffCostRecord,
  writeOffTimeEntry,
  type ApiClosePeriod,
  type ApiReviewItem,
  type ApiTodayReceiptChase,
  type ApiWriteBackBatchSummary,
} from '@/lib/api'
import { cn } from '@/lib/utils'
import { DoneChip, Eyebrow, ItemStatusChip, SourceChip } from '../atoms'
import { useQueue } from '../queue-store'
import { useToday } from '../today/today-store'

function StepCard({
  n,
  title,
  right,
  children,
}: {
  n: number
  title: string
  right?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <section className="surface overflow-hidden rounded-[16px]" aria-label={`Step ${n}: ${title}`}>
      <div className="hair-b flex h-[40px] items-center justify-between gap-3 px-3.5">
        <div className="flex items-center gap-2">
          <span className="num inline-flex size-[22px] items-center justify-center rounded-[7px] bg-soft text-2xs text-chalk">
            {n}
          </span>
          <h2 className="text-base font-[450] tracking-[-0.02em] text-snow">{title}</h2>
        </div>
        {right ? <div className="flex items-center gap-2 text-2xs text-fog">{right}</div> : null}
      </div>
      {children}
    </section>
  )
}

function ClearRow({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2.5 px-3.5 py-2.5 text-sm">
      <span
        className="inline-flex size-[20px] items-center justify-center rounded-full text-mint"
        style={{ boxShadow: '0 0 0 0.5px var(--mint-ring)' }}
        aria-hidden
      >
        <Check className="size-3" />
      </span>
      <span className="text-chalk">{children}</span>
    </div>
  )
}

function timeLabel(value: string | null) {
  if (!value) return ''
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

function dateLabel(value: string | null) {
  if (!value) return ''
  const date = new Date(`${value.slice(0, 10)}T00:00:00Z`)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(date)
}

interface ExtraRow {
  id: string
  jobId: string
  jobReference: string
  title: string
  detail: string
  amountCents: number
  changeOrder: { id: string; number: string | null; amountCents: number; status: string } | null
}

export function CloseDayView() {
  const { data, loading, error, refresh } = useToday()
  const { pushToast } = useQueue()
  const [sentBatch, setSentBatch] = useState<ApiWriteBackBatchSummary | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [closeRecord, setCloseRecord] = useState<ApiClosePeriod | null>(null)
  const periodKey = data?.asOf ? data.asOf.slice(0, 10) : ''

  useEffect(() => {
    if (!periodKey) return
    let active = true
    getClosePeriod('day', periodKey)
      .then((record) => {
        if (active) setCloseRecord(record)
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [periodKey])

  if (!data) {
    return <p className="text-sm text-fog">{error ?? (loading ? 'Loading close day…' : 'Close day is not loaded.')}</p>
  }

  const openItems = data.review.items
  const chaseItems = data.receiptChase
  const atRisk = data.review.totalCents / 100
  const openCount = data.review.count
  const settings = data.settings
  const extras: ExtraRow[] = data.alerts
    .filter((alert) => alert.type === 'unbilled_extra' && alert.jobId)
    .map((alert) => {
      const job = data.jobs.find((row) => row.id === alert.jobId)
      const changeOrder =
        data.changeOrders.find(
          (row) => row.jobId === alert.jobId && ['draft', 'sent'].includes(row.status),
        ) ?? null
      const overage =
        Number(job?.known_material_cents ?? 0) +
        Number(job?.known_labour_cents ?? 0) -
        Number(job?.estimated_material_cents ?? 0) -
        Number(job?.estimated_labour_cents ?? 0)
      return {
        id: alert.id,
        jobId: alert.jobId!,
        jobReference: alert.reference ?? alert.jobNumber ?? job?.reference ?? '—',
        title: alert.title,
        detail: alert.detail.summary,
        amountCents: changeOrder?.amountCents ?? Math.max(0, overage),
        changeOrder,
      }
    })
  const draftedCount = extras.filter((extra) => extra.changeOrder).length
  const extrasToBill = extras.length - draftedCount
  const extrasDone = extrasToBill === 0

  const batchSummary = sentBatch ?? data.lastBatch
  const batchDone = Boolean(batchSummary) && data.eligible.count === 0
  const batchCount = batchSummary ? batchSummary.entries : data.eligible.count
  const batchTotal = batchSummary ? batchSummary.totalCents / 100 : data.eligible.totalCents / 100
  const batchAt = timeLabel(batchSummary?.createdAt ?? null)

  const steps = [
    {
      id: 'unmatched',
      label: 'Zero unmatched',
      done: atRisk === 0,
      detail: atRisk === 0 ? 'clear' : `${openCount} items · ${usd(atRisk)}`,
    },
    {
      id: 'receipts',
      label: 'Receipts chased',
      done: chaseItems.length === 0,
      detail: chaseItems.length === 0 ? 'nothing missing' : `${chaseItems.length} outstanding`,
    },
    {
      id: 'extras',
      label: 'Extras flagged',
      done: extrasDone,
      detail: extrasDone ? (extras.length > 0 ? 'drafted' : 'nothing to bill') : `${extrasToBill} to bill`,
    },
    {
      id: 'batch',
      label: 'QuickBooks batch',
      done: batchDone,
      detail: batchDone ? `sent ${batchAt}` : `${batchCount} approved`,
    },
  ]
  const doneCount = steps.filter((step) => step.done).length
  const allDone = doneCount === steps.length

  const preview =
    data.eligible.items.length > 0
      ? data.eligible.items.map((item) => ({
          id: item.costRecordId,
          amount: item.amountCents / 100,
          vendor: item.vendor ?? 'Purchase',
          jobId: item.jobReference ?? '—',
          dayLabel: dateLabel(item.incurredOn),
          channel: item.channel,
        }))
      : (batchSummary?.items ?? []).map((item) => ({
          id: item.costRecordId,
          amount: Number(item.amountCents ?? 0) / 100,
          vendor: item.vendor ?? 'Purchase',
          jobId: '—',
          dayLabel: dateLabel(item.incurredOn),
          channel: 'qbo' as const,
        }))
  const shown = preview.slice(0, 7)
  const more = preview.length - shown.length

  const writeOff = async (input: {
    id: string
    kind: 'cost_record' | 'time_entry'
    vendor: string
    amountCents: number
  }) => {
    setBusy(`write-off-${input.id}`)
    try {
      if (input.kind === 'time_entry') {
        await writeOffTimeEntry(input.id, 'Written off from close day')
      } else {
        await writeOffCostRecord(input.id, 'Written off from close day')
      }
      pushToast(`Written off — ${usd(input.amountCents / 100)} will never count again`, true)
      await refresh()
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not write this off.')
    } finally {
      setBusy(null)
    }
  }

  const waive = async (item: ApiTodayReceiptChase) => {
    setBusy(`write-off-${item.id}`)
    try {
      await waiveReceipt(item.id, 'Receipt waived from close day')
      pushToast(`Receipt waived — ${usd(item.amountCents / 100)} stays on the job`, true)
      await refresh()
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not waive this receipt.')
    } finally {
      setBusy(null)
    }
  }

  const nudge = async (item: ApiReviewItem | ApiTodayReceiptChase) => {
    const waitingOn = item.waitingOn
    if (!waitingOn) {
      pushToast('No worker is waiting on this cost, so there is nobody to nudge.')
      return
    }
    setBusy(`nudge-${item.id}`)
    try {
      await nudgeCostRecord(item.id)
      pushToast(`Nudge sent to ${waitingOn.workerName} — one per day, inside quiet hours.`)
      await refresh()
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not send the nudge.')
    } finally {
      setBusy(null)
    }
  }

  const raiseChangeOrder = async (extra: ExtraRow) => {
    if (extra.amountCents <= 0) {
      pushToast('This extra has no amount to draft yet.')
      return
    }
    setBusy(`change-order-${extra.id}`)
    try {
      const created = await createChangeOrder({
        jobId: extra.jobId,
        amountCents: extra.amountCents,
        description: extra.title,
      })
      pushToast(
        created.existing
          ? `Change order already drafted · ${usd(created.amountCents / 100)} on ${extra.jobReference}`
          : `Change order drafted · ${usd(created.amountCents / 100)} on ${extra.jobReference}`,
      )
      await refresh()
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not draft the change order.')
    } finally {
      setBusy(null)
    }
  }

  const handleSend = async () => {
    if (data.eligible.count === 0) return
    setBusy('batch')
    try {
      const result = await createWriteBackBatch()
      if (result.batch) setSentBatch(result.batch)
      const count = result.batch?.entries ?? result.approved
      const total = result.batch?.totalCents ?? data.eligible.totalCents
      pushToast(
        result.mode === 'dry_run'
          ? `Dry run recorded · ${count} entries · ${usd(total / 100)}`
          : `Batch sent to QuickBooks · ${count} entries · ${usd(total / 100)}`,
        false,
      )
      await refresh()
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not create the batch.')
    } finally {
      setBusy(null)
    }
  }

  const handleRecall = async () => {
    if (!batchSummary) return
    setBusy('recall')
    try {
      await recallWriteBackBatch(batchSummary.batchId)
      setSentBatch(null)
      pushToast('Dry-run batch recalled. Nothing was written.')
      await refresh()
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not recall this batch.')
    } finally {
      setBusy(null)
    }
  }

  const handleClosePeriod = async () => {
    if (!periodKey) return
    setBusy('close-period')
    try {
      const record = await closePeriod({
        periodType: 'day',
        periodKey,
        totals: {
          openCount: data.review.count,
          atRiskCents: data.review.totalCents,
          receiptChase: data.receiptChase.length,
          changeOrders: draftedCount,
          batchEntries: batchCount,
          batchTotalCents: batchSummary?.totalCents ?? data.eligible.totalCents,
        },
        batchId: batchSummary?.batchId ?? null,
        changeOrderIds: data.changeOrders
          .filter((row) => ['draft', 'sent', 'approved'].includes(row.status))
          .map((row) => row.id),
      })
      setCloseRecord(record)
      pushToast('Close day recorded. The decisions are saved.', true)
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not record close day.')
    } finally {
      setBusy(null)
    }
  }

  const handleReopenPeriod = async () => {
    if (!periodKey) return
    setBusy('reopen-period')
    try {
      const record = await reopenClosePeriod('day', periodKey, 'Reopened from close day')
      setCloseRecord(record)
      pushToast('Day reopened. Make the correction, then record the close again.')
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Could not reopen the day.')
    } finally {
      setBusy(null)
    }
  }

  const writtenOff = data.writtenOffToday

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <span
          className={cn(
            'inline-flex h-[32px] items-center gap-1.5 rounded-full px-3 text-2xs',
            allDone ? 'text-mint' : 'text-chalk',
          )}
          style={{
            boxShadow: allDone ? '0 0 0 0.5px var(--mint-ring)' : '0 0 0 0.5px var(--line-strong)',
          }}
        >
          {allDone ? <Check className="size-3" aria-hidden /> : null}
          {allDone ? 'Day closed' : `${doneCount} of ${steps.length} done`}
        </span>
      </div>

      <div className="space-y-5">
        {/* Progress */}
        <ol className="grid grid-cols-2 gap-px overflow-hidden rounded-[16px] bg-line sm:grid-cols-4">
          {steps.map((step, index) => (
            <li key={step.id} className="bg-graphite px-3.5 py-3">
              <div className="flex items-center gap-2">
                <span
                  className={cn(
                    'num inline-flex size-[20px] items-center justify-center rounded-full text-2xs',
                    step.done ? 'bg-mint text-ink' : 'bg-soft text-ash',
                  )}
                >
                  {step.done ? <Check className="size-3" aria-hidden /> : index + 1}
                </span>
                <span className={cn('text-sm', step.done ? 'text-chalk' : 'text-snow')}>{step.label}</span>
              </div>
              <p className={cn('num mt-1 pl-[24px] text-2xs', step.done ? 'text-mint' : 'text-fog')}>{step.detail}</p>
            </li>
          ))}
        </ol>

        {allDone ? (
          <div className="surface flex flex-wrap items-center justify-between gap-3 rounded-[14px] px-3.5 py-3">
            <div>
              <p className="text-base text-snow">
                Day closed at {timeLabel(closeRecord?.status === 'closed' ? closeRecord.closed_at : data.asOf)}.
              </p>
              <p className="mt-1 text-sm text-fog">
                0 unmatched · {batchCount} entries approved · {draftedCount} change order
                {draftedCount === 1 ? '' : 's'} drafted.
              </p>
              {closeRecord?.status === 'closed' ? (
                <p className="num mt-1 text-2xs text-mint">
                  Close recorded{closeRecord.closed_by ? ' by the office' : ''}.
                </p>
              ) : null}
            </div>
            {closeRecord?.status === 'closed' ? (
              <div className="flex items-center gap-2">
                <DoneChip label="Recorded" />
                <button
                  type="button"
                  className="btn-quiet h-[34px] px-2.5 text-2xs text-fog"
                  disabled={busy === 'reopen-period'}
                  onClick={() => void handleReopenPeriod()}
                >
                  Reopen
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="btn-bone h-[38px] px-3.5 text-xs"
                disabled={busy === 'close-period'}
                onClick={() => void handleClosePeriod()}
              >
                Record close
              </button>
            )}
          </div>
        ) : null}

        {/* 1 · Unmatched */}
        <StepCard
          n={1}
          title="Zero unmatched"
          right={
            atRisk > 0 ? (
              <span className="num text-coral">
                {openCount} open · {usd(atRisk)}
              </span>
            ) : (
              <span className="text-mint">0 unmatched</span>
            )
          }
        >
          {atRisk === 0 ? (
            <ClearRow>Every item today is on a job or written off.</ClearRow>
          ) : (
            <>
              <ul>
                {openItems.map((item) => (
                  <li key={`${item.kind}-${item.id}`} className="hair-b flex flex-wrap items-center gap-x-4 gap-y-2 px-3.5 py-3 last:border-b-0">
                    <span className="num w-[104px] shrink-0 text-base text-snow">{usd(item.amountCents / 100)}</span>
                    <span className="min-w-0 flex-1 truncate text-sm text-chalk">
                      {item.vendor} <span className="text-steel">·</span> <span className="text-fog">{item.reason}</span>
                    </span>
                    <ItemStatusChip status={item.status} />
                  </li>
                ))}
              </ul>
              <div className="hair-t flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5">
                <p className="text-2xs text-fog">Resolve each item in the workbench.</p>
                <Link href="/app" className="btn-bone h-[40px] px-3.5 text-sm">
                  Open workbench
                </Link>
              </div>
            </>
          )}
        </StepCard>

        {/* 2 · Receipts */}
        <StepCard
          n={2}
          title="Receipts chased, or written off"
          right={
            chaseItems.length > 0 ? (
              <span className="text-coral">{chaseItems.length} outstanding</span>
            ) : (
              <span className="text-mint">nothing missing</span>
            )
          }
        >
          {chaseItems.length === 0 ? (
            <ClearRow>No receipts outstanding.</ClearRow>
          ) : (
            <ul>
              {chaseItems.map((item) => (
                <li key={item.id} className="hair-b flex flex-wrap items-center gap-x-4 gap-y-2 px-3.5 py-3 last:border-b-0">
                  <span className="num w-[104px] shrink-0 text-base text-snow">{usd(item.amountCents / 100)}</span>
                  <div className="min-w-[260px] flex-1">
                    <div className="text-sm text-chalk">
                      {item.vendor} · {item.reason}
                    </div>
                    <div className="mt-0.5 text-2xs leading-snug text-fog">
                      {item.waitingOn
                        ? `Waiting on ${item.waitingOn.workerName} since ${timeLabel(item.waitingOn.askedAt)} — ${item.waitingOn.question}`
                        : 'No worker is waiting — request a receipt from the sender.'}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      className="btn-ghost h-[38px] px-3 text-xs"
                      disabled={busy === `nudge-${item.id}`}
                      onClick={() => void nudge(item)}
                    >
                      Nudge once
                    </button>
                    <button
                      type="button"
                      className="btn-ghost h-[38px] px-3 text-xs"
                      disabled={busy === `write-off-${item.id}`}
                      onClick={() =>
                        item.jobId
                          ? void waive(item)
                          : void writeOff({
                              id: item.id,
                              kind: 'cost_record',
                              vendor: item.vendor,
                              amountCents: item.amountCents,
                            })
                      }
                    >
                      {item.jobId ? 'Waive receipt' : 'Write off'}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {writtenOff.length > 0 ? (
            <div className="hair-t px-3.5 py-2.5">
              <Eyebrow>Written off today</Eyebrow>
              <ul className="mt-2 space-y-1 text-2xs">
                {writtenOff.map((row) => (
                  <li key={row.id} className="flex items-center justify-between gap-2 text-fog">
                    <span>
                      {row.vendor ?? 'Purchase'} {usd(row.amountCents / 100)} — stops counting for good
                    </span>
                    <span className="num text-steel">{timeLabel(row.at)}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </StepCard>

        {/* 3 · Extras */}
        <StepCard
          n={3}
          title="Extras to bill"
          right={
            extrasDone ? (
              <span className="text-mint">{extras.length > 0 ? 'change order drafted' : 'nothing to bill'}</span>
            ) : (
              <span className="text-coral">{extrasToBill} to bill</span>
            )
          }
        >
          {extras.length === 0 ? (
            <ClearRow>No extras waiting on a change order.</ClearRow>
          ) : (
            <ul>
              {extras.map((extra) => (
                <li key={extra.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3.5 py-3">
                  <span className="num w-[104px] shrink-0 text-base text-snow">{extra.jobReference}</span>
                  <div className="min-w-[260px] flex-1">
                    <div className="text-sm text-chalk">{extra.title}</div>
                    <div className="mt-0.5 text-2xs text-fog">{extra.detail}</div>
                  </div>
                  <span className="num text-2xs text-fog">est {usd(extra.amountCents / 100).replace('.00', '')}</span>
                  {extra.changeOrder ? (
                    <span className="inline-flex h-[34px] items-center gap-1.5 rounded-[8px] px-2.5 text-2xs text-mint" style={{ boxShadow: '0 0 0 0.5px var(--mint-ring)' }}>
                      <Check className="size-3" aria-hidden />
                      Change order drafted
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="btn-bone h-[40px] px-3.5 text-sm"
                      disabled={busy === `change-order-${extra.id}`}
                      onClick={() => void raiseChangeOrder(extra)}
                    >
                      Raise change order
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          <p className="hair-t px-3.5 py-2 text-2xs text-fog">
            Extras stay here until someone raises a change order.
          </p>
        </StepCard>

        {/* 4 · Batch */}
        <StepCard
          n={4}
          title="QuickBooks batch"
          right={
            batchDone ? (
              <span className="text-mint">sent {batchAt}</span>
            ) : (
              <span className="num">
                {batchCount} approved · {usd(batchTotal)}
              </span>
            )
          }
        >
          <ul className="max-h-[400px] overflow-y-auto">
            {shown.map((entry) => (
              <li key={entry.id} className="hair-b flex items-center gap-4 px-3.5 py-2.5 text-sm last:border-b-0">
                <span className="num w-[120px] shrink-0 text-snow">{usd(entry.amount)}</span>
                <span className="min-w-0 flex-1 truncate text-chalk">{entry.vendor}</span>
                <span className="num w-[56px] shrink-0 text-fog">{entry.jobId}</span>
                <span className="hidden w-[108px] shrink-0 text-2xs text-steel sm:block">{entry.dayLabel}</span>
                <SourceChip kind={entry.channel === 'qbo' ? 'qbo' : 'whatsapp'} />
              </li>
            ))}
            {shown.length === 0 ? (
              <li className="px-3.5 py-2.5 text-2xs text-steel">No approved entries waiting for this batch.</li>
            ) : null}
            {more > 0 ? (
              <li className="px-3.5 py-2.5 text-2xs text-steel">
                + {more} more approved {more === 1 ? 'entry' : 'entries'} in this batch
              </li>
            ) : null}
          </ul>
          <div className="hair-t flex flex-wrap items-center justify-between gap-4 px-3.5 py-3">
            <p className="max-w-[46ch] text-xs leading-relaxed text-fog">
              Nothing is written to QuickBooks until you send the batch.
            </p>
            {batchDone && batchSummary ? (
              <div className="flex items-center gap-2">
                <span
                  className="num inline-flex h-[36px] items-center gap-1.5 rounded-full px-3 text-2xs text-mint"
                  style={{ boxShadow: '0 0 0 0.5px var(--mint-ring)' }}
                >
                  <Check className="size-3" aria-hidden />
                  Batch #{batchSummary.batchId} · {batchCount} entries
                </span>
                <button
                  type="button"
                  className="btn-quiet h-[36px] px-2 text-2xs text-fog"
                  disabled={busy === 'recall'}
                  onClick={() => void handleRecall()}
                >
                  Recall
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="btn-bone"
                onClick={() => void handleSend()}
                disabled={data.eligible.count === 0 || busy === 'batch'}
              >
                {settings.batchExecution === 'dry_run' ? 'Record dry run' : 'Send batch'} · {batchCount} entries · {usd(batchTotal)}
              </button>
            )}
          </div>
        </StepCard>

        <p className="flex items-start gap-2 pt-1 text-2xs leading-relaxed text-steel">
          <TriangleAlert className="mt-[1px] size-3 shrink-0 text-steel" aria-hidden />
          A written-off cost leaves money at risk for good.
        </p>
      </div>
    </div>
  )
}
