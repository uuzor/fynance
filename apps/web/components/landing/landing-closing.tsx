import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import { FaqItem } from './faq-item'
import { Display, Kicker, Lede, SectionShell } from './primitives'

const TRADES = [
  'Landscaping',
  'Lawn care',
  'HVAC',
  'Plumbing',
  'Electrical',
  'Roofing',
  'Painting',
  'Remodeling',
  'Concrete',
  'Fencing',
  'Tree care',
  'Pressure washing',
  'Handyman',
  'Pool & spa',
]

export function TradesSection() {
  return (
    <SectionShell id="trades" labelledBy="trades-title">
      <div className="grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)] lg:items-center lg:gap-16">
        <div>
          <Kicker>Built for the trades</Kicker>
          <Display id="trades-title">If your crews bill by job, it fits.</Display>
          <Lede className="max-w-[50ch]">
            JobOS is built for the trades that already run the field on Jobber and the books on QuickBooks — where a
            receipt in a text is the difference between a job that made money and one that quietly didn’t.
          </Lede>
        </div>

        <ul className="flex flex-wrap gap-2.5">
          {TRADES.map((t) => (
            <li key={t} className="rounded-full bg-soft-2 px-4 py-2 text-[14px] text-chalk">
              {t}
            </li>
          ))}
        </ul>
      </div>
    </SectionShell>
  )
}

const FAQS = [
  {
    q: 'Does JobOS replace Jobber or QuickBooks?',
    a: 'No. Jobber stays the schedule and timesheet of record, and QuickBooks stays the ledger. JobOS is the layer between the field and the office: it reads both, matches what arrives to the right job, and writes one explicit batch back.',
  },
  {
    q: 'Does it write to QuickBooks on its own?',
    a: 'Never. Every decision is a draft until somebody in the office sends the batch. Each write is logged, shown with what changed, and can be undone before it leaves.',
  },
  {
    q: 'What happens when JobOS isn’t sure which job an item belongs to?',
    a: 'It says so. Unknown money stays hatched with the reasons for and against each job, and JobOS can ask the worker the one missing question in their own thread — instead of guessing.',
  },
  {
    q: 'Does the owner need access to QuickBooks?',
    a: 'No. The owner view is a read-only portfolio built for a phone: the jobs that need attention, money over estimate and unknown money side by side, and a flag button that lands in the office queue.',
  },
  {
    q: 'Is this a real product or a live demo?',
    a: 'It’s a working prototype built on G&M Outdoor’s Monday afternoon. Create an account, walk through setup, and every screen you click is the app: real snapshot data, real decisions.',
  },
]

export function FaqSection() {
  return (
    <SectionShell id="faq" tone="graphite" labelledBy="faq-title">
      <div className="grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)] lg:gap-16">
        <div>
          <Kicker>Questions</Kicker>
          <Display id="faq-title">The answers, before you ask.</Display>
          <p className="mt-5 max-w-[36ch] text-[15px] leading-relaxed text-pretty text-fog sm:text-[17px]">
            One demo day answers most of them. Everything here is how the app actually behaves.
          </p>
        </div>

        <ul className="hair-t">
          {FAQS.map((f) => (
            <FaqItem key={f.q} question={f.q} answer={f.a} />
          ))}
        </ul>
      </div>
    </SectionShell>
  )
}

const CLOSING_LINKS = [
  { href: '/app/chats', label: 'Chats' },
  { href: '/app/jobs', label: 'Jobs' },
  { href: '/app/today', label: 'Today' },
  { href: '/app/owner', label: 'Owner view' },
]

export function ClosingSection() {
  return (
    <section id="open" aria-labelledby="open-title" className="scroll-mt-[68px] bg-band text-band-ink">
      <div className="mx-auto w-full max-w-[1160px] px-5 py-16 sm:px-8 sm:py-20 lg:py-28">
        <div className="grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,0.75fr)] lg:items-end lg:gap-16">
          <div>
            <p className="eyebrow text-band-soft">It’s 2:14pm on a Monday</p>
            <h2
              id="open-title"
              className="font-display mt-5 text-[52px] leading-[0.98] font-semibold tracking-[-0.025em] text-balance sm:text-[72px] lg:text-[92px]"
            >
              Go clear the queue.
            </h2>
            <p className="mt-6 max-w-[52ch] text-[15px] leading-relaxed text-pretty text-band-soft sm:text-[17px]">
              One account, about ten minutes to first value. Connect Jobber and QuickBooks, invite your crew, and the
              workbench opens on real receipts, real threads and three items waiting for the office.
            </p>
          </div>

          <div className="flex flex-col items-start gap-5 lg:items-end">
            <Link
              href="/signup"
              className="btn-bone h-[52px] bg-white px-6 text-[15px] text-black hover:bg-[#f5f5f7]"
            >
              Create your office <ArrowRight className="size-4" aria-hidden />
            </Link>
            <ul className="flex flex-wrap gap-x-5 gap-y-2 text-[14px] text-band-soft lg:justify-end">
              {CLOSING_LINKS.map((l) => (
                <li key={l.href}>
                  <Link href={l.href} className="focus-ring rounded-[6px] underline-offset-4 hover:text-band-ink hover:underline">
                    {l.label}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </section>
  )
}
