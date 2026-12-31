import { Display, Kicker, Lede, SectionShell } from './primitives'
import { LandingLeadForm } from './landing-lead-form'

const POINTS = [
  'One real job, from the first text to the QuickBooks batch.',
  'The receipts and timesheets that never made it to the job.',
  'Where the owner sees money at risk before the day closes.',
]

export function LeadSection() {
  return (
    <SectionShell id="walkthrough" tone="graphite" labelledBy="walkthrough-title">
      <div className="grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] lg:items-start lg:gap-16">
        <div>
          <Kicker>Walkthrough</Kicker>
          <Display id="walkthrough-title">Bring one messy job.</Display>
          <Lede className="max-w-[46ch]">
            We will trace one real job with you — the texts, the receipts, the Jobber time and the QuickBooks purchase —
            and show you exactly where the office loses the thread.
          </Lede>
          <ul className="mt-7 space-y-3 text-sm leading-relaxed text-fog">
            {POINTS.map((point) => (
              <li key={point} className="flex gap-3">
                <span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-signal" />
                {point}
              </li>
            ))}
          </ul>
        </div>
        <LandingLeadForm />
      </div>
    </SectionShell>
  )
}
