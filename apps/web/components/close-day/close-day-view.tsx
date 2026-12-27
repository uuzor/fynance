'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Check, TriangleAlert } from 'lucide-react'
import { CLOSE_DAY_EXTRAS, TODAY, usd, type QueueItem } from '@/lib/data'
import { cn } from '@/lib/utils'
import { DoneChip, Eyebrow, ItemStatusChip, SourceChip } from '../atoms'
import { useQueue } from '../queue-store'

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

export function CloseDayView() {
  const {
    state,
    atRisk,
    openCount,
    matched,
    decide,
    raiseChangeOrder,
    sendBatch,
    recallBatch,
    nudge,
    pushToast,
  } = useQueue()

  const openItems = state.open
  const chaseItems = openItems.filter(
    (i) =>
      i.status === 'waiting_worker' && /photo|receipt|retake/i.test(`${i.reason} ${i.waitingOn?.question ?? ''}`),
  )
  const extrasDone = CLOSE_DAY_EXTRAS.every((e) => state.changeOrders.includes(e.id))
  const [sending, setSending] = useState(false)
  const batchDone = Boolean(state.batchSentAt)
  const writtenOff = state.resolutions.filter((r) => r.kind === 'written_off')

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
      detail: extrasDone ? 'drafted' : `${CLOSE_DAY_EXTRAS.length} to bill`,
    },
    {
      id: 'batch',
      label: 'QuickBooks batch',
      done: batchDone,
      detail: batchDone ? `sent ${state.batchSentAt}` : `${matched.count} approved`,
    },
  ]
  const doneCount = steps.filter((s) => s.done).length
  const allDone = doneCount === steps.length

  const writeOff = (item: QueueItem) => {
    decide(item.id, 'written_off', [])
    pushToast(`Written off — ${usd(item.amount)} will never count again`, !/^[0-9a-f-]{36}$/i.test(item.id))
  }

  const handleSend = async () => {
    if (sending) return
    setSending(true)
    try {
      const result = await sendBatch()
      pushToast(result.message, false)
    } finally {
      setSending(false)
    }
  }

  const preview = [...matched.entries].reverse()
  const shown = preview.slice(0, 7)
  const more = preview.length - shown.length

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
          {steps.map((s, i) => (
            <li key={s.id} className="bg-graphite px-3.5 py-3">
              <div className="flex items-center gap-2">
                <span
                  className={cn(
                    'num inline-flex size-[20px] items-center justify-center rounded-full text-2xs',
                    s.done ? 'bg-mint text-ink' : 'bg-soft text-ash',
                  )}
                >
                  {s.done ? <Check className="size-3" aria-hidden /> : i + 1}
                </span>
                <span className={cn('text-sm', s.done ? 'text-chalk' : 'text-snow')}>{s.label}</span>
              </div>
              <p className={cn('num mt-1 pl-[24px] text-2xs', s.done ? 'text-mint' : 'text-fog')}>{s.detail}</p>
            </li>
          ))}
        </ol>

        {allDone ? (
          <div className="surface flex flex-wrap items-center justify-between gap-3 rounded-[14px] px-3.5 py-3">
            <div>
              <p className="text-base text-snow">Day closed at {TODAY.nowLabel}.</p>
              <p className="mt-1 text-sm text-fog">
                0 unmatched · {matched.count} entries approved · {state.changeOrders.length} change order
                {state.changeOrders.length === 1 ? '' : 's'} drafted.
              </p>
            </div>
            <DoneChip label="Activation" />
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
                  <li key={item.id} className="hair-b flex flex-wrap items-center gap-x-4 gap-y-2 px-3.5 py-3 last:border-b-0">
                    <span className="num w-[104px] shrink-0 text-base text-snow">{usd(item.amount)}</span>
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
                  <span className="num w-[104px] shrink-0 text-base text-snow">{usd(item.amount)}</span>
                  <div className="min-w-[260px] flex-1">
                    <div className="text-sm text-chalk">
                      {item.vendor} · {item.reason}
                    </div>
                    <div className="mt-0.5 text-2xs leading-snug text-fog">
                      Waiting on {item.waitingOn?.name} since {item.waitingOn?.askedAt} — {item.waitingOn?.question}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      className="btn-ghost h-[38px] px-3 text-xs"
                      onClick={() => void nudge(item.id)}
                    >
                      Nudge once
                    </button>
                    <button
                      type="button"
                      className="btn-ghost h-[38px] px-3 text-xs"
                      onClick={() => writeOff(item)}
                    >
                      Write off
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
                {writtenOff.map((r) => (
                  <li key={r.id} className="flex items-center justify-between gap-2 text-fog">
                    <span>
                      {r.item.vendor} {usd(r.item.amount)} — stops counting for good
                    </span>
                    <span className="num text-steel">{r.at}</span>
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
          right={extrasDone ? <span className="text-mint">change order drafted</span> : <span className="text-coral">{CLOSE_DAY_EXTRAS.length} to bill</span>}
        >
          <ul>
            {CLOSE_DAY_EXTRAS.map((e) => {
              const raised = state.changeOrders.includes(e.id)
              return (
                <li key={e.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3.5 py-3">
                  <span className="num w-[104px] shrink-0 text-base text-snow">1042</span>
                  <div className="min-w-[260px] flex-1">
                    <div className="text-sm text-chalk">{e.title}</div>
                    <div className="mt-0.5 text-2xs text-fog">{e.detail}</div>
                  </div>
                  <span className="num text-2xs text-fog">est {usd(e.estimate).replace('.00', '')}</span>
                  {raised ? (
                    <span className="inline-flex h-[34px] items-center gap-1.5 rounded-[8px] px-2.5 text-2xs text-mint" style={{ boxShadow: '0 0 0 0.5px var(--mint-ring)' }}>
                      <Check className="size-3" aria-hidden />
                      Change order drafted
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="btn-bone h-[40px] px-3.5 text-sm"
                      onClick={() => {
                        raiseChangeOrder(e.id)
                        pushToast('Change order drafted · $340 on 1042')
                      }}
                    >
                      Raise change order
                    </button>
                  )}
                </li>
              )
            })}
          </ul>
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
              <span className="text-mint">sent {state.batchSentAt}</span>
            ) : (
              <span className="num">
                {matched.count} approved · {usd(matched.total)}
              </span>
            )
          }
        >
          <ul className="max-h-[400px] overflow-y-auto">
            {shown.map((e) => (
              <li key={e.id} className="hair-b flex items-center gap-4 px-3.5 py-2.5 text-sm last:border-b-0">
                <span className="num w-[120px] shrink-0 text-snow">{usd(e.amount)}</span>
                <span className="min-w-0 flex-1 truncate text-chalk">{e.vendor}</span>
                <span className="num w-[56px] shrink-0 text-fog">{e.jobId}</span>
                <span className="hidden w-[108px] shrink-0 text-2xs text-steel sm:block">{e.dayLabel}</span>
                <SourceChip kind={e.channel === 'qbo' ? 'qbo' : e.channel === 'both' ? 'qbo' : 'whatsapp'} />
              </li>
            ))}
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
            {batchDone ? (
              <div className="flex items-center gap-2">
                <span
                  className="num inline-flex h-[36px] items-center gap-1.5 rounded-full px-3 text-2xs text-mint"
                  style={{ boxShadow: '0 0 0 0.5px var(--mint-ring)' }}
                >
                  <Check className="size-3" aria-hidden />
                  Batch #{state.batchId ?? 'QBO'} · {matched.count} entries
                </span>
                <button
                  type="button"
                  className="btn-quiet h-[36px] px-2 text-2xs text-fog"
                  onClick={() => {
                    recallBatch()
                    pushToast('Batch view cleared — QuickBooks writes are not recalled from here.')
                  }}
                >
                  Reset view
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="btn-bone"
                onClick={() => void handleSend()}
                disabled={matched.count === 0 || sending}
              >
                {sending ? 'Sending batch…' : `Send batch · ${matched.count} entries · ${usd(matched.total)}`}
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
