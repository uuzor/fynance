import type { Job, SourceKind } from '@/lib/data'

const TIME_ZONE = 'America/Chicago'

const weekday = new Intl.DateTimeFormat('en-US', { weekday: 'short', timeZone: TIME_ZONE })
const month = new Intl.DateTimeFormat('en-US', { month: 'short', timeZone: TIME_ZONE })
const day = new Intl.DateTimeFormat('en-US', { day: 'numeric', timeZone: TIME_ZONE })
const time = new Intl.DateTimeFormat('en-US', {
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
  timeZone: TIME_ZONE,
})

export const dollars = (cents: number | null | undefined): number => Number(cents ?? 0) / 100

export function dayLabel(iso: string | null | undefined): string {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '—'
  return `${weekday.format(date)} ${day.format(date)} ${month.format(date)}`
}

export function timeLabel(iso: string | null | undefined): string {
  if (!iso) return '—'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '—'
  return time.format(date).replace(/\s/g, '').toLowerCase()
}

export function relativeLabel(iso: string | null | undefined): string {
  if (!iso) return 'now'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return 'now'
  const minutes = Math.max(0, Math.round((Date.now() - date.getTime()) / 60000))
  if (minutes < 1) return 'now'
  if (minutes < 60) return `${minutes}m ago`
  if (minutes < 1440) return `${Math.round(minutes / 60)}h ago`
  return `${Math.round(minutes / 1440)}d ago`
}

export function minutesAgo(iso: string | null | undefined): number {
  if (!iso) return 0
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return 0
  return Math.max(0, Math.round((Date.now() - date.getTime()) / 60000))
}

export function isToday(iso: string | null | undefined): boolean {
  if (!iso) return false
  return dayLabel(iso) === dayLabel(new Date().toISOString())
}

export function formatPhone(e164: string | null | undefined): string {
  if (!e164) return '—'
  const digits = e164.replace(/\D/g, '')
  if (digits.length === 11 && digits.startsWith('1')) {
    return `+1 (${digits.slice(1, 4)}) ${digits.slice(4, 7)}-${digits.slice(7)}`
  }
  return e164
}

export function addressOf(parts: (string | null | undefined)[]): string {
  const present = parts.filter((part): part is string => Boolean(part?.trim()))
  return present.length > 0 ? present.join(', ') : 'No property on file'
}

export function costSource(source: string): 'qbo' | 'whatsapp' | 'both' | 'jobber' | 'sms' {
  if (source === 'qbo' || source === 'quickbooks') return 'qbo'
  if (source === 'capture') return 'whatsapp'
  if (source === 'fsm' || source === 'jobber') return 'jobber'
  return 'jobber'
}

export function sourceKind(value: string): SourceKind {
  if (value === 'sms' || value === 'whatsapp' || value === 'qbo' || value === 'jobber' || value === 'voice') {
    return value
  }
  if (value === 'quickbooks') return 'qbo'
  if (value === 'fsm') return 'jobber'
  return 'sms'
}

export interface JobIndex {
  byRef: Map<string, Job>
  idFor: (ref: string | null | undefined) => string | null
  jobFor: (ref: string | null | undefined) => Job | undefined
}

export function createJobIndex(jobs: Job[]): JobIndex {
  const byRef = new Map<string, Job>()
  for (const job of jobs) {
    byRef.set(job.uuid, job)
    byRef.set(job.id, job)
    if (job.reference) byRef.set(job.reference, job)
  }
  return {
    byRef,
    idFor: (ref) => (ref ? (byRef.get(ref)?.id ?? ref) : null),
    jobFor: (ref) => (ref ? byRef.get(ref) : undefined),
  }
}

export function jobRef(job: Job): string {
  return job.reference || job.id
}
