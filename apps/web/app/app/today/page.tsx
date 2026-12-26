import type { Metadata } from 'next'
import { TodayTabs, type TodayTab } from '@/components/today/today-tabs'

export const metadata: Metadata = {
  title: 'Today · JobOS',
  description: 'The floor, the daily close and month end — live job cards, close checklist and bookkeeper export in one place.',
}

const VALID_TABS: TodayTab[] = ['floor', 'close-day', 'close-month']

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>
}) {
  const { tab } = await searchParams
  const initialTab = VALID_TABS.includes(tab as TodayTab) ? (tab as TodayTab) : 'floor'
  return <TodayTabs initialTab={initialTab} />
}
