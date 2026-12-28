import type { JobDetailResponse, JobListRow } from '@/lib/api'
import type { CostRow, CrewOnSite, Job, TimelineEvent } from '@/lib/data'
import { usd } from '@/lib/data'
import { addressOf, costSource, dayLabel, initialsOf, minutesAgo, timeLabel } from './common'

const round = (value: number) => Math.round(Number(value) || 0)
const percent = (part: number, whole: number) => (whole > 0 ? (part / whole) * 100 : 0)

export interface JobLedger {
  estimate: number
  known: number
  unknown: number
  materialSpent: number
  materialBudget: number
  materialPct: number
  labourSpent: number
  labourBudget: number
  labourPct: number
  schedulePct: number
  variance: number
  variancePct: number
  projectedVariance: number
  burning: boolean
  costRows: CostRow[]
}

function jobStatus(status: string): Job['status'] {
  if (status === 'in_progress') return 'In progress'
  if (status === 'completed' || status === 'cancelled' || status === 'archived') return 'Closed'
  return 'Scheduled'
}

function schedulePct(row: JobListRow): number {
  if (row.schedulePct !== undefined && row.schedulePct !== null) return Number(row.schedulePct)
  return computedSchedulePct(row.status, row.start_at, row.end_at)
}

function computedSchedulePct(
  status: string,
  startAt: string | null,
  endAt: string | null,
): number {
  if (status === 'completed' || status === 'cancelled' || status === 'archived') return 100
  if (!startAt || !endAt) return 0
  const start = new Date(startAt).getTime()
  const end = new Date(endAt).getTime()
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 0
  return Math.max(0, Math.min(100, Math.round(((Date.now() - start) / (end - start)) * 100)))
}

function statusNote(row: JobListRow): string {
  const start = dayLabel(row.start_at)
  switch (row.status) {
    case 'in_progress':
      return start === '—' ? 'In progress' : `In progress since ${start}`
    case 'completed':
      return row.completed_at ? `Closed ${dayLabel(row.completed_at)}` : 'Closed'
    case 'cancelled':
      return 'Cancelled'
    case 'archived':
      return 'Archived'
    case 'unscheduled':
      return 'Waiting on a schedule'
    default:
      return start === '—' ? 'Not scheduled' : `Starts ${start}`
  }
}

function displayReference(row: JobListRow): string {
  return row.reference?.trim() || row.job_number?.trim() || row.id.slice(0, 8)
}

function liveFlags(job: Job): string[] {
  const flags: string[] = []
  const unknown = job.proposed ?? 0
  if (unknown > 0) flags.push(`${usd(unknown).replace('.00', '')} still in the queue`)
  if (
    job.materialBudget > 0 &&
    percent(job.knownMaterial ?? 0, job.materialBudget) >= 90
  ) {
    flags.push('Material budget almost used')
  }
  if (
    job.labourBudget > 0 &&
    percent(job.knownLabour ?? 0, job.labourBudget) > job.schedulePct + 10
  ) {
    flags.push('Labour is burning ahead of the schedule')
  }
  if (job.estimate > 0 && (job.knownMaterial ?? 0) + (job.knownLabour ?? 0) > job.estimate * 0.9) {
    flags.push('Known cost is close to the estimate')
  }
  return flags
}

export function toJob(row: JobListRow): Job {
  const budgetEstimate =
    (Number(row.estimated_material_cents ?? 0) + Number(row.estimated_labour_cents ?? 0)) / 100
  const estimate = Number(row.quoted_total_cents ?? 0) / 100 || budgetEstimate
  const materialBudget = Number(row.estimated_material_cents ?? 0) / 100
  const labourBudget = Number(row.estimated_labour_cents ?? 0) / 100
  const knownMaterial = Number(row.known_material_cents ?? 0) / 100
  const knownLabour = Number(row.known_labour_cents ?? 0) / 100
  const proposed = Number(row.proposed_cents ?? 0) / 100
  const job: Job = {
    id: displayReference(row),
    uuid: row.id,
    reference: displayReference(row),
    name: row.label || row.title || 'Untitled job',
    customer: row.customer ?? 'No customer on file',
    address: row.address ?? addressOf([]),
    status: jobStatus(row.status),
    statusNote: statusNote(row),
    visitsNote: row.source_provider === 'jobber' ? 'Visits come from Jobber' : 'Manual job',
    estimate,
    materialBudget,
    labourBudget,
    knownMaterial,
    knownLabour,
    proposed,
    schedulePct: schedulePct(row),
    crewOnSite: [],
    asOf: timeLabel(new Date().toISOString()),
    jobberId:
      row.source_provider === 'jobber'
        ? `Jobber #${row.job_number ?? row.source_external_id}`
        : 'Manual job',
    sourceProvider: row.source_provider,
    sourceExternalId: row.source_external_id,
    syncedAt: row.synced_at,
    flags: [],
    costs: [],
    timeline: [],
  }
  job.flags = liveFlags(job)
  return job
}

export function ledgerFor(job: Job): JobLedger {
  const estimate = Number(job.estimate) || 0
  const known = Number(job.knownMaterial ?? 0) + Number(job.knownLabour ?? 0)
  const unknown = Number(job.proposed ?? 0)
  const materialSpent = Number(job.knownMaterial ?? 0)
  const labourSpent = Number(job.knownLabour ?? 0)
  const materialBudget = Number(job.materialBudget ?? 0)
  const labourBudget = Number(job.labourBudget ?? 0)
  const materialPct = percent(materialSpent, materialBudget)
  const labourPct = percent(labourSpent, labourBudget)
  const variance = known - estimate
  return {
    estimate,
    known,
    unknown,
    materialSpent,
    materialBudget,
    materialPct,
    labourSpent,
    labourBudget,
    labourPct,
    schedulePct: job.schedulePct,
    variance,
    variancePct: percent(variance, estimate),
    projectedVariance: known + unknown - estimate,
    burning: labourBudget > 0 && labourPct > job.schedulePct + 10,
    costRows: job.costs,
  }
}

function timelineFor(detail: JobDetailResponse, job: Job): TimelineEvent[] {
  const events: TimelineEvent[] = []
  for (const allocation of detail.allocations) {
    const source = costSource(allocation.source)
    events.push({
      id: `cost-${allocation.id}`,
      source: source === 'both' ? 'qbo' : source,
      label: allocation.vendor_name_raw
        ? `${allocation.vendor_name_raw} · ${usd(Number(allocation.amount_cents) / 100).replace('.00', '')}`
        : `Cost · ${usd(Number(allocation.amount_cents) / 100).replace('.00', '')}`,
      detail: allocation.description ?? undefined,
      minutesAgo: minutesAgo(allocation.incurred_on),
    })
  }
  for (const entry of detail.timeEntries) {
    events.push({
      id: `time-${entry.id}`,
      source: 'jobber',
      label: `${entry.worker ?? 'Crew'} logged ${entry.minutes} min`,
      detail: dayLabel(entry.work_date),
      minutesAgo: minutesAgo(entry.work_date),
    })
  }
  for (const visit of detail.visits) {
    const crew = visit.crew.map((row) => row.name).join(', ')
    events.push({
      id: `visit-${visit.id}`,
      source: 'jobber',
      label: visit.end_at ? 'Visit completed' : 'Visit scheduled',
      detail: crew ? `${crew} · ${dayLabel(visit.start_at)}` : dayLabel(visit.start_at),
      minutesAgo: minutesAgo(visit.start_at),
    })
  }
  if (events.length === 0) {
    events.push({
      id: `created-${job.uuid ?? job.id}`,
      source: job.sourceProvider === 'jobber' ? 'jobber' : 'voice',
      label: job.sourceProvider === 'jobber' ? 'Imported from Jobber' : 'Job created',
      detail: job.customer,
      minutesAgo: minutesAgo(job.syncedAt),
    })
  }
  return events.sort((a, b) => a.minutesAgo - b.minutesAgo)
}

export function toJobDetail(detail: JobDetailResponse): Job {
  const job = toJob(detail.job)
  const materialRows: CostRow[] = detail.allocations.map((allocation) => ({
    id: allocation.id,
    vendor: allocation.vendor_name_raw ?? 'Allocated cost',
    amount: Number(allocation.amount_cents) / 100,
    dayLabel: dayLabel(allocation.incurred_on),
    source: costSource(allocation.source),
    category: 'material',
    ref: allocation.source_external_id ?? undefined,
    receipt: allocation.has_receipt,
    fromResolution: allocation.status === 'allocated',
  }))
  const labourRows: CostRow[] = detail.timeEntries.map((entry) => ({
    id: entry.id,
    vendor: entry.worker ?? 'Crew labour',
    amount: round((Number(entry.minutes) * Number(entry.loaded_rate_cents ?? 0)) / 60) / 100,
    dayLabel: dayLabel(entry.work_date),
    source: 'jobber',
    category: 'labour',
  }))
  const crewOnSite: CrewOnSite[] = detail.crewOnSite.map((crew) => ({
    workerId: crew.workerId,
    name: crew.name,
    initials: initialsOf(crew.name),
    minutes: Number(crew.minutes),
    since: crew.since ? timeLabel(crew.since) : '',
  }))
  return {
    ...job,
    address: detail.job.address ?? addressOf([detail.job.line1, detail.job.city, detail.job.region]),
    visitsNote: detail.schedule.visitsNote,
    schedulePct: detail.schedule.schedulePct,
    crewOnSite,
    costs: [...materialRows, ...labourRows],
    timeline: timelineFor(detail, job),
    asOf: timeLabel(new Date().toISOString()),
  }
}
