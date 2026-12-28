'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { CloseDayView } from '../close-day/close-day-view'
import { CloseMonthView } from './close-month-view'
import { TodayProvider } from './today-store'
import { TodayView } from './today-view'

export type TodayTab = 'floor' | 'close-day' | 'close-month'

const TAB_ITEMS: { value: TodayTab; label: string }[] = [
  { value: 'floor', label: 'The floor' },
  { value: 'close-day', label: 'Close day' },
  { value: 'close-month', label: 'Close month' },
]

export function TodayTabs({ initialTab }: { initialTab: TodayTab }) {
  const router = useRouter()
  const [tab, setTab] = useState<TodayTab>(initialTab)

  useEffect(() => {
    setTab(initialTab)
  }, [initialTab])

  const select = (next: TodayTab) => {
    setTab(next)
    router.replace(next === 'floor' ? '/app/today' : `/app/today?tab=${next}`, { scroll: false })
  }

  return (
    <TodayProvider>
      <div className="mx-auto w-full max-w-[1600px] pb-10">
        <div className="px-3 pt-2 sm:px-5 sm:pt-3">
          <Tabs value={tab} onValueChange={(value) => select(value as TodayTab)} className="gap-3">
            <TabsList className="grid h-[38px] w-full grid-cols-3 rounded-[11px] bg-soft p-0.5 group-data-horizontal/tabs:h-[38px] sm:inline-flex sm:w-fit">
              {TAB_ITEMS.map((t) => (
                <TabsTrigger
                  key={t.value}
                  value={t.value}
                  className="h-full min-w-0 rounded-[9px] px-1 text-sm font-medium text-fog data-active:bg-soft-4 data-active:text-snow dark:data-active:bg-soft-4 dark:data-active:text-snow sm:flex-none sm:px-4"
                >
                  {t.label}
                </TabsTrigger>
              ))}
            </TabsList>

            <TabsContent value="floor" className="mt-1">
              <TodayView onOpenTab={select} />
            </TabsContent>
            <TabsContent value="close-day" className="mt-1">
              <CloseDayView />
            </TabsContent>
            <TabsContent value="close-month" className="mt-1">
              <CloseMonthView onOpenTab={select} />
            </TabsContent>
          </Tabs>
        </div>
      </div>
    </TodayProvider>
  )
}
