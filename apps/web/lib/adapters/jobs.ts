import { JOB_BY_ID, usd, type CostRow, type EstimateLine, type Job, type TimelineEvent } from '@/lib/data'
import type { JobDetailResponse, JobDetailRow, JobListRow } from '@/lib/api-types'
import { addressOf, costSource, dayLabel, minutesAgo, timeLabel } from './common'

function statusOf(status: string): Job['status'] {
  if (status === 'in_progress') return 'In progress'
  if (status === 'scheduled' || status === 'unscheduled') return 'Scheduled'
  return 'Closed'
}

function budgets(row: JobListRow | JobDetailRow) {
  const base = JOB_BY_ID[row.id] ?? JOB_BY_ID[row.job_number ?? '']
  const estimatedMaterial = Number(row.estimated_material_cents ?? 0) / 100
  const estimatedLabour = Number(row.estimated_labour_cents ?? 0) / 100
  const quoted = Number(row.quoted_total_cents ?? 0) / 100
  return {
    estimate: estimatedMaterial + estimatedLabour || quoted || base?.estimate || 0,
    materialBudget: estimatedMaterial || base?.materialBudget || 0,
    labourBudget: estimatedLabour || base?.labourBudget || 0,
    schedulePct: base?.schedulePct ?? (statusOf(row.status) === 'Closed' ? 100 : 0),
  }
}

function flagsFor(row: JobListRow | JobDetailRow, job: Job): string[] {
  const flags: string[] = []
  const materialPct = job.materialBudget > 0 ? ((job.knownMaterial ?? 0) / job.materialBudget) * 100 : 0
  const labourPct = job.labourBudget > 0 ? ((job.knownLabour ?? 0) / job.labourBudget) * 100 : 0
  const known = (job.knownMaterial ?? 0) + (job.knownLabour ?? 0)
  if (materialPct >= 90) {
    flags.push(
      `Material budget ${Math.round(materialPct)}% spent${materialPct > 100 ? ' — over the estimate' : ''}`,
    )
  }
  if (labourPct > job.schedulePct + 10) {
    flags.push(`Labour at ${Math.round(labourPct)}% against ${job.schedulePct}% of the schedule`)
  }
  if (known > job.estimate * 0.8 && job.schedulePct < 40 && job.schedulePct > 0) {
    flags.push(`Job ${job.schedulePct}% complete but ${Math.round((known / job.estimate) * 100)}% of budget spent`)
  }
  if ((job.proposed ?? 0) > 0) {
    flags.push(`${usd(job.proposed ?? 0)} still in the queue`)
  }
  return flags.slice(0, 3)
}

export function toJob(row: JobListRow): Job {
  const base = JOB_BY_ID[row.id] ?? JOB_BY_ID[row.job_number ?? '']
  const status = statusOf(row.status)
  const amounts = budgets(row)
  const id = row.job_number ?? row.reference ?? row.id.slice(0, 8)
  const job: Job = {
    id,
    uuid: row.id,
    reference: row.reference ?? row.job_number ?? id,
    name: row.display_name ?? row.title ?? row.label,
    customer: row.customer ?? 'Unknown customer',
    address: (row as JobDetailRow).address ?? addressOf([(row as JobDetailRow).line1, (row as JobDetailRow).city]),
    status,
    statusNote:
      status === 'In progress'
        ? row.start_at
          ? `in progress since ${dayLabel(row.start_at)}`
          : 'in progress'
        : status === 'Scheduled'
          ? row.start_at
            ? `starts ${dayLabel(row.start_at)}`
            : 'scheduled'
          : row.completed_at
            ? `closed ${dayLabel(row.completed_at)}`
            : 'closed',
    visitsNote: base?.visitsNote ?? (status === 'Closed' ? 'closed' : 'visits from Jobber'),
    estimate: amounts.estimate,
    materialBudget: amounts.materialBudget,
    labourBudget: amounts.labourBudget,
    knownMaterial: Number(row.known_material_cents ?? 0) / 100,
    knownLabour: Number(row.known_labour_cents ?? 0) / 100,
    proposed: Number(row.proposed_cents ?? 0) / 100,
    schedulePct: amounts.schedulePct,
    crewOnSite: [],
    asOf: timeLabel(new Date().toISOString()),
    jobberId: row.job_number ? `Jobber #${row.job_number}` : 'Jobber',
    flags: [],
    estimateLines: [],
    costs: [],
    timeline: [],
  }
  job.flags = flagsFor(row, job)
  return job
}

function materialCosts(detail: JobDetailResponse): CostRow[] {
  return detail.allocations.map((row) => ({
    id: row.cost_record_id,
    vendor: row.vendor_name_raw ?? row.description ?? 'Unknown vendor',
    amount: Number(row.amount_cents) / 100,
    dayLabel: dayLabel(row.incurred_on),
    source: costSource(row.source),
    category: 'material',
    ...(row.source_external_id ? { ref: row.source_external_id } : {}),
    ...(row.has_receipt ? { receipt: true } : {}),
  }))
}

function labourCosts(detail: JobDetailResponse): CostRow[] {
  const grouped = new Map<string, CostRow>()
  for (const row of detail.timeEntries) {
    const amount =
      (Number(row.minutes) * Number(row.loaded_rate_cents ?? row.bill_rate_cents ?? 0)) / 60 / 100
    const key = `${row.worker ?? 'crew'}-${row.work_date}`
    const current = grouped.get(key)
    if (current) {
      current.amount += amount
      continue
    }
    grouped.set(key, {
      id: `labour-${key}`,
      vendor: `Timesheets · ${row.worker ?? 'crew'}`,
      amount,
      dayLabel: dayLabel(row.work_date),
      source: 'jobber',
      category: 'labour',
    })
  }
  return [...grouped.values()]
}

function timelineFor(detail: JobDetailResponse): TimelineEvent[] {
  const events: TimelineEvent[] = []
  for (const row of detail.allocations) {
    events.push({
      id: `cost-${row.cost_record_id}`,
      source: costSource(row.source) === 'qbo' ? 'qbo' : 'jobber',
      label: `${row.status === 'matched' ? 'Purchase' : 'Cost'} ${usd(Number(row.amount_cents) / 100)} · ${
        row.vendor_name_raw ?? 'Unknown vendor'
      }`,
      ...(row.source_external_id ? { detail: `${row.source_external_id} · ${row.status}` } : {}),
      minutesAgo: minutesAgo(row.incurred_on),
    })
  }
  for (const row of detail.timeEntries) {
    events.push({
      id: `time-${row.id}`,
      source: 'jobber',
      label: `Labour ${row.minutes} min${row.worker ? ` · ${row.worker}` : ''}`,
      detail: dayLabel(row.work_date),
      minutesAgo: minutesAgo(row.work_date),
    })
  }
  for (const visit of detail.visits) {
    events.push({
      id: `visit-${visit.id}`,
      source: 'jobber',
      label: visit.end_at ? 'Visit closed' : 'Crew clocked in',
      detail: visit.crew.map((member) => member.name).join(', ') || (visit.status ?? 'visit'),
      minutesAgo: minutesAgo(visit.start_at),
    })
  }
  return events.sort((a, b) => a.minutesAgo - b.minutesAgo).slice(0, 30)
}

function estimateLinesFor(detail: JobDetailResponse): EstimateLine[] {
  return detail.estimateLines.map((line) => ({
    id: line.id,
    kind: line.line_type,
    description: line.description ?? (line.line_type === 'labour' ? 'Labour' : line.line_type === 'material' ? 'Material' : 'Line item'),
    quantity: line.quantity ? Number(line.quantity) : null,
    unitCost: line.unit_cost_cents == null ? null : Number(line.unit_cost_cents) / 100,
    total: Number(line.total_cents) / 100,
  }))
}

export function toJobDetail(detail: JobDetailResponse): Job {
  const job = toJob(detail.job)
  return {
    ...job,
    address: addressOf([detail.job.line1, detail.job.city, detail.job.region]),
    visitsNote: detail.schedule.visitsNote || job.visitsNote,
    schedulePct: detail.schedule.schedulePct ?? job.schedulePct,
    crewOnSite: detail.crewOnSite.map((member) => ({
      workerId: member.workerId,
      minutes: member.minutes,
      since: timeLabel(member.since),
    })),
    estimateLines: estimateLinesFor(detail),
    costs: [...materialCosts(detail), ...labourCosts(detail)],
    timeline: timelineFor(detail),
  }
}
