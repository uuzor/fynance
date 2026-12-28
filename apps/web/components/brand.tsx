import Link from 'next/link'
import { cn } from '@/lib/utils'

export function BrandMark({
  subtitle = 'Money inbox',
  href = '/',
  className,
}: {
  subtitle?: string
  href?: string
  className?: string
}) {
  return (
    <Link
      href={href}
      className={cn('focus-ring inline-flex items-center gap-2.5 rounded-[12px] p-1', className)}
      aria-label="JobOS home"
    >
      <span className="num flex size-[38px] shrink-0 items-center justify-center rounded-[11px] bg-bone text-xs font-semibold tracking-[-0.02em] text-ink">
        J
      </span>
      <span className="leading-tight">
        <span className="block text-base font-medium tracking-[-0.02em] text-snow">JobOS</span>
        {subtitle ? <span className="block text-2xs text-steel">{subtitle}</span> : null}
      </span>
    </Link>
  )
}
