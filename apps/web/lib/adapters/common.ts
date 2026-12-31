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

export function minutesAgo(iso: string | null | undefined): number {
  if (!iso) return 0
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return 0
  return Math.max(0, Math.round((Date.now() - date.getTime()) / 60000))
}

export function addressOf(parts: (string | null | undefined)[]): string {
  const present = parts.filter((part): part is string => Boolean(part?.trim()))
  return present.length > 0 ? present.join(', ') : 'No property on file'
}

export function costSource(source: string): 'qbo' | 'whatsapp' | 'both' | 'jobber' | 'sms' {
  if (source === 'qbo' || source === 'quickbooks') return 'qbo'
  if (source === 'capture') return 'whatsapp'
  if (source === 'sms') return 'sms'
  if (source === 'both') return 'both'
  return 'jobber'
}

export function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('')
}
