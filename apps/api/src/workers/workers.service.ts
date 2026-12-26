import { Injectable } from '@nestjs/common';
import { DbService } from '../db/db.service.js';

export interface WorkerDto {
  id: string;
  name: string;
  initials: string;
  role: string;
  channel: 'sms' | 'whatsapp';
  phone: string | null;
  status: 'connected' | 'invited' | 'opened' | 'failed' | 'opted_out';
  statusLabel: string;
  active: boolean;
  firstCaptureAt: string | null;
  todayCaptures: number;
  lastCapture: { at: string; summary: string } | null;
  onJob: { jobId: string; label: string; reference: string | null; since: string; minutes: number } | null;
  openQuestion: { text: string; askedAt: string } | null;
  reminderNote: string | null;
}

interface WorkerRow {
  id: string;
  display_name: string;
  phone_e164: string | null;
  is_active: boolean;
  last_channel: 'sms' | 'whatsapp' | null;
  opted_out: boolean;
  connected: boolean;
  first_capture_at: string | null;
  today_captures: string;
}

interface CaptureRow {
  worker_id: string;
  received_at: string;
  amount_cents: number;
  vendor: string | null;
  job_label: string | null;
  job_number: string | null;
}

interface SiteRow {
  worker_id: string;
  job_id: string;
  label: string;
  reference: string | null;
  start_at: string;
  minutes: number | null;
}

interface PendingRow {
  worker_id: string;
  state: string;
  created_at: string;
  amount_cents: number;
  vendor: string | null;
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('');
}

@Injectable()
export class WorkersService {
  constructor(private readonly db: DbService) {}

  async list(orgId: string): Promise<WorkerDto[]> {
    return this.db.withOrg(orgId, async (client) => {
      const [workers, captures, sites, pending, settings] = await Promise.all([
        client.query<WorkerRow>(
          `select w.id, w.display_name, w.phone_e164, w.is_active,
                  (select cm.channel::text from channel_message cm
                    where cm.worker_id = w.id order by cm.received_at desc limit 1) as last_channel,
                  exists(select 1 from channel_message cm
                          where cm.worker_id = w.id
                            and (cm.status = 'rejected' or upper(coalesce(cm.body, '')) = 'STOP')
                        ) as opted_out,
                  exists(select 1 from channel_message cm
                          where cm.worker_id = w.id and cm.direction = 'inbound'
                            and cm.status = 'processed') as connected,
                  (select min(cm.received_at) from channel_message cm
                    where cm.worker_id = w.id and cm.direction = 'inbound'
                      and cm.cost_record_id is not null) as first_capture_at,
                  (select count(*) from channel_message cm
                    where cm.worker_id = w.id and cm.direction = 'inbound'
                      and cm.cost_record_id is not null
                      and cm.received_at::date = current_date) as today_captures
             from worker w
            order by w.is_active desc, w.display_name`,
        ),
        client.query<CaptureRow>(
          `select distinct on (cm.worker_id)
                  cm.worker_id, cm.received_at, cr.amount_cents, cr.vendor_name_raw as vendor,
                  coalesce(nullif(j.display_name, ''), nullif(j.title, ''), j.job_number,
                           left(j.id::text, 8)) as job_label,
                  j.job_number
             from channel_message cm
             join cost_record cr on cr.id = cm.cost_record_id
             left join lateral (
               select job_id from cost_allocation
                where cost_record_id = cr.id order by created_at limit 1
             ) ca on true
             left join job j on j.id = ca.job_id
            where cm.direction = 'inbound' and cm.cost_record_id is not null
            order by cm.worker_id, cm.received_at desc`,
        ),
        client.query<SiteRow>(
          `select distinct on (va.worker_id)
                  va.worker_id, j.id as job_id,
                  coalesce(nullif(j.display_name, ''), nullif(j.title, ''), j.job_number,
                           left(j.id::text, 8)) as label,
                  j.reference, v.start_at,
                  (select minutes from job_worker_day jwd
                    where jwd.worker_id = va.worker_id and jwd.job_id = j.id
                      and jwd.work_date = current_date limit 1) as minutes
             from visit_assignment va
             join job_visit v on v.id = va.visit_id
             join job j on j.id = v.job_id
            where v.end_at is null
            order by va.worker_id, v.start_at desc`,
        ),
        client.query<PendingRow>(
          `select p.worker_id, p.state, p.created_at, cr.amount_cents,
                  cr.vendor_name_raw as vendor
             from channel_pending_confirm p
             join cost_record cr on cr.id = p.cost_record_id
            where p.expires_at > now()`,
        ),
        client.query<{ default_channel: 'sms' | 'whatsapp' }>(
          `select default_channel::text from org_settings where org_id = $1`,
          [orgId],
        ),
      ]);

      const captureMap = new Map(captures.rows.map((row) => [row.worker_id, row]));
      const siteMap = new Map(sites.rows.map((row) => [row.worker_id, row]));
      const pendingMap = new Map(pending.rows.map((row) => [row.worker_id, row]));
      const fallbackChannel = settings.rows[0]?.default_channel ?? 'sms';

      return workers.rows.map((row) => {
        const capture = captureMap.get(row.id);
        const site = siteMap.get(row.id);
        const question = pendingMap.get(row.id);
        const status: WorkerDto['status'] =
          row.opted_out || !row.is_active ? 'opted_out' : row.connected || question ? 'connected' : 'invited';
        const statusLabel =
          status === 'connected' ? 'Connected' : status === 'opted_out' ? 'Opted out' : 'Invited';
        const questionText = question
          ? question.state === 'awaiting_amount'
            ? 'What was the total on the receipt?'
            : `Which job was the $${(question.amount_cents / 100).toFixed(2)} ${question.vendor ?? 'purchase'} for?`
          : null;

        return {
          id: row.id,
          name: row.display_name,
          initials: initials(row.display_name),
          role: 'Crew',
          channel: row.last_channel ?? fallbackChannel,
          phone: row.phone_e164,
          status,
          statusLabel,
          active: row.is_active,
          firstCaptureAt: row.first_capture_at,
          todayCaptures: Number(row.today_captures),
          lastCapture: capture
            ? {
                at: capture.received_at,
                summary: `${capture.vendor ?? 'Receipt'} · $${(capture.amount_cents / 100).toFixed(2)} · ${
                  capture.job_label ?? 'needs a job'
                }`,
              }
            : null,
          onJob: site
            ? {
                jobId: site.job_id,
                label: site.label,
                reference: site.reference,
                since: site.start_at,
                minutes: Number(site.minutes ?? 0),
              }
            : null,
          openQuestion: question && questionText ? { text: questionText, askedAt: question.created_at } : null,
          reminderNote: row.opted_out
            ? 'Replied STOP — invite via WhatsApp instead'
            : status === 'invited'
              ? 'Invite not answered'
              : null,
        };
      });
    });
  }
}
