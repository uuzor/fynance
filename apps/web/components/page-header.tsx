import type { ReactNode } from 'react'
import { Eyebrow, InfoTip } from './atoms'

export function PageHeader({
  eyebrow,
  info,
  right,
}: {
  eyebrow: string
  info?: ReactNode
  right?: ReactNode
}) {
  return (
    <header className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-3 pt-2 pb-2.5 sm:px-5 sm:pt-3">
      <div className="flex min-w-0 items-center gap-1.5">
        <Eyebrow>{eyebrow}</Eyebrow>
        {info ? <InfoTip label={`How ${eyebrow} works`}>{info}</InfoTip> : null}
      </div>
      {right ? <div className="flex flex-wrap items-center gap-3">{right}</div> : null}
    </header>
  )
}

export function SectionTitle({
  children,
  right,
  info,
  className,
}: {
  children: ReactNode
  right?: ReactNode
  info?: ReactNode
  className?: string
}) {
  return (
    <div className={`mb-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 ${className ?? ''}`}>
      <span className="flex items-center gap-1.5">
        <Eyebrow>{children}</Eyebrow>
        {info ? <InfoTip label={typeof children === 'string' ? children : 'Section'}>{info}</InfoTip> : null}
      </span>
      {right ? <div className="flex items-center gap-2 text-sm text-fog">{right}</div> : null}
    </div>
  )
}
