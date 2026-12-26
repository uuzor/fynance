import { usd, type Thread, type ThreadMessage } from '@/lib/data'
import { attachmentUrl } from '@/lib/api'
import type { ThreadDto, ThreadMessageDto } from '@/lib/api-types'
import { dayLabel, timeLabel, type JobIndex } from './common'

function mediaUrl(url: string): string | null {
  if (!url) return null
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(url)) {
    return attachmentUrl(url)
  }
  return url
}

function parseMessage(message: ThreadMessageDto, index: JobIndex): ThreadMessage | null {
  const cost = message.cost
  if (!cost) return null
  const amount = usd(cost.amountCents / 100)
  const reference = cost.jobNumber ?? cost.jobLabel ?? 'No job yet'
  const jobId = index.idFor(cost.jobId) ?? undefined
  const matched = cost.status === 'matched'
  return {
    id: `${message.id}-parse`,
    from: 'system',
    timeLabel: timeLabel(message.at),
    parse: {
      read: `${amount} · ${cost.vendor ?? 'vendor unread'} · ${dayLabel(cost.incurredOn)}`,
      job: {
        label: `${reference}${cost.jobLabel ? ` · ${cost.jobLabel}` : ''}`,
        ...(jobId ? { jobId } : {}),
        dots: matched ? 3 : cost.jobId ? 2 : 1,
      },
      outcome: matched
        ? 'matched · counted on the job'
        : cost.jobId
          ? 'cost_record created · needs the office'
          : 'cost_record created · needs a job',
      tone: matched ? 'ok' : cost.jobId ? 'wait' : 'info',
    },
  }
}

function toMessage(message: ThreadMessageDto, index: JobIndex): ThreadMessage[] {
  const image = message.media.find((entry) => entry.contentType.startsWith('image/'))
  const voice = message.text?.match(/\d+:\d{2}/)?.[0]
  const base: ThreadMessage = {
    id: message.id,
    from: message.from,
    timeLabel: timeLabel(message.at),
    ...(message.text ? { text: message.text } : {}),
    ...(image
      ? {
          image: mediaUrl(image.url) ?? undefined,
          imageAlt: 'Receipt attachment',
        }
      : {}),
    ...(voice ? { voice: { duration: voice } } : {}),
  }
  const parse = parseMessage(message, index)
  return parse ? [base, parse] : [base]
}

export function toThread(row: ThreadDto, index: JobIndex): Thread {
  const messages = row.messages.flatMap((message) => toMessage(message, index))
  const latestCost = [...row.messages].reverse().find((message) => message.cost)?.cost
  const sub =
    row.channel === 'unknown'
      ? 'Unknown number · quarantined'
      : latestCost
        ? `${latestCost.jobNumber ?? 'Needs a job'} ${latestCost.jobLabel ?? ''} · ${
            row.channel === 'whatsapp' ? 'WhatsApp' : 'SMS'
          }`.trim()
        : `${row.status === 'needs_reply' ? 'Needs a reply' : 'Conversation'} · ${
            row.channel === 'whatsapp' ? 'WhatsApp' : 'SMS'
          }`
  return {
    id: row.id,
    workerId: row.workerId,
    name: row.name,
    sub,
    channel: row.channel,
    status: row.status,
    timeLabel: timeLabel(row.lastAt),
    preview: row.preview,
    ...(row.amountCents !== null ? { amountLabel: usd(row.amountCents / 100) } : {}),
    windowNote: row.windowNote,
    messages,
  }
}

export function toThreads(rows: ThreadDto[], index: JobIndex): Thread[] {
  return [...rows]
    .sort((a, b) => new Date(b.lastAt).getTime() - new Date(a.lastAt).getTime())
    .map((row) => toThread(row, index))
}
