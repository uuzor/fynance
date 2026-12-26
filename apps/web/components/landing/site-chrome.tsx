import Link from 'next/link'
import { ArrowRight, ArrowUpRight } from 'lucide-react'
import { ThemeToggle } from '@/components/theme-toggle'

const NAV_LINKS = [
  { href: '#how', label: 'How it works' },
  { href: '#workbench', label: 'Workbench' },
  { href: '#field', label: 'Chats & jobs' },
  { href: '#close', label: 'Close the day' },
  { href: '#owner', label: 'Owner view' },
]

export function AnnouncementBar() {
  return (
    <div className="bg-signal-deep text-on-accent">
      <div className="mx-auto flex w-full max-w-[1160px] flex-wrap items-center justify-center gap-x-3 gap-y-1 px-5 py-2.5 text-center text-xs sm:px-8">
        <span className="hidden rounded-full bg-on-accent/15 px-2 py-0.5 text-2xs font-semibold tracking-[0.08em] uppercase sm:inline-flex">
          New
        </span>
        <span>Close the day now flags a missing receipt before the QuickBooks batch goes out.</span>
        <a href="#close" className="focus-ring inline-flex items-center gap-1 rounded-[6px] font-medium underline-offset-4 hover:underline">
          See the close <ArrowRight className="size-3.5" aria-hidden />
        </a>
      </div>
    </div>
  )
}

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b border-line bg-void/85 backdrop-blur-md">
      <div className="mx-auto flex h-[68px] w-full max-w-[1160px] items-center justify-between gap-6 px-5 sm:px-8">
        <Link href="/" className="focus-ring flex items-center gap-3 rounded-[12px]">
          <span className="num flex size-[38px] shrink-0 items-center justify-center rounded-[10px] bg-bone text-2xs font-semibold tracking-[-0.02em] text-ink">
            G&amp;M
          </span>
          <span className="leading-tight">
            <span className="font-display block text-lg font-semibold tracking-[-0.03em] text-snow">JobOS</span>
            <span className="hidden text-2xs text-steel sm:block">G&amp;M Outdoor</span>
          </span>
        </Link>

        <nav aria-label="Sections" className="hidden items-center gap-7 text-sm text-fog lg:flex">
          {NAV_LINKS.map((l) => (
            <a key={l.href} href={l.href} className="focus-ring rounded-[6px] transition-colors hover:text-snow">
              {l.label}
            </a>
          ))}
        </nav>

        <div className="flex shrink-0 items-center gap-2 sm:gap-3">
          <ThemeToggle />
          <Link href="/app/chats" className="btn-quiet hidden sm:inline-flex">
            Open chats
          </Link>
          <Link href="/app" className="btn-bone h-[42px] px-4 text-sm">
            Open live demo
            <ArrowRight className="size-3.5" aria-hidden />
          </Link>
        </div>
      </div>
    </header>
  )
}

const FOOTER_COLUMNS = [
  {
    title: 'Product',
    links: [
      { href: '#how', label: 'How it works' },
      { href: '#workbench', label: 'The workbench' },
      { href: '#close', label: 'Close the day' },
      { href: '#owner', label: 'Owner view' },
    ],
  },
  {
    title: 'The live demo',
    links: [
      { href: '/app', label: 'Workbench' },
      { href: '/app/chats', label: 'Chats' },
      { href: '/app/jobs', label: 'Jobs' },
      { href: '/app/today', label: 'Today' },
      { href: '/app/owner', label: 'Owner view' },
    ],
  },
  {
    title: 'Systems',
    links: [
      { href: '#systems', label: 'SMS & WhatsApp' },
      { href: '#systems', label: 'QuickBooks' },
      { href: '#systems', label: 'Jobber' },
      { href: '#faq', label: 'Questions' },
    ],
  },
]

export function LandingFooter() {
  return (
    <footer className="border-t border-line bg-void">
      <div className="mx-auto w-full max-w-[1160px] px-5 pt-16 pb-10 sm:px-8">
        <div className="grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,2fr)] lg:gap-16">
          <div>
            <div className="flex items-center gap-3">
              <span className="num flex size-[38px] shrink-0 items-center justify-center rounded-[10px] bg-bone text-2xs font-semibold tracking-[-0.02em] text-ink">
                G&amp;M
              </span>
              <p className="text-sm leading-snug text-fog">
                <span className="font-display block text-lg font-semibold tracking-[-0.03em] text-snow">JobOS</span>
                The money inbox for the contractor’s office.
              </p>
            </div>
            <p className="mt-5 max-w-[38ch] text-sm leading-relaxed text-fog">
              Texts, receipts, purchases and timesheets become one decision at a time — and the office clears the day
              before it goes home.
            </p>
            <p className="mt-5 max-w-[34ch] text-2xs leading-relaxed text-steel">
              Demo data: G&amp;M Outdoor, landscaping install. Snapshot Monday 22 December, 2:14pm.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-8 sm:grid-cols-3">
            {FOOTER_COLUMNS.map((col) => (
              <div key={col.title}>
                <p className="eyebrow text-steel">{col.title}</p>
                <ul className="mt-4 space-y-2.5 text-sm text-fog">
                  {col.links.map((l) => (
                    <li key={l.label}>
                      <Link
                        href={l.href}
                        className="focus-ring inline-flex items-center gap-1 rounded-[6px] transition-colors hover:text-snow"
                      >
                        {l.label}
                        {l.href.startsWith('/app') ? <ArrowUpRight className="size-3" aria-hidden /> : null}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>

        <div className="hair-t mt-14 flex flex-col gap-3 pt-6 text-2xs text-steel sm:flex-row sm:items-center sm:justify-between">
          <p>© 2026 JobOS. A working demo for G&amp;M Outdoor.</p>
          <p>SMS and WhatsApp in · QuickBooks and Jobber read · one explicit batch written back</p>
        </div>
      </div>
    </footer>
  )
}
