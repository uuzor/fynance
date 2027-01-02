'use client'

import Link from 'next/link'
import { useState } from 'react'
import { ArrowRight, ArrowUpRight, Menu, X } from 'lucide-react'
import { JobOSLogo } from '@/components/jobos-logo'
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
    <div className="bg-band text-band-ink">
      <div className="mx-auto flex w-full max-w-[1160px] flex-wrap items-center justify-center gap-x-3 gap-y-1 px-5 py-2.5 text-center text-xs sm:px-8">
        <span className="hidden font-semibold text-band-soft sm:inline-flex">New</span>
        <span>Close the day now flags a missing receipt before the QuickBooks batch goes out.</span>
        <a href="#close" className="focus-ring inline-flex items-center gap-1 rounded-[6px] font-medium underline-offset-4 hover:underline">
          See the close <ArrowRight className="size-3.5" aria-hidden />
        </a>
      </div>
    </div>
  )
}

export function SiteHeader() {
  const [open, setOpen] = useState(false)

  return (
    <header className="sticky top-0 z-40 border-b border-line bg-void/90 backdrop-blur-md">
      <div className="mx-auto grid h-[68px] w-full max-w-[1160px] grid-cols-[1fr_auto] items-center gap-4 px-5 sm:px-8 lg:grid-cols-[1fr_auto_1fr] lg:gap-6">
        <JobOSLogo subtitle="Money inbox" />

        <nav aria-label="Sections" className="hidden items-center gap-7 justify-self-center text-[13px] text-fog lg:flex">
          {NAV_LINKS.map((l) => (
            <a key={l.href} href={l.href} className="focus-ring rounded-[6px] transition-colors hover:text-snow">
              {l.label}
            </a>
          ))}
        </nav>

        <div className="flex shrink-0 items-center justify-end gap-2 sm:gap-3">
          <ThemeToggle className="hidden sm:inline-flex" />
          <Link href="/login" className="btn-quiet hidden sm:inline-flex">
            Sign in
          </Link>
          <Link href="/signup" className="btn-bone h-[42px] px-4 text-[13px]">
            Get started
            <ArrowRight className="size-3.5" aria-hidden />
          </Link>
          <button
            type="button"
            onClick={() => setOpen((value) => !value)}
            aria-expanded={open}
            aria-controls="mobile-nav"
            aria-label={open ? 'Close menu' : 'Open menu'}
            className="focus-ring inline-flex size-[40px] items-center justify-center rounded-[10px] text-chalk transition-colors hover:bg-soft lg:hidden"
          >
            {open ? <X className="size-[18px]" aria-hidden /> : <Menu className="size-[18px]" aria-hidden />}
          </button>
        </div>
      </div>

      {open ? (
        <div id="mobile-nav" className="border-t border-line bg-void px-5 pb-6 pt-3 sm:px-8 lg:hidden">
          <nav aria-label="Sections" className="flex flex-col">
            {NAV_LINKS.map((l) => (
              <a
                key={l.href}
                href={l.href}
                onClick={() => setOpen(false)}
                className="focus-ring border-b border-line py-3 text-[15px] text-chalk transition-colors hover:text-snow"
              >
                {l.label}
              </a>
            ))}
          </nav>
          <div className="flex items-center justify-between border-b border-line py-3">
            <span className="text-[15px] text-chalk">Theme</span>
            <ThemeToggle />
          </div>
          <div className="flex flex-col gap-3 pt-5">
            <Link href="/login" onClick={() => setOpen(false)} className="btn-quiet h-[44px] justify-center text-sm">
              Sign in
            </Link>
          </div>
        </div>
      ) : null}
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
    title: 'The workbench',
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
    <footer className="bg-band text-band-soft">
      <div className="mx-auto w-full max-w-[1160px] px-5 pt-16 pb-10 sm:px-8">
        <div className="grid grid-cols-1 gap-10 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,2fr)] lg:gap-16">
          <div>
            <JobOSLogo subtitle="The money inbox for the contractor’s office." inverted />
            <p className="mt-5 max-w-[38ch] text-sm leading-relaxed">
              Texts, receipts, purchases and timesheets become one decision at a time — and the office clears the day
              before it goes home.
            </p>
            <p className="mt-5 max-w-[34ch] text-2xs leading-relaxed opacity-70">
              Demo data: G&amp;M Outdoor, landscaping install. Snapshot Monday 22 December, 2:14pm.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-8 sm:grid-cols-3">
            {FOOTER_COLUMNS.map((col) => (
              <div key={col.title}>
                <p className="eyebrow text-band-soft">{col.title}</p>
                <ul className="mt-4 space-y-2.5 text-sm">
                  {col.links.map((l) => (
                    <li key={l.label}>
                      <Link
                        href={l.href}
                        className="focus-ring inline-flex items-center gap-1 rounded-[6px] transition-colors hover:text-band-ink"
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

        <div className="mt-14 flex flex-col gap-3 border-t border-band-line pt-6 text-2xs sm:flex-row sm:items-center sm:justify-between">
          <p>© 2026 JobOS. A working demo for G&amp;M Outdoor.</p>
          <p>SMS and WhatsApp in · QuickBooks and Jobber read · one explicit batch written back</p>
        </div>
      </div>
    </footer>
  )
}
