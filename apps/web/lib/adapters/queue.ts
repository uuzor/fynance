import type { MatchedEntry, QueueItem } from '@/lib/data'
import { attachmentUrl } from '@/lib/api'
import type { MatchedCostDto, ReviewItemDto } from '@/lib/api-types'
import {
  dayLabel,
  isToday,
  sourceKind,
  timeLabel,
  type JobIndex,
} from './common'

function receiptFor(item: ReviewItemDto): string | null {
  const attachment = item.attachments[0]
  if (attachment) return attachmentUrl(attachment.id)
  const media = item.media?.find((entry) => entry.url)
  return media?.url ?? null
}

export function toQueueItem(item: ReviewItemDto, index: JobIndex): QueueItem {
  const source = sourceKind(item.source)
  const receipt = receiptFor(item)
  const sender = item.sender
  const duplicateJob = index.idFor(item.duplicateOf?.jobId)
  return {
    id: item.id,
    kind: item.kind,
    vendor: item.vendor,
    amount: item.amountCents / 100,
    dateLabel: dayLabel(item.incurredOn),
    incurredOn: item.incurredOn.slice(0, 10),
    dayLabel: isToday(item.incurredOn) ? 'Today' : dayLabel(item.incurredOn),
    source,
    status: item.status,
    reason: item.reason,
    arrivalLabel: timeLabel(item.createdAt),
    ...(sender
      ? {
          sender: { workerId: sender.workerId, name: sender.name },
          message: item.message ?? undefined,
          messageCaption: `${sender.name} · ${timeLabel(sender.at)}`,
        }
      : {}),
    receipt,
    ...(receipt
      ? {
          receiptAlt: `${item.vendor} receipt for $${(item.amountCents / 100).toFixed(2)}`,
          receiptNote: `Attachment streamed from the capture vault · ${receipt.split('/').pop() ?? 'receipt'}`,
        }
      : {
          receiptNote:
            item.source === 'qbo' || item.source === 'jobber'
              ? `Imported from ${source === 'qbo' ? 'QuickBooks' : 'Jobber'}. No receipt attached.`
              : 'No readable receipt attached yet.',
        }),
    fields: {
      vendor: item.vendor,
      amount: (item.amountCents / 100).toFixed(2),
      date: dayLabel(item.incurredOn),
    },
    candidates: item.candidates.map((candidate) => ({
      jobId: index.idFor(candidate.jobId) ?? candidate.jobId,
      confidence: candidate.confidence,
      reasons: candidate.reasons,
      ...(candidate.counter ? { counter: candidate.counter } : {}),
    })),
    ...(item.waitingOn
      ? {
          waitingOn: {
            workerId: item.waitingOn.workerId,
            name: item.waitingOn.workerName,
            askedAt: timeLabel(item.waitingOn.askedAt),
            question: item.waitingOn.question,
          },
        }
      : {}),
    ...(item.duplicateOf && duplicateJob
      ? {
          duplicateOf: {
            ref: item.duplicateOf.reference ?? item.duplicateOf.costRecordId.slice(0, 8),
            vendor: item.duplicateOf.vendor,
            amount: item.duplicateOf.amountCents / 100,
            dayLabel: dayLabel(item.duplicateOf.incurredOn),
            jobId: duplicateJob,
          },
        }
      : {}),
    ...(item.sourceExternalId && (item.source === 'qbo' || item.source === 'jobber')
      ? { qbo: { id: item.sourceExternalId, synced: `${timeLabel(item.createdAt)} · imported` } }
      : {}),
    ...(sender ? { threadHref: `/app/chats/${sender.workerId}` } : {}),
  }
}

export function toMatchedEntry(row: MatchedCostDto, index: JobIndex): MatchedEntry {
  const jobId = index.idFor(row.jobId) ?? row.jobId
  const channel = row.source === 'qbo' ? 'qbo' : row.source === 'capture' ? 'both' : 'qbo'
  return {
    id: row.id,
    vendor: row.vendor,
    amount: row.amountCents / 100,
    jobId,
    channel: channel as MatchedEntry['channel'],
    dayLabel: dayLabel(row.incurredOn),
  }
}
