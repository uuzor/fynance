import type { Metadata } from 'next'
import { LandingPage } from '@/components/landing/landing-page'

export const metadata: Metadata = {
  title: 'JobOS — Put the money on the job',
  description:
    'JobOS reads field texts, QuickBooks purchases and Jobber timesheets, matches them to the right job, and gives the contractor’s office one decision at a time — before the day goes home.',
  openGraph: {
    title: 'JobOS — Put the money on the job',
    description:
      'The money inbox for the contractor’s office. Texts, receipts, purchases and timesheets become one decision at a time.',
    type: 'website',
  },
}

export default function Page() {
  return <LandingPage />
}
