import Link from 'next/link'
import { ArrowRight } from 'lucide-react'
import { HeroStage } from './hero-stage'
import { ClosingSection, FaqSection, TradesSection } from './landing-closing'
import {
  CloseSection,
  FieldSection,
  GapSection,
  HowSection,
  OwnerSection,
  StatementSection,
  SystemsSection,
  WorkbenchSection,
} from './landing-sections'
import { AnnouncementBar, LandingFooter, SiteHeader } from './site-chrome'

function Hero() {
  return (
    <section aria-labelledby="hero-title" className="relative overflow-hidden">
      <div className="mx-auto w-full max-w-[1160px] px-5 pt-12 pb-8 text-center sm:px-8 sm:pt-16 lg:pt-24 lg:pb-10">
        <p className="enter-up text-[12px] font-medium text-steel" style={{ animationDelay: '40ms' }}>
          Live demo · G&amp;M Outdoor · Monday 22 December, 2:14pm
        </p>

        <h1
          id="hero-title"
          className="font-display enter-up mx-auto mt-6 text-[clamp(2.5rem,5.6vw,4.75rem)] leading-[0.98] font-semibold tracking-[-0.025em] text-balance text-snow"
          style={{ animationDelay: '110ms' }}
        >
          <span className="block">The money is in the texts.</span>
          <span className="accent-text block">Put it on the job.</span>
        </h1>

        <p
          className="enter-up mx-auto mt-6 max-w-[60ch] text-[15px] leading-relaxed text-pretty text-fog sm:text-[17px]"
          style={{ animationDelay: '180ms' }}
        >
          JobOS reads the field texts, the QuickBooks purchases and the Jobber timesheets, matches them to the right
          job, and gives the office one decision at a time — before the day goes home.
        </p>

        <div
          className="enter-up mt-9 flex w-full flex-col items-stretch justify-center gap-3 sm:flex-row sm:items-center"
          style={{ animationDelay: '250ms' }}
        >
          <Link href="/signup" className="btn-bone h-[52px] w-full px-6 text-[15px] sm:w-[200px]">
            Create your office <ArrowRight className="size-4" aria-hidden />
          </Link>
          <a href="#how" className="btn-ghost h-[52px] w-full px-5 text-[14px] sm:w-[200px]">
            See how it works
          </a>
        </div>

        <p className="enter-up mt-5 text-[12px] text-steel" style={{ animationDelay: '310ms' }}>
          About ten minutes to first value · Setup saves as you go
        </p>
      </div>

      <HeroStage />
    </section>
  )
}

export function LandingPage() {
  return (
    <div className="min-h-screen bg-void text-snow">
      <AnnouncementBar />
      <SiteHeader />

      <main>
        <Hero />
        <SystemsSection />
        <StatementSection />
        <GapSection />
        <HowSection />
        <WorkbenchSection />
        <FieldSection />
        <CloseSection />
        <OwnerSection />
        <TradesSection />
        <FaqSection />
        <ClosingSection />
      </main>

      <LandingFooter />
    </div>
  )
}
