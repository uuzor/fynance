import { Check, Copy, ExternalLink, Info } from 'lucide-react'
import type { ReactNode } from 'react'
import {
  SOURCE_META,
  usd,
  STATUS_META,
  type Candidate,
  type Confidence,
  type ItemStatus,
  type SourceKind,
} from '@/lib/data'
import { cn } from '@/lib/utils'
import { Badge } from '@/components/ui/badge'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

export function Eyebrow({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn('eyebrow', className)}>{children}</span>
}

export function InfoTip({
  label,
  children,
  className,
}: {
  label: string
  children?: ReactNode
  className?: string
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={label}
            className={cn(
              'focus-ring inline-flex size-[32px] shrink-0 items-center justify-center rounded-full text-fog transition-colors hover:bg-soft-3 hover:text-snow',
              className,
            )}
          />
        }
      >
        <Info className="size-4" aria-hidden />
      </TooltipTrigger>
      <TooltipContent side="bottom" className="max-w-[360px] text-base leading-snug">
        {children ?? label}
      </TooltipContent>
    </Tooltip>
  )
}

export function SourceChip({ kind, className }: { kind: SourceKind; className?: string }) {
  const meta = SOURCE_META[kind]
  return (
    <Badge
      variant="outline"
      title={meta.name}
      className={cn(
        'num h-[20px] rounded-[6px] border-line-strong bg-soft px-1.5 text-2xs font-semibold tracking-[0.07em] text-ash',
        className,
      )}
    >
      {meta.code}
    </Badge>
  )
}

export function JobberChip({ note, className }: { note?: string; className?: string }) {
  return (
    <Badge
      variant="outline"
      className={cn(
        'h-[20px] gap-1 rounded-[6px] border-line-strong bg-soft-2 px-1.5 text-2xs font-normal tracking-[-0.01em] text-fog',
        className,
      )}
    >
      <span className="font-medium tracking-[0.07em] uppercase">Jobber</span>
      {note ? <span className="num text-ash">{note}</span> : null}
    </Badge>
  )
}

export function OpenInJobber({ jobId, className }: { jobId: string; className?: string }) {
  return (
    <a
      href={`https://app.getjobber.com/jobs/${jobId}`}
      target="_blank"
      rel="noreferrer noopener"
      className={cn('btn-quiet focus-ring h-[44px] px-2 text-base text-chalk', className)}
    >
      Open in Jobber
      <ExternalLink className="size-3 text-fog" aria-hidden />
    </a>
  )
}

export function ItemStatusChip({ status, className }: { status: ItemStatus; className?: string }) {
  const meta = STATUS_META[status]
  if (status === 'needs_you') {
    return (
      <Badge
        title={meta.hint}
        className={cn(
          'h-[26px] gap-1.5 rounded-[7px] bg-bone px-2 text-xs font-semibold tracking-[-0.01em] text-ink',
          className,
        )}
      >
        <span aria-hidden className="size-[7px] rounded-full bg-ink/85" />
        {meta.label}
      </Badge>
    )
  }
  return (
    <Badge
      variant="outline"
      title={meta.hint}
      className={cn(
        'h-[26px] gap-1.5 rounded-[7px] border-line-strong bg-transparent px-2 text-xs font-medium text-ash',
        className,
      )}
    >
      {status === 'waiting_worker' ? (
        <span aria-hidden className="size-[7px] rounded-full ring-1 ring-ash/80" />
      ) : (
        <Copy className="size-[11px]" aria-hidden />
      )}
      {meta.label}
    </Badge>
  )
}

export function DoneChip({ label = 'Matched', className }: { label?: string; className?: string }) {
  return (
    <Badge
      variant="outline"
      className={cn(
        'h-[26px] gap-1 rounded-[7px] border-mint/40 bg-mint/[0.08] px-2 text-xs font-medium text-mint',
        className,
      )}
    >
      <Check className="size-[12px]" aria-hidden />
      {label}
    </Badge>
  )
}

export function ConfidenceDots({ level, labels = true }: { level: Confidence; labels?: boolean }) {
  const filled = level === 'strong' ? 3 : level === 'medium' ? 2 : 1
  const tone = level === 'strong' ? 'bg-snow' : level === 'medium' ? 'bg-chalk' : 'bg-fog'
  return (
    <span
      className="inline-flex items-center gap-1"
      aria-label={labels ? `${level} match, ${filled} of 3` : undefined}
      aria-hidden={labels ? undefined : true}
    >
      {[0, 1, 2].map((i) => (
        <span key={i} className={cn('size-[9px] rounded-full', i < filled ? tone : 'bg-soft-4')} />
      ))}
    </span>
  )
}

export function ConfidenceChip({ level, className }: { level: Confidence; className?: string }) {
  const label = level === 'strong' ? 'Strong' : level === 'medium' ? 'Medium' : 'Weak'
  return (
    <Badge
      variant="outline"
      className={cn(
        'h-[24px] gap-1.5 rounded-[6px] border-line-strong bg-transparent px-1.5 text-xs font-medium',
        level === 'strong' ? 'text-snow' : 'text-ash',
        className,
      )}
      title={`${label} match`}
    >
      <ConfidenceDots level={level} labels={false} />
      {label}
    </Badge>
  )
}

export function CandidateReason({
  candidate,
  compact,
}: {
  candidate: Candidate
  compact?: boolean
}) {
  return (
    <ul className={cn('flex flex-col gap-1.5', compact ? 'text-sm' : 'text-base')}>
      {candidate.reasons.slice(0, 2).map((r) => (
        <li key={r} className="flex gap-2 leading-snug text-chalk">
          <span aria-hidden className="mt-[6px] size-[5px] shrink-0 rounded-full bg-arc" />
          <span>{r}</span>
        </li>
      ))}
      {candidate.counter ? (
        <li className="flex gap-2 leading-snug text-fog">
          <span aria-hidden className="mt-[6px] size-[5px] shrink-0 rounded-full bg-steel" />
          <span>{candidate.counter}</span>
        </li>
      ) : null}
    </ul>
  )
}

/**
 * Known is solid, unknown is hatched, the estimate is a red tick.
 * Money is never drawn as a single final bar while anything is unknown.
 */
export function MoneyBar({
  estimate,
  known,
  unknown,
  size = 'md',
  className,
}: {
  estimate: number
  known: number
  unknown: number
  size?: 'sm' | 'md'
  className?: string
}) {
  const scale = Math.max(estimate, known + unknown, 1) * 1.12
  const knownW = (known / scale) * 100
  const unknownW = (unknown / scale) * 100
  const tick = (estimate / scale) * 100
  const h = size === 'sm' ? 12 : 16
  const pad = size === 'sm' ? 3 : 4
  return (
    <div
      className={cn('relative w-full', className)}
      style={{ height: h }}
      role="img"
      aria-label={`Known ${known.toFixed(2)} dollars, unknown ${unknown.toFixed(2)} dollars, estimate ${estimate.toFixed(2)} dollars`}
    >
      <div
        className="absolute inset-x-0 rounded-[6px]"
        style={{ top: 0, bottom: 0, background: 'var(--soft-3)' }}
      />
      {known > 0 ? (
        <div
          className="absolute left-0"
          style={{
            top: 0,
            bottom: 0,
            width: `${Math.min(knownW, 100)}%`,
            background: 'var(--known)',
            borderRadius: unknown > 0 ? '6px 0 0 6px' : '6px',
          }}
        />
      ) : null}
      {unknown > 0 ? (
        <div
          className="hatch absolute"
          style={{
            top: 0,
            bottom: 0,
            left: `${Math.min(knownW, 100)}%`,
            width: `${unknownW}%`,
            borderRadius: known > 0 ? '0 6px 6px 0' : '6px',
          }}
        />
      ) : null}
      {estimate > 0 ? (
        <div
          className="absolute w-[3px] rounded-full"
          style={{
            top: -pad,
            bottom: -pad,
            left: `calc(${tick}% - 1.5px)`,
            background: 'var(--coral)',
          }}
          aria-hidden
        />
      ) : null}
    </div>
  )
}

export function MoneyLegend({
  known,
  unknown,
  estimate,
  className,
}: {
  known: number
  unknown: number
  estimate: number
  className?: string
}) {
  return (
    <div className={cn('flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-fog', className)}>
      <span className="inline-flex items-center gap-1.5">
        <span aria-hidden className="h-[8px] w-3.5 rounded-[2px]" style={{ background: 'var(--known)' }} />
        known <span className="num text-chalk">{usdShort(known)}</span>
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span aria-hidden className="hatch h-[8px] w-3.5 rounded-[2px]" />
        unknown <span className="num text-chalk">{unknown > 0 ? usdShort(unknown) : '$0'}</span>
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span aria-hidden className="h-[13px] w-[3px] rounded-full bg-coral" />
        estimate <span className="num text-chalk">{usdShort(estimate)}</span>
      </span>
    </div>
  )
}

export function usdShort(n: number) {
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: n % 1 === 0 ? 0 : 2,
    minimumFractionDigits: n % 1 === 0 ? 0 : 2,
  }).format(n)
}

export function PaceBars({
  schedulePct,
  labourPct,
  burning,
  compact,
}: {
  schedulePct: number
  labourPct: number
  burning: boolean
  compact?: boolean
}) {
  const rows = [
    { key: 'schedule', label: 'schedule', value: `${Math.round(schedulePct)}% elapsed`, pct: schedulePct, color: 'var(--bar-neutral)' },
    { key: 'labour', label: 'labour', value: `${Math.round(labourPct)}% spent`, pct: labourPct, color: burning ? 'var(--coral)' : 'var(--signal)' },
  ]
  return (
    <div className={cn('flex flex-col gap-3', compact && 'gap-2')}>
      {rows.map((r) => (
        <div key={r.key} className="flex items-center gap-2.5">
          <span className={cn('w-[72px] shrink-0 text-xs text-fog', compact && 'w-[68px]')}>{r.label}</span>
          <div className="relative h-[8px] flex-1 overflow-hidden rounded-full bg-soft-3">
            <div
              className="absolute inset-y-0 left-0 rounded-full"
              style={{ width: `${Math.min(r.pct, 100)}%`, background: r.color }}
            />
          </div>
          <span className={cn('num w-[92px] shrink-0 text-right text-xs text-chalk', compact && 'w-[84px]')}>
            {r.value}
          </span>
        </div>
      ))}
    </div>
  )
}

export function AsOf({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn('num text-2xs text-steel', className)}>{children}</span>
}

export function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="kbd">{children}</kbd>
}

export function Avatar({ initials, className }: { initials: string; className?: string }) {
  return (
    <span
      className={cn(
        'num inline-flex size-[36px] shrink-0 items-center justify-center rounded-full bg-soft-3 text-2xs font-medium tracking-[0.02em] text-chalk',
        className,
      )}
    >
      {initials}
    </span>
  )
}

export function PaneHeader({
  left,
  right,
  className,
}: {
  left: ReactNode
  right?: ReactNode
  className?: string
}) {
  return (
    <div className={cn('hair-b flex h-[56px] shrink-0 items-center justify-between gap-3 px-5', className)}>
      <div className="flex min-w-0 items-center gap-2">{left}</div>
      {right ? <div className="flex shrink-0 items-center gap-1.5">{right}</div> : null}
    </div>
  )
}

export function Divider({ className }: { className?: string }) {
  return <div className={cn('hair-t', className)} />
}

export function EmptyState({
  title,
  detail,
  action,
}: {
  title: string
  detail: string
  action?: ReactNode
}) {
  return (
    <div className="flex flex-col items-start gap-3 px-6 py-8">
      <p className="text-lg font-medium text-snow">{title}</p>
      <p className="max-w-[36ch] text-base leading-relaxed text-fog">{detail}</p>
      {action}
    </div>
  )
}

export function BudgetRow({
  label,
  spent,
  budget,
  percent,
}: {
  label: string
  spent: number
  budget: number
  percent: number
}) {
  const over = percent > 100
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-sm text-fog">{label}</span>
        <span className={cn('num text-sm', over ? 'text-coral' : 'text-chalk')}>
          {usd(spent).replace('.00', '')}
          <span className="text-steel"> of </span>
          {usd(budget).replace('.00', '')}
          <span className={over ? 'text-coral' : 'text-steel'}>{' · '}{Math.round(percent)}%</span>
        </span>
      </div>
      <div className="relative h-[8px] w-full overflow-hidden rounded-full bg-soft-3">
        <div
          className="absolute inset-y-0 left-0 rounded-full"
          style={{ width: `${Math.min(percent, 100)}%`, background: over ? 'var(--coral)' : 'var(--bar-neutral)' }}
        />
      </div>
    </div>
  )
}
