'use client'

import { Check } from 'lucide-react'
import { CLOSE_MONTH_CHECKLIST, TODAY } from '@/lib/data'
import { useReadData } from '@/lib/read-data'
import { SectionTitle } from '@/components/page-header'
import type { TodayTab } from './today-tabs'

export function CloseMonthView({ onOpenTab }: { onOpenTab?: (tab: TodayTab) => void }) {
  const { jobs } = useReadData()
  const costRecords = jobs.reduce((s, j) => s + j.costs.length, 0)
  const closedJobs = jobs.filter((j) => j.status === 'Closed')
  const done = CLOSE_MONTH_CHECKLIST.filter((i) => i.done).length

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="num text-2xs text-steel">
          {done} of {CLOSE_MONTH_CHECKLIST.length} done · bookkeeper export and one QuickBooks batch
        </p>
        <button type="button" onClick={() => onOpenTab?.('close-day')} className="btn-ghost h-[38px] px-3.5 text-2xs">
          Close the day
        </button>
      </div>

      <div className="space-y-9">
        <section aria-label="Checklist">
          <SectionTitle right={<span className="num text-steel">as of {TODAY.dayLabel}</span>}>
            Bookkeeper checklist
          </SectionTitle>
          <ul className="surface overflow-hidden rounded-[16px]">
            {CLOSE_MONTH_CHECKLIST.map((item) => (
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
                  <dd className="num text-snow">{costRecords}</dd>
                </div>
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-fog">Jobs closed in December</dt>
                  <dd className="num text-snow">
                    {closedJobs.length} · {closedJobs.map((j) => j.id).join(', ')}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-fog">Written-off items</dt>
                  <dd className="num text-snow">listed separately, with the reason</dd>
                </div>
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="text-fog">QuickBooks batch receipt</dt>
                  <dd className="num text-snow">#QBO-2212-01 · one batch</dd>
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
