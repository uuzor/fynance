import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ChannelsService } from '../channels/channels.service.js';
import { toE164 } from '../channels/phone.js';
import { DbService } from '../db/db.service.js';
import { markOnboardingStepCompleted } from '../onboarding/step-state.js';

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
  preferred_channel: 'sms' | 'whatsapp' | null;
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

export type InviteChannel = 'sms' | 'whatsapp';

function hasControlChars(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface InviteWorkerInput {
  name?: unknown;
  phone?: unknown;
  channel?: unknown;
}

export interface WorkerInviteDto {
  id: string;
  workerId: string;
  channel: InviteChannel;
  delivery: 'sent' | 'logged' | 'failed';
  body: string;
  at: string;
  error: string | null;
}

export interface InviteWorkerResult {
  worker: {
    id: string;
    name: string;
    phone: string;
    channel: InviteChannel;
    status: 'invited';
  };
  invite: WorkerInviteDto | null;
  inviteError: string | null;
}

function parseChannel(value: unknown, field = 'channel'): InviteChannel {
  if (value === 'sms' || value === 'whatsapp') return value;
  throw new BadRequestException(`${field} must be sms or whatsapp`);
}

function inviteBody(name: string, orgName: string): string {
  const first = name.split(/\s+/)[0] || name;
  return `Hi ${first}, ${orgName} added you to JobOS to send receipts and job costs. Reply YES to opt in. Reply STOP to opt out.`;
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
  constructor(
    private readonly db: DbService,
    private readonly channels: ChannelsService,
  ) {}

  /**
   * Add a field worker manually and send their opt-in invite. The worker is
   * committed first; a delivery problem is reported on the invite instead of
   * rolling the person back and making the office retype them.
   */
  async invite(orgId: string, body: InviteWorkerInput | undefined): Promise<InviteWorkerResult> {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new BadRequestException('body must be an object');
    }
    if (typeof body.name !== 'string') {
      throw new BadRequestException('name is required');
    }
    const name = body.name.trim();
    if (!name) throw new BadRequestException('name is required');
    if (name.length > 120) {
      throw new BadRequestException('name must be 120 characters or fewer');
    }
    if (hasControlChars(name)) {
      throw new BadRequestException('name contains invalid characters');
    }
    if (typeof body.phone !== 'string' || !body.phone.trim()) {
      throw new BadRequestException('phone is required');
    }
    const phone = toE164(body.phone);
    if (!phone) {
      throw new BadRequestException('phone must be a valid phone number');
    }
    const requestedChannel =
      body.channel === undefined || body.channel === null || body.channel === ''
        ? null
        : parseChannel(body.channel);

    try {
      const created = await this.db.withOrg(orgId, async (client) => {
        const existing = await client.query<{ id: string }>(
          `select id from worker where phone_e164 = $1`,
          [phone],
        );
        if (existing.rows[0]) {
          throw new ConflictException('A worker with this phone number already exists');
        }

        const context = await client.query<{
          org_name: string;
          default_channel: string;
          sms_enabled: boolean;
          whatsapp_enabled: boolean;
        }>(
          `select o.name as org_name,
                  coalesce(s.default_channel::text, 'sms') as default_channel,
                  coalesce(s.sms_enabled, true) as sms_enabled,
                  coalesce(s.whatsapp_enabled, true) as whatsapp_enabled
             from org o
             left join org_settings s on s.org_id = o.id
            where o.id = $1`,
          [orgId],
        );
        const settings = context.rows[0] ?? {
          org_name: '',
          default_channel: 'sms',
          sms_enabled: true,
          whatsapp_enabled: true,
        };
        let channel: InviteChannel =
          requestedChannel ??
          (settings.default_channel === 'whatsapp' ? 'whatsapp' : 'sms');
        if (channel === 'sms' && !settings.sms_enabled && settings.whatsapp_enabled) {
          channel = 'whatsapp';
        }
        if (
          channel === 'whatsapp' &&
          !settings.whatsapp_enabled &&
          settings.sms_enabled
        ) {
          channel = 'sms';
        }

        const inserted = await client.query<{ id: string }>(
          `insert into worker
             (org_id, source_provider, source_external_id, display_name, phone_e164,
              preferred_channel)
           values ($1, 'manual', $2, $3, $4, $5::channel_kind)
           returning id`,
          [orgId, `manual:${randomUUID()}`, name, phone, channel],
        );
        const id = inserted.rows[0]?.id;
        if (!id) throw new Error('worker insert returned no id');
        await markOnboardingStepCompleted(client, orgId, 'team');
        return { id, channel, orgName: settings.org_name };
      });

      let invite: WorkerInviteDto | null = null;
      let inviteError: string | null = null;
      try {
        invite = await this.channels.sendToWorker(
          orgId,
          created.id,
          inviteBody(name, created.orgName),
          { channel: created.channel },
        );
      } catch (cause) {
        inviteError =
          cause instanceof Error ? cause.message : 'Invite could not be sent';
      }

      return {
        worker: {
          id: created.id,
          name,
          phone,
          channel: invite?.channel ?? created.channel,
          status: 'invited',
        },
        invite,
        inviteError,
      };
    } catch (error) {
      if (
        error instanceof ConflictException ||
        (typeof error === 'object' &&
          error !== null &&
          'code' in error &&
          (error as { code?: unknown }).code === '23505')
      ) {
        throw new ConflictException('A worker with this phone number already exists');
      }
      throw error;
    }
  }

  /** Send (or resend) an opt-in invite to an existing worker. */
  async resendInvite(
    orgId: string,
    workerId: string,
    channelInput?: unknown,
  ): Promise<WorkerInviteDto> {
    if (!UUID.test(workerId)) throw new NotFoundException('worker not found');
    const requested =
      channelInput === undefined || channelInput === null || channelInput === ''
        ? null
        : parseChannel(channelInput);

    const worker = await this.db.withOrg(orgId, async (client) => {
      const result = await client.query<{
        id: string;
        display_name: string;
        phone_e164: string | null;
        org_name: string;
      }>(
        `select w.id, w.display_name, w.phone_e164, o.name as org_name
           from worker w
           join org o on o.id = w.org_id
          where w.id = $1`,
        [workerId],
      );
      return result.rows[0] ?? null;
    });
    if (!worker) throw new NotFoundException('worker not found');
    if (!worker.phone_e164) {
      throw new BadRequestException('worker has no phone number');
    }

    const response = await this.channels.sendToWorker(
      orgId,
      worker.id,
      inviteBody(worker.display_name, worker.org_name),
      requested ? { channel: requested } : {},
    );
    return {
      id: response.id,
      workerId: response.workerId,
      channel: response.channel,
      delivery: response.delivery,
      body: response.body,
      at: response.at,
      error: response.error,
    };
  }

  async list(orgId: string): Promise<WorkerDto[]> {
    return this.db.withOrg(orgId, async (client) => {
      const [workers, captures, sites, pending, settings] = await Promise.all([
        client.query<WorkerRow>(
          `select w.id, w.display_name, w.phone_e164, w.is_active,
                  (select cm.channel::text from channel_message cm
                    where cm.worker_id = w.id order by cm.received_at desc limit 1) as last_channel,
                  case when w.source_provider = 'manual' then w.preferred_channel::text end
                    as preferred_channel,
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
          channel: row.last_channel ?? row.preferred_channel ?? fallbackChannel,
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
