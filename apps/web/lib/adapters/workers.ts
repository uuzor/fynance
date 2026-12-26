import type { Worker } from '@/lib/data'
import type { WorkerDto } from '@/lib/api-types'
import { dayLabel, formatPhone, timeLabel, type JobIndex } from './common'

export function toWorker(row: WorkerDto, index: JobIndex): Worker {
  const jobId = index.idFor(row.onJob?.jobId)
  return {
    id: row.id,
    name: row.name,
    initials: row.initials,
    role: row.role,
    channel: row.channel,
    phone: formatPhone(row.phone),
    status: row.status,
    statusLabel: row.statusLabel,
    ...(row.firstCaptureAt ? { firstCaptureLabel: `First capture ${dayLabel(row.firstCaptureAt)}` } : {}),
    ...(jobId ? { onJobId: jobId } : {}),
    ...(row.onJob
      ? {
          onSiteSince: timeLabel(row.onJob.since),
          onSiteMinutes: row.onJob.minutes,
          onSiteAsOf: timeLabel(new Date().toISOString()),
        }
      : {}),
    todayCaptures: row.todayCaptures,
    ...(row.lastCapture
      ? { lastCapture: `${timeLabel(row.lastCapture.at)} · ${row.lastCapture.summary}` }
      : {}),
    ...(row.openQuestion
      ? { openQuestion: { text: row.openQuestion.text, askedAt: timeLabel(row.openQuestion.askedAt) } }
      : {}),
    ...(row.reminderNote ? { reminderNote: row.reminderNote } : {}),
  }
}
