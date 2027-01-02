import Link from 'next/link'
import { cn } from '@/lib/utils'

export function JobOSMark({ className, inverted = false }: { className?: string; inverted?: boolean }) {
  return (
    <span className={cn('inline-flex size-[38px] shrink-0 items-center justify-center', className)}>
      <svg viewBox="0 0 40 40" className={cn('size-full', inverted ? 'text-band-ink' : 'text-snow')} aria-hidden="true">
        <rect width="40" height="40" rx="11" fill="currentColor" />
        <path
          d="M26 11.5v11.6c0 4.2-2.8 6.9-6.5 6.9-2.9 0-5-1.3-6.2-3.6"
          className={inverted ? 'text-band' : 'text-void'}
          stroke="currentColor"
          strokeWidth="3.2"
          strokeLinecap="round"
          fill="none"
        />
        <circle cx="13.6" cy="13" r="2.1" className="fill-[var(--signal)]" />
      </svg>
    </span>
  )
}

export function JobOSLogo({
  subtitle = 'Money inbox',
  href = '/',
  inverted = false,
  className,
}: {
  subtitle?: string
  href?: string
  inverted?: boolean
  className?: string
}) {
  return (
    <Link
      href={href}
      className={cn('focus-ring inline-flex items-center gap-2.5 rounded-[12px]', className)}
      aria-label="JobOS home"
    >
      <JobOSMark inverted={inverted} />
      <span className="leading-tight">
        <span
          className={cn(
            'font-display block text-[19px] font-semibold tracking-[-0.02em]',
            inverted ? 'text-band-ink' : 'text-snow',
          )}
        >
          JobOS
        </span>
        {subtitle ? (
          <span className={cn('block text-[11px]', inverted ? 'text-band-soft' : 'text-steel')}>{subtitle}</span>
        ) : null}
      </span>
    </Link>
  )
}
