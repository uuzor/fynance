import Image from 'next/image'
import Link from 'next/link'
import { ArrowRight, Check, Clock, Flag, MessageCircle, MessageSquare, Receipt } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Display, Kicker, Lede, SectionShell } from './primitives'

const SYSTEMS = [
  { icon: MessageSquare, name: 'SMS', role: 'Receipt photos and two-line texts' },
  { icon: MessageCircle, name: 'WhatsApp', role: 'Crew threads, one per worker' },
  { icon: Receipt, name: 'QuickBooks', role: 'Card purchases and job cost' },
  { icon: Clock, name: 'Jobber', role: 'Timesheets, visits and schedules' },
]

export function SystemsSection() {
  return (
    <section id="systems" aria-label="Systems JobOS reads" className="scroll-mt-[68px] border-y border-line bg-void">
      <div className="mx-auto w-full max-w-[1160px] px-5 py-12 sm:px-8 lg:py-14">
        <p className="eyebrow text-center text-steel">Reads what the office already runs</p>
        <ul className="mt-8 grid grid-cols-2 gap-x-6 gap-y-8 md:grid-cols-4">
          {SYSTEMS.map(({ icon: Icon, name, role }) => (
            <li key={name} className="flex flex-col items-center text-center">
              <span className="flex items-center gap-2.5 text-snow">
                <Icon className="size-[18px] text-arc" aria-hidden />
                <span className="font-display text-xl font-medium tracking-[-0.02em]">{name}</span>
              </span>
              <span className="mt-2 max-w-[24ch] text-sm leading-snug text-steel">{role}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}

const STATEMENT_STATS = [
  {
    value: '$1,377.00',
    label: 'Money at risk on the demo day — three items the office hasn’t cleared yet.',
  },
  {
    value: '3 sources',
    label: 'Field texts, card purchases and timesheets read into one queue.',
  },
  {
    value: '1 batch',
    label: 'Nothing writes back to QuickBooks until a person sends it.',
  },
]

export function StatementSection() {
  return (
    <section aria-labelledby="statement-title" className="bg-bone text-ink">
      <div className="mx-auto w-full max-w-[1160px] px-5 py-20 sm:px-8 lg:py-28">
        <p className="eyebrow text-center text-ink-soft">Why JobOS</p>
        <h2
          id="statement-title"
          className="font-display mx-auto mt-6 max-w-[17ch] text-center text-[40px] leading-[1.02] font-semibold tracking-[-0.04em] text-balance sm:text-[56px] lg:text-[68px]"
        >
          Job costing is only as good as <span className="accent-on-ink">what made it onto the job.</span>
        </h2>
        <p className="mx-auto mt-6 max-w-[58ch] text-center text-base leading-relaxed text-pretty text-ink-soft sm:text-lg">
          Most contractor offices don’t have a data problem. They have a stitching problem — and it gets settled by
          hand at six in the evening.
        </p>

        <dl className="mt-14 grid grid-cols-1 gap-3 sm:grid-cols-3">
          {STATEMENT_STATS.map((s) => (
            <div
              key={s.value}
              className="rounded-[20px] bg-paper p-7"
              style={{ boxShadow: '0 0 0 1px var(--ink-line)' }}
            >
              <dd className="font-display num text-[38px] leading-none font-semibold tracking-[-0.04em] text-ink">
                {s.value}
              </dd>
              <dt className="mt-3 text-sm leading-relaxed text-ink-soft">{s.label}</dt>
            </div>
          ))}
        </dl>
      </div>
    </section>
  )
}

function SourceChip({ children, tone = 'default' }: { children: React.ReactNode; tone?: 'default' | 'blue' }) {
  return (
    <span
      className={cn(
        'num inline-flex h-[24px] items-center self-start rounded-[7px] px-2 text-2xs font-semibold tracking-[0.06em]',
        tone === 'blue' ? 'bg-signal/15 text-arc' : 'bg-soft text-chalk',
      )}
      style={{ boxShadow: `0 0 0 0.5px ${tone === 'blue' ? 'var(--arc-ring)' : 'var(--line-strong)'}` }}
    >
      {children}
    </span>
  )
}

const SOURCES = [
  {
    chip: 'SMS · WhatsApp',
    title: 'The field',
    quote: '“ace run for johnson”',
    body: 'A receipt photo, six words, and a job name the office has to guess. Dana’s Home Depot slip arrives the same way an hour later.',
    tone: 'default' as const,
  },
  {
    chip: 'QuickBooks',
    title: 'The card',
    quote: 'Ferguson · $1,240.00',
    body: 'The purchase is real and it cleared the bank. The job field is empty, and nobody remembers which delivery it was.',
    tone: 'blue' as const,
  },
  {
    chip: 'Jobber',
    title: 'The clock',
    quote: '3 crew clocked in · 9:04am',
    body: 'Dana, Miguel and Ray are on 1042 and the visit is still open. Labour is already 62% of budget against 40% of the schedule.',
    tone: 'default' as const,
  },
]

export function GapSection() {
  return (
    <SectionShell id="gap" labelledBy="gap-title">
      <div className="max-w-[780px]">
        <Kicker>The gap</Kicker>
        <Display id="gap-title">Four places say what happened. None say what it cost.</Display>
        <Lede>
          A text lands on a phone. A card charge lands in QuickBooks. A timesheet lands in Jobber. The job only learns
          about all three when somebody in the office sits down and stitches them together — usually after the crew
          has gone home.
        </Lede>
      </div>

      <ul className="mt-12 grid grid-cols-1 gap-3 md:grid-cols-3">
        {SOURCES.map((s) => (
          <li
            key={s.title}
            className="flex flex-col rounded-[18px] bg-graphite p-6"
            style={{ boxShadow: 'inset 0 0 0 0.5px var(--line)' }}
          >
            <SourceChip tone={s.tone}>{s.chip}</SourceChip>
            <h3 className="font-display mt-5 text-2xl leading-tight font-semibold tracking-[-0.03em] text-snow">
              {s.title}
            </h3>
            <p className="num mt-2 text-sm text-chalk">{s.quote}</p>
            <p className="mt-3 text-sm leading-relaxed text-fog">{s.body}</p>
          </li>
        ))}
      </ul>

      <p className="mt-10 max-w-[64ch] text-base leading-relaxed text-chalk sm:text-lg">
        JobOS doesn’t replace any of them. It sits where they meet:{' '}
        <span className="text-snow">the decision about which job paid for what.</span>
      </p>
    </SectionShell>
  )
}

const STEPS = [
  {
    n: '01',
    title: 'Arrives',
    body: 'Texts, receipt photos, card purchases and timesheets land in one queue. Money nobody has claimed yet is shown hatched — never rounded into a guess.',
  },
  {
    n: '02',
    title: 'Matched',
    body: 'JobOS reads the receipt, checks who was on site and what this job has bought before, then proposes the job with three dots of confidence and the reasons why.',
  },
  {
    n: '03',
    title: 'Cleared',
    body: 'One keypress confirms to a job, asks the worker the one missing question, or splits it across two. Every move is undoable, and nothing touches QuickBooks until the office sends the batch.',
  },
]

export function HowSection() {
  return (
    <SectionShell id="how" tone="graphite" labelledBy="how-title">
      <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-5">
        <div className="max-w-[620px]">
          <Kicker>How it works</Kicker>
          <Display id="how-title">Arrives. Matched. Cleared.</Display>
        </div>
        <p className="max-w-[38ch] text-sm leading-relaxed text-fog">
          Three moves, one item at a time. The queue is the day; clearing it is the job.
        </p>
      </div>

      <ol className="mt-12 grid grid-cols-1 gap-px overflow-hidden rounded-[20px] bg-line md:grid-cols-3">
        {STEPS.map((s) => (
          <li key={s.n} className="bg-void p-7 lg:p-8">
            <div className="flex items-baseline justify-between gap-4">
              <span className="font-display num text-2xl leading-none font-medium text-steel" aria-hidden>
                {s.n}
              </span>
              {s.n === '01' ? <span className="hatch-line w-[72px]" aria-hidden /> : null}
            </div>
            <h3 className="font-display mt-6 text-[28px] leading-tight font-semibold tracking-[-0.035em] text-snow">
              {s.title}
            </h3>
            <p className="mt-3 text-sm leading-relaxed text-fog">{s.body}</p>
          </li>
        ))}
      </ol>
    </SectionShell>
  )
}

const WORKBENCH_POINTS = [
  {
    title: 'Money at risk',
    body: 'The hatched figure is what nobody has claimed yet — a question with a dollar amount, not a forecast.',
  },
  {
    title: 'The proof',
    body: 'Receipt photo, the original text, and every job it could belong to sit side by side with the item.',
  },
  {
    title: 'Five ways to clear it',
    body: 'Confirm, reassign, split, dismiss or write off. Undo with Z. Nothing is final until the batch goes out.',
  },
]

export function WorkbenchSection() {
  return (
    <SectionShell id="workbench" labelledBy="workbench-title">
      <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-5">
        <div className="max-w-[780px]">
          <Kicker>The workbench</Kicker>
          <Display id="workbench-title">One item. One decision. Everything that proves it.</Display>
        </div>
        <Link href="/app" className="btn-ghost h-[44px] px-5 text-sm">
          Open the workbench <ArrowRight className="size-3.5" aria-hidden />
        </Link>
      </div>

      <div
        className="mt-12 rounded-[22px] bg-graphite p-1.5"
        style={{ boxShadow: 'inset 0 0 0 0.5px var(--line-strong)' }}
      >
        <div className="flex items-center gap-2 px-3 py-2.5">
          <span className="flex gap-1.5" aria-hidden>
            <span className="size-[7px] rounded-full bg-soft-4" />
            <span className="size-[7px] rounded-full bg-soft-4" />
            <span className="size-[7px] rounded-full bg-soft-4" />
          </span>
          <span className="num ml-2 truncate text-2xs text-steel">
            JobOS · Workbench · G&amp;M Outdoor · Monday 2:14pm
          </span>
        </div>
        <div className="relative aspect-[16/10] overflow-hidden rounded-[16px] bg-void">
          <Image
            src="/landing/workbench.png"
            alt="The JobOS workbench: a $95.25 Ace Hardware receipt from Ray beside suggested job 1042 Johnson install, with $1,377.00 of money at risk listed on the left."
            fill
            sizes="(min-width: 1160px) 1096px, 100vw"
            className="object-cover object-left-top"
          />
        </div>
      </div>

      <ul className="mt-10 grid grid-cols-1 gap-x-8 gap-y-6 md:grid-cols-3">
        {WORKBENCH_POINTS.map((p) => (
          <li key={p.title} className="hair-t pt-5">
            <h3 className="font-display text-xl leading-snug font-semibold tracking-[-0.03em] text-snow">{p.title}</h3>
            <p className="mt-2 text-sm leading-relaxed text-fog">{p.body}</p>
          </li>
        ))}
      </ul>
    </SectionShell>
  )
}

const FIELD_CARDS = [
  {
    kicker: 'Chats',
    title: 'Full screen on a phone.',
    image: '/landing/chat-mobile.png',
    alt: 'A full-screen chat with Ray on a phone: his Ace Hardware receipt photo, his message, the parse card, and the reply box.',
    body: 'SMS and WhatsApp live in one thread per worker. On a small screen the list steps aside and the whole conversation takes over — back arrow top left, reply box at the thumb.',
    points: ['Tap a chat, get the whole conversation', 'Quick replies logged on the thread', 'A parse card under every inbound message'],
    href: '/app/chats',
    cta: 'Open chats',
  },
  {
    kicker: 'Jobs',
    title: 'One number until you ask.',
    image: '/landing/jobs-mobile.png',
    alt: 'The jobs list on a phone: five jobs, each showing its name, status and percent spent.',
    body: 'Each job shows its name, status and percent spent — nothing else. Tap it and the money, pace and flags open underneath. Tap again and they fold away.',
    points: ['Percent spent on the surface', 'Tap for known, unknown and pace', 'One more tap to the full dossier'],
    href: '/app/jobs',
    cta: 'Open jobs',
  },
]

export function FieldSection() {
  return (
    <SectionShell id="field" tone="graphite" labelledBy="field-title">
      <div className="max-w-[800px]">
        <Kicker>Chats and jobs</Kicker>
        <Display id="field-title">A thread that ends in a cost record. A job list you can read at arm’s length.</Display>
      </div>

      <div className="mt-12 grid grid-cols-1 gap-3 lg:grid-cols-2">
        {FIELD_CARDS.map((c) => (
          <article
            key={c.kicker}
            className="flex flex-col gap-8 rounded-[22px] bg-void p-6 lg:p-9"
            style={{ boxShadow: 'inset 0 0 0 0.5px var(--line)' }}
          >
            <div
              className="mx-auto w-[200px] shrink-0 rounded-[28px] bg-graphite p-1.5"
              style={{ boxShadow: 'inset 0 0 0 0.5px var(--line-strong)' }}
            >
              <div className="relative aspect-[390/844] overflow-hidden rounded-[22px] bg-void">
                <Image src={c.image} alt={c.alt} fill sizes="200px" className="object-cover object-top" />
              </div>
            </div>
            <div className="min-w-0">
              <Kicker>{c.kicker}</Kicker>
              <h3 className="font-display mt-2 text-[28px] leading-tight font-semibold tracking-[-0.035em] text-snow">
                {c.title}
              </h3>
              <p className="mt-3 text-sm leading-relaxed text-fog">{c.body}</p>
              <ul className="mt-5 space-y-2.5 text-sm text-chalk">
                {c.points.map((t) => (
                  <li key={t} className="flex gap-2.5">
                    <Check className="mt-0.5 size-3.5 shrink-0 text-mint" aria-hidden />
                    <span>{t}</span>
                  </li>
                ))}
              </ul>
              <Link href={c.href} className="btn-ghost mt-6 h-[42px] px-4 text-sm">
                {c.cta} <ArrowRight className="size-3.5" aria-hidden />
              </Link>
            </div>
          </article>
        ))}
      </div>
    </SectionShell>
  )
}

const CLOSE_STEPS = [
  { label: 'Zero unmatched items', detail: 'Every item has a decision', done: true },
  { label: 'Receipts on every purchase', detail: '3 receipts waiting on workers', done: true },
  { label: 'Extras raised as change orders', detail: 'Drainage behind the garage · 1042', done: false },
  { label: 'Send the QuickBooks batch', detail: 'One explicit batch · nothing writes silently', done: false },
]

export function CloseSection() {
  return (
    <SectionShell id="close" labelledBy="close-title">
      <div className="grid grid-cols-1 gap-12 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)] lg:items-center lg:gap-16">
        <div>
          <Kicker>Close the day</Kicker>
          <Display id="close-title">Before the office goes home.</Display>
          <Lede>
            The close is a checklist, not a scramble. No unmatched items, a receipt on every purchase, extras flagged
            for a change order, and one explicit QuickBooks batch. When all four are green, the day is closed and the
            office can leave.
          </Lede>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <Link href="/app/today?tab=close-day" className="btn-bone h-[48px] px-5 text-sm">
              Open the close <ArrowRight className="size-3.5" aria-hidden />
            </Link>
            <span className="text-sm text-steel">Also includes month end and the bookkeeper export.</span>
          </div>
        </div>

        <div
          className="rounded-[22px] bg-graphite p-6 sm:p-7"
          style={{ boxShadow: 'inset 0 0 0 0.5px var(--line)' }}
        >
          <div className="flex items-center justify-between gap-3">
            <span className="eyebrow text-steel">Today · close the day</span>
            <span
              className="num inline-flex h-[26px] items-center rounded-[8px] px-2 text-2xs text-chalk"
              style={{ boxShadow: '0 0 0 0.5px var(--line-strong)' }}
            >
              2 of 4 done
            </span>
          </div>
          <ul className="hair-t mt-4">
            {CLOSE_STEPS.map((s) => (
              <li key={s.label} className="hair-b flex items-start gap-3 py-4">
                <span
                  aria-hidden
                  className={cn(
                    'mt-0.5 inline-flex size-[20px] shrink-0 items-center justify-center rounded-full',
                    s.done ? 'bg-mint/15 text-mint' : 'bg-soft text-steel',
                  )}
                  style={{ boxShadow: s.done ? '0 0 0 0.5px var(--mint-ring)' : '0 0 0 0.5px var(--line-strong)' }}
                >
                  {s.done ? <Check className="size-3" /> : null}
                </span>
                <span className="min-w-0 flex-1">
                  <span className={cn('block text-sm', s.done ? 'text-chalk' : 'text-snow')}>{s.label}</span>
                  <span className="block text-2xs text-fog">{s.detail}</span>
                </span>
              </li>
            ))}
          </ul>
          <p className="num mt-4 text-2xs text-steel">5:45pm · Mon 22 Dec · G&amp;M Outdoor</p>
        </div>
      </div>
    </SectionShell>
  )
}

const OWNER_POINTS = [
  'Read-only portfolio, one job at a time, built for a phone',
  'Money over estimate and unknown money, side by side',
  'Flag anything for the office in one tap',
]

export function OwnerSection() {
  return (
    <SectionShell id="owner" tone="graphite" labelledBy="owner-title">
      <div className="grid grid-cols-1 gap-12 lg:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)] lg:items-center lg:gap-16">
        <div className="order-2 mx-auto w-[270px] lg:order-1">
          <div className="rounded-[34px] bg-void p-2" style={{ boxShadow: 'inset 0 0 0 0.5px var(--line-strong)' }}>
            <div className="relative aspect-[390/844] overflow-hidden rounded-[26px] bg-void">
              <Image
                src="/landing/owner-mobile.png"
                alt="Owner view on a phone: three jobs need attention, with job 1042 showing sold, spent and unknown money, and a flag for the office button."
                fill
                sizes="270px"
                className="object-cover object-top"
              />
            </div>
          </div>
        </div>

        <div className="order-1 lg:order-2">
          <Kicker>Owner view</Kicker>
          <Display id="owner-title">The owner doesn’t need the pile.</Display>
          <Lede className="max-w-[52ch]">
            Gabe opens one screen on his phone: the jobs that need attention, money found this week, and a flag
            button that lands in the office queue. No login to QuickBooks, no spreadsheet at the kitchen table.
          </Lede>
          <ul className="mt-7 space-y-3 text-sm text-chalk">
            {OWNER_POINTS.map((t) => (
              <li key={t} className="flex gap-2.5">
                <Check className="mt-0.5 size-3.5 shrink-0 text-mint" aria-hidden />
                <span>{t}</span>
              </li>
            ))}
          </ul>
          <div className="mt-8 flex flex-wrap items-center gap-4">
            <Link href="/app/owner" className="btn-ghost h-[44px] px-5 text-sm">
              Open owner view <ArrowRight className="size-3.5" aria-hidden />
            </Link>
            <span className="inline-flex items-center gap-1.5 text-2xs text-steel">
              <Flag className="size-3" aria-hidden /> Demo signs the owner in as Gabe Mercer
            </span>
          </div>
        </div>
      </div>
    </SectionShell>
  )
}
