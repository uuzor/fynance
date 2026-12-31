import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ChannelsService } from '../channels/channels.service.js';
import { toE164 } from '../channels/phone.js';
import { ConvexService } from '../db/convex.service.js';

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
  threadId: string | null;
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
  fallbackReason:
    | 'whatsapp_window_closed'
    | 'whatsapp_disabled'
    | 'sms_disabled'
    | null;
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
    private readonly convex: ConvexService,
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

    const created = await this.convex.mutation<{
      id: string;
      channel: InviteChannel;
      orgName: string;
    }>('workers:createManual', {
      orgId,
      name,
      phone,
      requestedChannel,
    });

    let invite: WorkerInviteDto | null = null;
    let inviteError: string | null = null;
    const inviteText = inviteBody(name, created.orgName);
    try {
      invite = await this.channels.sendToWorker(
        orgId,
        created.id,
        inviteText,
        { channel: created.channel },
      );
    } catch (cause) {
      inviteError =
        cause instanceof Error ? cause.message : 'Invite could not be sent';
    }
    await this.convex
      .mutation('workerInvites:record', {
        orgId,
        workerId: created.id,
        channel: invite?.channel ?? created.channel,
        phone,
        body: inviteText,
        delivery: invite?.delivery ?? 'failed',
        providerMessageId: invite?.id ?? null,
        error: inviteError,
      })
      .catch(() => undefined);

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

    const worker = await this.convex.query<{
      id: string;
      display_name: string;
      phone_e164: string | null;
      org_name: string;
    } | null>('workers:resendTarget', { orgId, workerId });
    if (!worker) throw new NotFoundException('worker not found');
    if (!worker.phone_e164) {
      throw new BadRequestException('worker has no phone number');
    }

    const inviteText = inviteBody(worker.display_name, worker.org_name);
    const response = await this.channels.sendToWorker(
      orgId,
      worker.id,
      inviteText,
      requested ? { channel: requested } : {},
    );
    await this.convex
      .mutation('workerInvites:record', {
        orgId,
        workerId: worker.id,
        channel: response.channel,
        phone: worker.phone_e164,
        body: inviteText,
        delivery: response.delivery,
        providerMessageId: response.id,
        error: response.error,
      })
      .catch(() => undefined);
    return {
      id: response.id,
      workerId: response.workerId,
      channel: response.channel,
      delivery: response.delivery,
      fallbackReason: response.fallbackReason,
      body: response.body,
      at: response.at,
      error: response.error,
    };
  }

  async list(orgId: string): Promise<WorkerDto[]> {
    return await this.convex.query<WorkerDto[]>('workers:list', { orgId });
  }
}
