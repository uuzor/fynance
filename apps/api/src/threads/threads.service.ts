import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ChannelsService } from '../channels/channels.service.js';
import { DbService } from '../db/db.service.js';

export interface ThreadCostDto {
  costRecordId: string;
  amountCents: number;
  vendor: string | null;
  incurredOn: string;
  status: string;
  jobId: string | null;
  jobLabel: string | null;
  jobNumber: string | null;
  attachmentId: string | null;
}

export interface ThreadMessageDto {
  id: string;
  from: 'worker' | 'office';
  at: string;
  text: string | null;
  media: { url: string; contentType: string }[];
  cost: ThreadCostDto | null;
}

export interface ThreadDto {
  id: string;
  workerId: string | null;
  name: string;
  channel: 'sms' | 'whatsapp' | 'unknown';
  status: 'done' | 'waiting' | 'needs_reply' | 'quarantine';
  lastAt: string;
  preview: string;
  amountCents: number | null;
  windowNote: string;
  messages: ThreadMessageDto[];
}

interface MessageRow {
  id: string;
  channel: 'sms' | 'whatsapp';
  direction: 'inbound' | 'outbound';
  worker_id: string | null;
  worker_name: string | null;
  from_number: string | null;
  body: string | null;
  media_refs: { url?: string; contentType?: string }[];
  cost_record_id: string | null;
  status: string;
  received_at: string;
  amount_cents: number | null;
  vendor: string | null;
  incurred_on: string | null;
  cost_status: string | null;
  job_id: string | null;
  job_label: string | null;
  job_number: string | null;
  attachment_id: string | null;
  attachment_type: string | null;
}

interface PendingRow {
  worker_id: string;
  state: string;
  expires_at: string;
}

function unknownId(number: string | null): string {
  return `unknown-${(number ?? 'sender').replace(/\D/g, '').slice(-10) || 'sender'}`;
}

function previewOf(body: string | null, mediaCount: number): string {
  const text = body?.trim();
  if (text) return text.length > 72 ? `${text.slice(0, 71)}…` : text;
  return mediaCount > 0 ? 'Photo' : 'No text';
}

@Injectable()
export class ThreadsService {
  constructor(
    private readonly db: DbService,
    private readonly channels: ChannelsService,
  ) {}

  async list(orgId: string): Promise<ThreadDto[]> {
    const threads = await this.load(orgId);
    return threads;
  }

  async get(orgId: string, threadId: string): Promise<ThreadDto> {
    const threads = await this.load(orgId);
    const found = threads.find((thread) => thread.id === threadId);
    if (!found) throw new NotFoundException('thread not found');
    return found;
  }

  async send(orgId: string, threadId: string, body: unknown) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new BadRequestException('body must be an object');
    }
    const input = body as { text?: unknown; template?: unknown };
    if (typeof input.text !== 'string' || !input.text.trim()) {
      throw new BadRequestException('text: is required');
    }
    if (input.template !== undefined && typeof input.template !== 'string') {
      throw new BadRequestException('template: must be text');
    }

    const threads = await this.load(orgId);
    const thread = threads.find((row) => row.id === threadId);
    if (!thread) throw new NotFoundException('thread not found');
    if (!thread.workerId) {
      throw new BadRequestException('unknown senders cannot receive a reply');
    }
    if (thread.channel !== 'sms' && thread.channel !== 'whatsapp') {
      throw new BadRequestException('thread has no usable channel');
    }

    return this.channels.sendToWorker(orgId, thread.workerId, input.text, {
      channel: thread.channel,
      template: input.template ?? null,
    });
  }

  private async load(orgId: string): Promise<ThreadDto[]> {
    return this.db.withOrg(orgId, async (client) => {
      const [messages, pending] = await Promise.all([
        client.query<MessageRow>(
          `select cm.id, cm.channel::text, cm.direction, cm.worker_id,
                  w.display_name as worker_name, cm.from_number, cm.body, cm.media_refs,
                  cm.cost_record_id, cm.status, cm.received_at,
                  cr.amount_cents, cr.vendor_name_raw as vendor, cr.incurred_on,
                  cr.status::text as cost_status,
                  ca.job_id,
                  coalesce(nullif(j.display_name, ''), nullif(j.title, ''), j.job_number,
                           left(j.id::text, 8)) as job_label,
                  j.job_number,
                  att.id as attachment_id, att.content_type as attachment_type
             from channel_message cm
             left join worker w on w.id = cm.worker_id
             left join cost_record cr on cr.id = cm.cost_record_id
             left join lateral (
               select job_id from cost_allocation
                where cost_record_id = cr.id order by created_at limit 1
             ) ca on true
             left join job j on j.id = ca.job_id
             left join lateral (
               select id, content_type from attachment
                where cost_record_id = cr.id order by created_at limit 1
             ) att on true
            order by cm.received_at, cm.id`,
        ),
        client.query<PendingRow>(
          `select worker_id, state, expires_at from channel_pending_confirm
            where expires_at > now()`,
        ),
      ]);

      const pendingMap = new Map(pending.rows.map((row) => [row.worker_id, row]));
      const groups = new Map<string, MessageRow[]>();
      for (const message of messages.rows) {
        const key = message.worker_id ?? unknownId(message.from_number);
        const list = groups.get(key) ?? [];
        list.push(message);
        groups.set(key, list);
      }

      return [...groups.entries()].map(([id, rows]) => {
        const last = rows[rows.length - 1];
        const workerId = last.worker_id;
        const question = workerId ? pendingMap.get(workerId) : undefined;
        const lastCost = [...rows].reverse().find((row) => row.cost_record_id) ?? null;
        const channel: ThreadDto['channel'] = workerId ? last.channel : 'unknown';
        const lastInbound = [...rows].reverse().find((row) => row.direction === 'inbound');
        const lastOutbound = [...rows].reverse().find((row) => row.direction === 'outbound');
        const status: ThreadDto['status'] = !workerId
          ? 'quarantine'
          : question
            ? 'waiting'
            : lastCost?.cost_status === 'matched'
              ? 'done'
              : lastInbound && (!lastOutbound || lastInbound.received_at >= lastOutbound.received_at)
                ? 'needs_reply'
                : 'waiting';

        return {
          id,
          workerId,
          name: last.worker_name ?? last.from_number ?? 'Unknown number',
          channel,
          status,
          lastAt: last.received_at,
          preview: previewOf(last.body, last.media_refs?.length ?? 0),
          amountCents: lastCost?.amount_cents === null || lastCost?.amount_cents === undefined
            ? null
            : Number(lastCost.amount_cents),
          windowNote: question
            ? question.state === 'awaiting_amount'
              ? 'Waiting for the receipt total'
              : 'Waiting for the worker to choose a job'
            : channel === 'whatsapp'
              ? 'WhatsApp window open · 24h'
              : channel === 'sms'
                ? 'SMS · opt-in YES on file'
                : 'Held for the office',
          messages: rows.map((row) => ({
            id: row.id,
            from: row.direction === 'inbound' ? 'worker' : 'office',
            at: row.received_at,
            text: row.body,
            media:
              row.attachment_id !== null
                ? [{ url: row.attachment_id, contentType: row.attachment_type ?? 'application/octet-stream' }]
                : (row.media_refs ?? []).map((media) => ({
                    url: media.url ?? '',
                    contentType: media.contentType ?? 'image/png',
                  })),
            cost:
              row.cost_record_id !== null && row.amount_cents !== null
                ? {
                    costRecordId: row.cost_record_id,
                    amountCents: Number(row.amount_cents),
                    vendor: row.vendor,
                    incurredOn: row.incurred_on ?? row.received_at,
                    status: row.cost_status ?? 'unmatched',
                    jobId: row.job_id,
                    jobLabel: row.job_label,
                    jobNumber: row.job_number,
                    attachmentId: row.attachment_id,
                  }
                : null,
          })),
        };
      });
    });
  }
}
