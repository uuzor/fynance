import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { AlertsService } from '../alerts/alerts.service.js';
import { DbService } from '../db/db.service.js';
import { resolveActorId } from '../tenancy/actor.js';
import {
  RECEIPT_EXTRACTOR,
  type ReceiptExtractor,
} from '../extraction/receipt-extractor.js';
import { DuplicatesService } from '../matching/duplicates.service.js';
import {
  MatchingService,
  type ProposedJob,
} from '../matching/matching.service.js';
import { parseAmount, vendorHint } from './amount.js';
import { AttachmentStore } from './attachment-store.js';
import { parseConfirmReply } from './confirm.js';
import {
  composeConfirmed,
  composeNeedAmount,
  composeQuestion,
  composeRejected,
  composeUnknownSender,
  composeVoiceUnsupported,
} from './message-composer.js';
import type {
  ChannelKind,
  InboundMessage,
  MessageChannel,
} from './message-channel.js';
import { toE164 } from './phone.js';
import { TwilioSmsChannel } from './twilio-sms.channel.js';
import { WhatsAppChannel } from './whatsapp.channel.js';

interface WorkerContext {
  workerId: string;
  orgId: string;
  displayName: string;
}

interface PendingRow {
  id: string;
  cost_record_id: string;
  state: 'awaiting_amount' | 'awaiting_job';
  candidates: ProposedJob[];
  phone: string;
  channel: ChannelKind;
}

interface CostRow {
  id: string;
  amount_cents: string;
  currency: string;
  vendor_name_raw: string | null;
}

interface RouteResult {
  reply: string;
  costRecordId?: string;
}

const today = () => new Date().toISOString().slice(0, 10);

@Injectable()
export class ChannelsService {
  private readonly logger = new Logger(ChannelsService.name);

  constructor(
    private readonly db: DbService,
    private readonly twilio: TwilioSmsChannel,
    private readonly whatsapp: WhatsAppChannel,
    private readonly matching: MatchingService,
    private readonly duplicates: DuplicatesService,
    private readonly store: AttachmentStore,
    @Inject(RECEIPT_EXTRACTOR) private readonly extractor: ReceiptExtractor,
    @Optional() private readonly alerts?: AlertsService,
  ) {}

  channelFor(kind: ChannelKind): MessageChannel {
    return kind === 'sms' ? this.twilio : this.whatsapp;
  }

  /**
   * Office-to-worker message. The outbound row is written before delivery, so a
   * provider outage still leaves the thread and the audit trail intact. When a
   * channel is not configured the message is logged without a network call.
   */
  async sendToWorker(
    orgId: string,
    workerId: string,
    rawBody: string,
    options: {
      channel?: ChannelKind;
      costRecordId?: string | null;
      template?: string | null;
    } = {},
  ) {
    const body = rawBody.trim();
    if (!body) throw new BadRequestException('body: is required');
    if (body.length > 1000)
      throw new BadRequestException('body: must be 1000 characters or fewer');

    const context = await this.db.withOrg(orgId, async (client) => {
      const worker = await client.query<{
        phone_e164: string | null;
        default_channel: string;
        sms_enabled: boolean;
        whatsapp_enabled: boolean;
        pending_channel: string | null;
      }>(
        `select w.phone_e164,
                coalesce(s.default_channel::text, 'sms') as default_channel,
                coalesce(s.sms_enabled, true) as sms_enabled,
                coalesce(s.whatsapp_enabled, true) as whatsapp_enabled,
                (select p.channel::text from channel_pending_confirm p
                  where p.worker_id = w.id and p.expires_at > now()
                  order by p.created_at desc, p.id desc limit 1) as pending_channel
           from worker w
           left join org_settings s on s.org_id = w.org_id
          where w.id = $1`,
        [workerId],
      );
      if (worker.rowCount === 0)
        throw new NotFoundException('worker not found');
      return worker.rows[0];
    });

    if (!context.phone_e164)
      throw new BadRequestException('worker has no phone number');

    let channel: ChannelKind =
      options.channel ??
      (context.pending_channel === 'whatsapp' ||
      context.pending_channel === 'sms'
        ? context.pending_channel
        : context.default_channel === 'whatsapp'
          ? 'whatsapp'
          : 'sms');
    if (channel === 'sms' && !context.sms_enabled) channel = 'whatsapp';
    if (channel === 'whatsapp' && !context.whatsapp_enabled) channel = 'sms';
    if (channel === 'sms' && !context.sms_enabled) {
      throw new BadRequestException(
        'no enabled channel is available for this worker',
      );
    }
    if (channel === 'whatsapp' && !context.whatsapp_enabled) {
      throw new BadRequestException(
        'no enabled channel is available for this worker',
      );
    }

    const inserted = await this.db.withOrg(orgId, async (client) => {
      const message = await client.query<{ id: string; received_at: string }>(
        `insert into channel_message
           (org_id, channel, direction, worker_id, from_number, to_number, body,
            media_count, media_refs, cost_record_id, payload, status)
         values ($1, $2::channel_kind, 'outbound', $3, null, $4, $5, 0, '[]'::jsonb, $6,
                 $7::jsonb, 'processed')
         returning id, received_at`,
        [
          orgId,
          channel,
          workerId,
          context.phone_e164,
          body,
          options.costRecordId ?? null,
          JSON.stringify({
            template: options.template ?? null,
            costRecordId: options.costRecordId ?? null,
          }),
        ],
      );
      return message.rows[0];
    });

    let delivery: 'sent' | 'logged' | 'failed' = 'logged';
    let error: string | null = null;
    try {
      const adapter = this.channelFor(channel) as MessageChannel & {
        configured?: boolean;
      };
      if (adapter.configured === false) {
        this.logger.warn(
          `${channel} is not configured; message ${inserted.id} was logged only`,
        );
      } else {
        await adapter.reply({ to: context.phone_e164, body });
        delivery = 'sent';
      }
    } catch (cause) {
      delivery = 'failed';
      error = (cause as Error).message;
      this.logger.error(
        `outbound ${channel} message ${inserted.id} failed: ${error}`,
      );
    }

    if (delivery === 'failed') {
      await this.db.withOrg(orgId, async (client) => {
        await client.query(
          `update channel_message set status = 'failed', error = $2 where id = $1`,
          [inserted.id, error],
        );
      });
    }

    await this.db.withOrg(orgId, async (client) => {
      const actorId = await resolveActorId(client, orgId);
      await client.query(
        `insert into audit_log
           (org_id, actor_type, actor_id, action, entity_type, entity_id, before, after)
         values ($1, 'user', $2, 'thread.message', 'worker', $3, null, $4::jsonb)`,
        [
          orgId,
          actorId,
          workerId,
          JSON.stringify({
            messageId: inserted.id,
            channel,
            delivery,
            body,
            template: options.template ?? null,
            costRecordId: options.costRecordId ?? null,
            error,
          }),
        ],
      );
    });

    return {
      id: inserted.id,
      workerId,
      channel,
      delivery,
      body,
      at: inserted.received_at,
      error,
    };
  }

  /**
   * Entry point for both channels. The inbound message is persisted before any
   * work happens, so a provider retry cannot create a second cost record.
   */
  async handleInbound(message: InboundMessage): Promise<void> {
    const channel = this.channelFor(message.channel);
    const phone = toE164(message.from);
    if (!phone) {
      this.logger.warn(`ignoring message with unusable sender ${message.from}`);
      return;
    }

    const worker = await this.resolveWorker(phone);
    if (!worker) {
      await this.send(channel, phone, composeUnknownSender());
      return;
    }

    if (!(await this.recordInbound(message, phone, worker))) {
      this.logger.log(
        `duplicate ${message.channel} message ${message.externalId}`,
      );
      return;
    }

    let result: RouteResult;
    try {
      result = await this.route(worker, message, phone);
    } catch (error) {
      const detail = (error as Error).message;
      this.logger.error(
        `failed to handle ${message.channel} message: ${detail}`,
      );
      await this.markMessage(worker.orgId, message, 'failed', detail);
      result = {
        reply:
          'Something went wrong on my side. The office can add this one manually.',
      };
    }

    await this.markMessage(
      worker.orgId,
      message,
      'processed',
      null,
      result.costRecordId ?? null,
    );
    await this.send(channel, phone, result.reply);
  }

  private async route(
    worker: WorkerContext,
    message: InboundMessage,
    phone: string,
  ): Promise<RouteResult> {
    const text = message.body.trim();
    const pending = await this.pendingFor(worker.orgId, message.channel, phone);

    if (pending?.state === 'awaiting_amount') {
      const parsed = parseAmount(text);
      if (parsed) {
        return this.completeAmount(
          worker,
          pending,
          parsed.cents,
          parsed.remainder,
        );
      }
    }

    if (
      pending?.state === 'awaiting_job' &&
      text &&
      message.media.length === 0
    ) {
      const reply = parseConfirmReply(text, pending.candidates.length);
      if (reply.kind === 'accept') {
        return { reply: await this.confirm(worker, pending, reply.index) };
      }
      if (reply.kind === 'reject') {
        return { reply: await this.reject(worker, pending) };
      }
    }

    if (message.media.length > 0) {
      return this.handleMedia(worker, message, phone);
    }

    const parsed = parseAmount(text);
    if (parsed) {
      return this.createFromText(
        worker,
        message,
        parsed.cents,
        parsed.remainder,
        phone,
      );
    }

    return {
      reply:
        'Send a receipt photo, or the amount and vendor as text. Example: "480 home depot".',
    };
  }

  private async handleMedia(
    worker: WorkerContext,
    message: InboundMessage,
    phone: string,
  ): Promise<RouteResult> {
    const media = message.media[0];
    if (media.contentType?.startsWith('audio/')) {
      return { reply: composeVoiceUnsupported() };
    }

    const channel = this.channelFor(message.channel);
    const fetched = await channel.fetchMedia(media.ref);
    const stored = await this.store.put(fetched.bytes, fetched.contentType);
    const extraction = await this.extractor.extract({
      bytes: fetched.bytes,
      contentType: fetched.contentType,
    });

    const amountCents = extraction?.totalCents ?? 0;
    const costRecordId = await this.createCostRecord(worker, {
      amountCents,
      vendor: extraction?.vendorName ?? null,
      description: 'Receipt photo',
      incurredOn: extraction?.incurredOn ?? today(),
      ingestKey: `capture:sha256:${stored.sha256}`,
    });

    await this.db.withOrg(worker.orgId, async (client) => {
      await client.query(
        `insert into attachment
           (org_id, cost_record_id, source, storage_key, content_type, size_bytes, sha256,
            extraction_status, extracted, extraction_model, extracted_at)
         values ($1, $2, 'capture', $3, $4, $5, $6, $7, $8, $9, $10)
         on conflict (org_id, sha256) do update
           set cost_record_id = coalesce(attachment.cost_record_id, excluded.cost_record_id)`,
        [
          worker.orgId,
          costRecordId,
          stored.storageKey,
          stored.contentType,
          stored.sizeBytes,
          stored.sha256,
          extraction ? 'extracted' : 'uploaded',
          extraction ? JSON.stringify(extraction) : null,
          extraction?.model ?? null,
          extraction ? new Date() : null,
        ],
      );
    });

    if (amountCents === 0) {
      await this.savePending(
        worker,
        message.channel,
        phone,
        costRecordId,
        'awaiting_amount',
        [],
      );
      return { reply: composeNeedAmount(), costRecordId };
    }

    return {
      reply: await this.proposeAndAsk(
        worker,
        costRecordId,
        message.channel,
        phone,
      ),
      costRecordId,
    };
  }

  private async createFromText(
    worker: WorkerContext,
    message: InboundMessage,
    amountCents: number,
    remainder: string,
    phone: string,
  ): Promise<RouteResult> {
    const costRecordId = await this.createCostRecord(worker, {
      amountCents,
      vendor: vendorHint(remainder),
      description: message.body.slice(0, 200),
      incurredOn: today(),
      ingestKey: `capture:text:${message.externalId}`,
    });

    return {
      reply: await this.proposeAndAsk(
        worker,
        costRecordId,
        message.channel,
        phone,
      ),
      costRecordId,
    };
  }

  private async completeAmount(
    worker: WorkerContext,
    pending: PendingRow,
    amountCents: number,
    remainder: string,
  ): Promise<RouteResult> {
    await this.db.withOrg(worker.orgId, async (client) => {
      await client.query(
        `update cost_record
            set amount_cents = $2,
                vendor_name_raw = coalesce($3, vendor_name_raw),
                updated_at = now()
          where id = $1`,
        [pending.cost_record_id, amountCents, vendorHint(remainder)],
      );
      await client.query(`delete from channel_pending_confirm where id = $1`, [
        pending.id,
      ]);
    });

    return {
      reply: await this.proposeAndAsk(
        worker,
        pending.cost_record_id,
        pending.channel,
        pending.phone,
      ),
      costRecordId: pending.cost_record_id,
    };
  }

  private async proposeAndAsk(
    worker: WorkerContext,
    costRecordId: string,
    channelKind: ChannelKind,
    phone: string,
  ): Promise<string> {
    await this.duplicates.detect(worker.orgId, costRecordId);
    const candidates = await this.matching.propose(
      worker.orgId,
      costRecordId,
      worker.workerId,
    );
    await this.evaluateAlerts(worker.orgId);
    const cost = await this.loadCost(worker.orgId, costRecordId);
    if (!cost) return composeRejected();

    const summary = {
      amountCents: Number(cost.amount_cents),
      currency: cost.currency,
      vendor: cost.vendor_name_raw,
    };

    if (candidates.length === 0) {
      await this.clearPending(worker.orgId, channelKind, phone);
      return composeQuestion(summary, []);
    }

    await this.savePending(
      worker,
      channelKind,
      phone,
      costRecordId,
      'awaiting_job',
      candidates,
    );
    return composeQuestion(summary, candidates);
  }

  private async confirm(
    worker: WorkerContext,
    pending: PendingRow,
    index: number,
  ): Promise<string> {
    const chosen = pending.candidates[index];
    if (!chosen) return composeRejected();

    const reply = await this.db.withOrg(worker.orgId, async (client) => {
      const costResult = await client.query<CostRow>(
        `select id, amount_cents, currency, vendor_name_raw from cost_record where id = $1`,
        [pending.cost_record_id],
      );
      const cost = costResult.rows[0];
      if (!cost) return composeRejected();

      const amountCents = Number(cost.amount_cents);
      await client.query(
        `insert into cost_allocation (org_id, cost_record_id, job_id, amount_cents)
         values ($1, $2, $3, $4)
         on conflict (org_id, cost_record_id, job_id) do update
           set amount_cents = excluded.amount_cents`,
        [worker.orgId, pending.cost_record_id, chosen.jobId, amountCents],
      );
      await client.query(
        `insert into match_decision
           (org_id, cost_record_id, action, chosen_job_id, candidate_snapshot, model_version,
            decided_by_type)
         values ($1, $2, 'confirm', $3, $4, $5, 'technician')`,
        [
          worker.orgId,
          pending.cost_record_id,
          chosen.jobId,
          JSON.stringify(pending.candidates),
          'rules-v1',
        ],
      );
      await client.query(`delete from channel_pending_confirm where id = $1`, [
        pending.id,
      ]);

      return composeConfirmed(
        { amountCents, currency: cost.currency, vendor: cost.vendor_name_raw },
        chosen.title,
      );
    });
    await this.evaluateAlerts(worker.orgId);
    return reply;
  }

  private async reject(
    worker: WorkerContext,
    pending: PendingRow,
  ): Promise<string> {
    await this.db.withOrg(worker.orgId, async (client) => {
      await client.query(
        `insert into match_decision
           (org_id, cost_record_id, action, candidate_snapshot, model_version, decided_by_type)
         values ($1, $2, 'reject', $3, 'rules-v1', 'technician')`,
        [
          worker.orgId,
          pending.cost_record_id,
          JSON.stringify(pending.candidates),
        ],
      );
      await client.query(`delete from channel_pending_confirm where id = $1`, [
        pending.id,
      ]);
    });
    await this.evaluateAlerts(worker.orgId);
    return composeRejected();
  }

  private async evaluateAlerts(orgId: string): Promise<void> {
    if (!this.alerts) return;
    try {
      await this.alerts.evaluate(orgId);
    } catch (error) {
      this.logger.warn(`alert evaluation failed: ${(error as Error).message}`);
    }
  }

  private async resolveWorker(phone: string): Promise<WorkerContext | null> {
    const row = await this.db.withChannelLookup(async (client) => {
      const result = await client.query<{
        id: string;
        org_id: string;
        display_name: string;
      }>(
        `select id, org_id, display_name
           from worker
          where phone_e164 = $1 and is_active
          order by id
          limit 1`,
        [phone],
      );
      return result.rows[0] ?? null;
    });
    if (!row) return null;
    return {
      workerId: row.id,
      orgId: row.org_id,
      displayName: row.display_name,
    };
  }

  private async recordInbound(
    message: InboundMessage,
    phone: string,
    worker: WorkerContext,
  ): Promise<boolean> {
    return this.db.withOrg(worker.orgId, async (client) => {
      const inserted = await client.query(
        `insert into channel_message
           (org_id, channel, direction, external_id, worker_id, from_number, to_number, body,
            media_count, media_refs, payload)
         values ($1, $2, 'inbound', $3, $4, $5, $6, $7, $8, $9, $10)
         on conflict (channel, external_id) do nothing
         returning id`,
        [
          worker.orgId,
          message.channel,
          message.externalId,
          worker.workerId,
          phone,
          message.to,
          message.body.slice(0, 2000),
          message.media.length,
          JSON.stringify(message.media),
          JSON.stringify(message.raw),
        ],
      );
      return (inserted.rowCount ?? 0) > 0;
    });
  }

  private async markMessage(
    orgId: string,
    message: InboundMessage,
    status: 'processed' | 'failed',
    error: string | null = null,
    costRecordId: string | null = null,
  ): Promise<void> {
    await this.db.withOrg(orgId, async (client) => {
      await client.query(
        `update channel_message
            set status = $3, error = $4, cost_record_id = coalesce($5, cost_record_id)
          where channel = $1 and external_id = $2`,
        [message.channel, message.externalId, status, error, costRecordId],
      );
    });
  }

  private async pendingFor(
    orgId: string,
    channel: ChannelKind,
    phone: string,
  ): Promise<PendingRow | null> {
    return this.db.withOrg(orgId, async (client) => {
      const result = await client.query<{
        id: string;
        cost_record_id: string;
        state: 'awaiting_amount' | 'awaiting_job';
        candidates: ProposedJob[];
      }>(
        `select id, cost_record_id, state, candidates
           from channel_pending_confirm
          where channel = $1 and phone_e164 = $2 and expires_at > now()`,
        [channel, phone],
      );
      const row = result.rows[0];
      if (!row) return null;
      return { ...row, phone, channel };
    });
  }

  private async savePending(
    worker: WorkerContext,
    channel: ChannelKind,
    phone: string,
    costRecordId: string,
    state: 'awaiting_amount' | 'awaiting_job',
    candidates: ProposedJob[],
  ): Promise<void> {
    await this.db.withOrg(worker.orgId, async (client) => {
      await client.query(
        `insert into channel_pending_confirm
           (org_id, channel, worker_id, phone_e164, cost_record_id, state, candidates)
         values ($1, $2, $3, $4, $5, $6, $7)
         on conflict (channel, phone_e164) do update
           set org_id = excluded.org_id,
               worker_id = excluded.worker_id,
               cost_record_id = excluded.cost_record_id,
               state = excluded.state,
               candidates = excluded.candidates,
               created_at = now(),
               expires_at = now() + interval '2 hours'`,
        [
          worker.orgId,
          channel,
          worker.workerId,
          phone,
          costRecordId,
          state,
          JSON.stringify(candidates),
        ],
      );
    });
  }

  private async clearPending(
    orgId: string,
    channel: ChannelKind,
    phone: string,
  ): Promise<void> {
    if (!phone) return;
    await this.db.withOrg(orgId, async (client) => {
      await client.query(
        `delete from channel_pending_confirm where channel = $1 and phone_e164 = $2`,
        [channel, phone],
      );
    });
  }

  private async loadCost(
    orgId: string,
    costRecordId: string,
  ): Promise<CostRow | null> {
    return this.db.withOrg(orgId, async (client) => {
      const result = await client.query<CostRow>(
        `select id, amount_cents, currency, vendor_name_raw from cost_record where id = $1`,
        [costRecordId],
      );
      return result.rows[0] ?? null;
    });
  }

  private async createCostRecord(
    worker: WorkerContext,
    input: {
      amountCents: number;
      vendor: string | null;
      description: string;
      incurredOn: string;
      ingestKey: string;
    },
  ): Promise<string> {
    return this.db.withOrg(worker.orgId, async (client) => {
      const result = await client.query<{ id: string }>(
        `insert into cost_record
           (org_id, source, cost_type, amount_cents, vendor_name_raw, description, incurred_on,
            ingest_key)
         values ($1, 'capture', 'material', $2, $3, $4, $5, $6)
         on conflict (org_id, ingest_key) do update set updated_at = now()
         returning id`,
        [
          worker.orgId,
          input.amountCents,
          input.vendor,
          input.description,
          input.incurredOn,
          input.ingestKey,
        ],
      );
      return result.rows[0].id;
    });
  }

  private async send(
    channel: MessageChannel,
    to: string,
    body: string,
  ): Promise<void> {
    try {
      await channel.reply({ to, body });
    } catch (error) {
      this.logger.error(`reply failed: ${(error as Error).message}`);
    }
  }
}
