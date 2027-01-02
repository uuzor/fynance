import { cn } from '@/lib/utils'

export function SectionShell({
  id,
  tone = 'void',
  labelledBy,
  children,
}: {
  id: string
  tone?: 'void' | 'graphite'
  labelledBy: string
  children: React.ReactNode
}) {
  return (
    <section
      id={id}
      aria-labelledby={labelledBy}
      className={cn('scroll-mt-[68px] border-t border-line', tone === 'graphite' ? 'bg-graphite' : 'bg-void')}
    >
      <div className="mx-auto w-full max-w-[1160px] px-5 py-16 sm:px-8 sm:py-20 lg:py-28">{children}</div>
    </section>
  )
}

export function Kicker({ children }: { children: React.ReactNode }) {
  return <p className="eyebrow text-steel">{children}</p>
}

export function Display({
  id,
  children,
  className,
}: {
  id?: string
  children: React.ReactNode
  className?: string
}) {
  return (
    <h2
      id={id}
      className={cn(
        'font-display mt-4 text-[38px] leading-[1.02] font-semibold tracking-[-0.025em] text-balance text-snow sm:text-[48px] lg:text-[56px]',
        className,
      )}
    >
      {children}
    </h2>
  )
}

export function Lede({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <p className={cn('mt-5 max-w-[58ch] text-[15px] leading-relaxed text-pretty text-fog sm:text-[17px]', className)}>
      {children}
    </p>
  )
}
