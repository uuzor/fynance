import type { JobNotification } from '@/lib/data'
import type { AlertDto } from '@/lib/api-types'
import { relativeLabel, type JobIndex } from './common'

const KIND: Record<AlertDto['type'], { kind: JobNotification['kind']; label: string }> = {
  margin_deterioration: { kind: 'pace', label: 'Pace' },
  missing_receipt: { kind: 'receipt', label: 'Receipt outstanding' },
  unbilled_extra: { kind: 'extra', label: 'Extra to bill' },
  duplicate: { kind: 'duplicate', label: 'Duplicate' },
  unmatched_expense: { kind: 'no_capture', label: 'No job' },
}

function actionFor(row: AlertDto, jobId: string | null): JobNotification['primary'] {
  if (row.detail.action === 'draft_change_order') {
    return { label: 'Raise change order', href: '/app/today?tab=close-day' }
  }
  if (row.detail.action === 'confirm_duplicate') {
    return { label: 'Review duplicate', href: '/app' }
  }
  if (row.detail.action === 'match_to_job') {
    return { label: 'Match to a job', href: '/app' }
  }
  if (jobId) return { label: 'Open job', href: `/app/jobs/${jobId}` }
  return { label: 'Open workbench', href: '/app' }
}

export function toNotification(row: AlertDto, index: JobIndex): JobNotification {
  const jobId = index.idFor(row.jobId)
  const meta = KIND[row.type]
  return {
    id: row.id,
    kind: meta.kind,
    kindLabel: meta.label,
    jobId: jobId ?? row.jobNumber ?? '',
    title: row.title,
    detail: row.detail.summary ?? row.title,
    evidence: row.detail.evidence ?? [],
    timeLabel: relativeLabel(row.lastSeenAt),
    primary: actionFor(row, jobId),
  }
}
