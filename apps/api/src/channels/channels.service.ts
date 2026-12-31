import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { AlertsService } from '../alerts/alerts.service.js';
import { CaptureInterpreter } from '../ai/capture-interpreter.js';
import { JobClassifier } from '../ai/job-classifier.js';
import type { CaptureFacts } from '../ai/ai.types.js';
import { ConvexService } from '../db/convex.service.js';
import { requestActorId } from '../tenancy/actor.js';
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
import { resolveOutboundChannel } from './routing.js';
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
  model_version: string | null;
  phone: string;
  channel: ChannelKind;
}

interface CostRow {
  id: string;
  amount_cents: string;
  currency: string;
  vendor_name_raw: string | null;
  description: string | null;
  incurred_on: string;
  raw: unknown;
}

interface RouteResult {
  reply: string;
  costRecordId?: string;
}

const today = () => new Date().toISOString().slice(0, 10);

function asCaptureFacts(value: unknown): CaptureFacts | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as CaptureFacts)
    : null;
}

@Injectable()
export class ChannelsService {
  private readonly logger = new Logger(ChannelsService.name);

  constructor(
    private readonly convex: ConvexService,
    private readonly twilio: TwilioSmsChannel,
    private readonly whatsapp: WhatsAppChannel,
    private readonly matching: MatchingService,
    private readonly duplicates: DuplicatesService,
    private readonly store: AttachmentStore,
    @Inject(RECEIPT_EXTRACTOR) private readonly extractor: ReceiptExtractor,
    @Optional() private readonly alerts?: AlertsService,
    @Optional() private readonly interpreter?: CaptureInterpreter,
    @Optional() private readonly classifier?: JobClassifier,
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

    const context = await this.convex.query<{
      phone_e164: string | null;
      default_channel: ChannelKind;
      sms_enabled: boolean;
      whatsapp_enabled: boolean;
      pending_channel: ChannelKind | null;
      preferred_channel: ChannelKind | null;
      whatsapp_window_expires_at: string | null;
    } | null>('channels:workerContext', { orgId, workerId });
    if (!context) throw new NotFoundException('worker not found');

    if (!context.phone_e164)
      throw new BadRequestException('worker has no phone number');

    const routing = resolveOutboundChannel({
      requested: options.channel ?? null,
      pending: context.pending_channel,
      preferred: context.preferred_channel,
      defaultChannel: context.default_channel,
      smsEnabled: context.sms_enabled,
      whatsappEnabled: context.whatsapp_enabled,
      whatsappWindowExpiresAt: context.whatsapp_window_expires_at,
    });
    if (routing.error === 'whatsapp_window_closed') {
      throw new BadRequestException(
        'the WhatsApp 24-hour window is closed and SMS is not enabled for this worker',
      );
    }
    if (routing.error) {
      throw new BadRequestException(
        'no enabled channel is available for this worker',
      );
    }
    const channel = routing.channel;

    const inserted = await this.convex.mutation<{
      id: string;
      received_at: string;
    }>('channels:insertOutbound', {
      orgId,
      channel,
      workerId,
      toNumber: context.phone_e164,
      body,
      costRecordId: options.costRecordId ?? null,
      template: options.template ?? null,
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
      await this.convex.mutation('channels:markOutboundFailed', {
        orgId,
        messageId: inserted.id,
        error: error ?? 'send failed',
      });
    }

    await this.convex.mutation('channels:auditOutbound', {
      orgId,
      actorId: requestActorId(orgId),
      workerId,
      messageId: inserted.id,
      channel,
      delivery,
      body,
      template: options.template ?? null,
      costRecordId: options.costRecordId ?? null,
      error,
    });

    return {
      id: inserted.id,
      workerId,
      channel,
      requestedChannel: routing.requestedChannel,
      fallbackReason: routing.fallbackReason,
      whatsappWindowOpen: routing.whatsappWindowOpen,
      whatsappWindowExpiresAt: context.whatsapp_window_expires_at,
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

    const consent = message.body.trim().toUpperCase();
    if (['STOP', 'STOPALL', 'UNSUBSCRIBE', 'CANCEL'].includes(consent)) {
      await this.convex.mutation('workerInvites:respond', {
        orgId: worker.orgId,
        phone,
        response: 'opted_out',
        messageId: message.externalId,
        workerId: worker.workerId,
      });
      await this.send(
        channel,
        phone,
        'You are opted out of JobOS messages. Reply START to opt back in.',
      );
      await this.markMessage(worker.orgId, message, 'processed');
      return;
    }
    if (['START', 'YES', 'UNSTOP'].includes(consent)) {
      await this.convex.mutation('workerInvites:respond', {
        orgId: worker.orgId,
        phone,
        response: 'opted_in',
        messageId: message.externalId,
        workerId: worker.workerId,
      });
      await this.send(
        channel,
        phone,
        'You are opted in. Send a receipt photo or type a job cost any time.',
      );
      await this.markMessage(worker.orgId, message, 'processed');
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
          text,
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

    return this.handleText(worker, message, phone);
  }

  private async handleText(
    worker: WorkerContext,
    message: InboundMessage,
    phone: string,
  ): Promise<RouteResult> {
    const text = message.body.trim();
    const parsed = parseAmount(text);
    const facts = this.interpreter?.configured
      ? await this.interpreter.interpret({ text })
      : null;

    if (facts) {
      if (facts.intent === 'question' || facts.intent === 'job_update') {
        return {
          reply:
            'Send a receipt photo, or the amount and vendor as text. Example: "480 home depot".',
        };
      }
      if (facts.amountCents !== null) {
        return this.createFromText(
          worker,
          message,
          facts.amountCents,
          facts.vendorName ?? vendorHint(facts.sourceText ?? text) ?? '',
          phone,
          facts,
        );
      }
      if (parsed) {
        return this.createFromText(
          worker,
          message,
          parsed.cents,
          parsed.remainder,
          phone,
          facts,
        );
      }
      if (facts.intent === 'receipt') {
        const costRecordId = await this.createCostRecord(worker, {
          amountCents: 0,
          vendor: facts.vendorName,
          description: facts.description ?? message.body.slice(0, 200),
          incurredOn: facts.incurredOn ?? today(),
          ingestKey: `capture:text:${message.externalId}`,
          raw: facts,
        });
        await this.savePending(
          worker,
          message.channel,
          phone,
          costRecordId,
          'awaiting_amount',
          [],
          'rules-v1',
        );
        return { reply: composeNeedAmount(), costRecordId };
      }
    }

    if (parsed) {
      return this.createFromText(
        worker,
        message,
        parsed.cents,
        parsed.remainder,
        phone,
        facts,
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
    const channel = this.channelFor(message.channel);
    const fetched = await channel.fetchMedia(media.ref);
    const contentType =
      fetched.contentType === 'application/octet-stream' && media.contentType
        ? media.contentType
        : fetched.contentType;
    const stored = await this.store.put(fetched.bytes, contentType);

    if (stored.contentType.startsWith('audio/')) {
      const attachmentId = await this.convex.mutation<string>(
        'channels:insertMessageAttachment',
        {
          orgId: worker.orgId,
          storageKey: stored.storageKey,
          contentType: stored.contentType,
          sizeBytes: stored.sizeBytes,
          sha256: stored.sha256,
        },
      );
      await this.attachStoredMedia(
        worker,
        message,
        attachmentId,
        stored.contentType,
      );
      return { reply: composeVoiceUnsupported() };
    }

    const facts = this.interpreter?.configured
      ? await this.interpreter.interpret({
          text: message.body,
          bytes: fetched.bytes,
          contentType,
        })
      : null;
    const fallback = facts
      ? null
      : await this.extractor.extract({ bytes: fetched.bytes, contentType });
    const extraction = facts ?? fallback;

    const amountCents = facts?.amountCents ?? fallback?.totalCents ?? 0;
    const costRecordId = await this.createCostRecord(worker, {
      amountCents,
      vendor: facts?.vendorName ?? fallback?.vendorName ?? null,
      description: facts?.description ?? 'Receipt photo',
      incurredOn: facts?.incurredOn ?? fallback?.incurredOn ?? today(),
      ingestKey: `capture:sha256:${stored.sha256}`,
      raw: extraction,
    });

    const attachmentId = await this.convex.mutation<string>(
      'channels:insertAttachment',
      {
        orgId: worker.orgId,
        costRecordId,
        source: 'capture',
        storageKey: stored.storageKey,
        contentType: stored.contentType,
        sizeBytes: stored.sizeBytes,
        sha256: stored.sha256,
        extractionStatus: extraction ? 'extracted' : 'uploaded',
        extracted: extraction ?? null,
        extractionModel: extraction?.model ?? null,
        extractedAt: extraction ? new Date().toISOString() : null,
      },
    );
    await this.attachStoredMedia(
      worker,
      message,
      attachmentId,
      stored.contentType,
    );

    if (amountCents === 0) {
      await this.savePending(
        worker,
        message.channel,
        phone,
        costRecordId,
        'awaiting_amount',
        [],
        'rules-v1',
      );
      return { reply: composeNeedAmount(), costRecordId };
    }

    return {
      reply: await this.proposeAndAsk(
        worker,
        costRecordId,
        message.channel,
        phone,
        facts,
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
    facts: CaptureFacts | null = null,
  ): Promise<RouteResult> {
    const effectiveFacts = facts ? { ...facts, amountCents } : null;
    const costRecordId = await this.createCostRecord(worker, {
      amountCents,
      vendor: effectiveFacts?.vendorName ?? vendorHint(remainder),
      description: effectiveFacts?.description ?? message.body.slice(0, 200),
      incurredOn: effectiveFacts?.incurredOn ?? today(),
      ingestKey: `capture:text:${message.externalId}`,
      raw: effectiveFacts,
    });

    return {
      reply: await this.proposeAndAsk(
        worker,
        costRecordId,
        message.channel,
        phone,
        effectiveFacts,
      ),
      costRecordId,
    };
  }

  private async completeAmount(
    worker: WorkerContext,
    pending: PendingRow,
    amountCents: number,
    remainder: string,
    text: string,
  ): Promise<RouteResult> {
    const cost = await this.loadCost(worker.orgId, pending.cost_record_id);
    const prior = asCaptureFacts(cost?.raw);
    const interpreted =
      !prior && this.interpreter?.configured
        ? await this.interpreter.interpret({ text })
        : null;
    const facts = prior
      ? {
          ...prior,
          amountCents,
          vendorName: prior.vendorName ?? vendorHint(remainder),
        }
      : interpreted
        ? {
            ...interpreted,
            amountCents,
            vendorName: interpreted.vendorName ?? vendorHint(remainder),
          }
        : null;
    await this.convex.mutation('channels:completeAmount', {
      orgId: worker.orgId,
      pendingId: pending.id,
      costRecordId: pending.cost_record_id,
      amountCents,
      vendor: facts?.vendorName ?? vendorHint(remainder),
      facts,
    });

    return {
      reply: await this.proposeAndAsk(
        worker,
        pending.cost_record_id,
        pending.channel,
        pending.phone,
        facts,
      ),
      costRecordId: pending.cost_record_id,
    };
  }

  private async proposeAndAsk(
    worker: WorkerContext,
    costRecordId: string,
    channelKind: ChannelKind,
    phone: string,
    facts: CaptureFacts | null = null,
  ): Promise<string> {
    await this.duplicates.detect(worker.orgId, costRecordId);
    let candidates: ProposedJob[] = [];
    let modelVersion = 'rules-v1';
    let classified = false;
    if (this.classifier?.configured && facts) {
      const context = await this.matching.candidatesForAi(
        worker.orgId,
        costRecordId,
        worker.workerId,
      );
      const result = await this.classifier.classify({
        facts,
        candidates: context,
        workerName: worker.displayName,
      });
      if (result) {
        modelVersion = `llm:${result.model}`;
        candidates = await this.matching.saveAiCandidates(
          worker.orgId,
          costRecordId,
          modelVersion,
          result.matches,
        );
        classified = candidates.length > 0;
      }
    }
    if (!classified) {
      candidates = await this.matching.propose(
        worker.orgId,
        costRecordId,
        worker.workerId,
      );
    }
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
      modelVersion,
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

    const confirmed = await this.convex.mutation<{
      amountCents: number;
      currency: string;
      vendor: string | null;
      jobTitle: string;
    } | null>('channels:confirmPending', {
      orgId: worker.orgId,
      pendingId: pending.id,
      chosenJobId: chosen.jobId,
      candidates: pending.candidates,
      modelVersion: pending.model_version,
    });
    if (!confirmed) return composeRejected();
    const reply = composeConfirmed(
      {
        amountCents: confirmed.amountCents,
        currency: confirmed.currency,
        vendor: confirmed.vendor,
      },
      confirmed.jobTitle,
    );
    await this.evaluateAlerts(worker.orgId);
    return reply;
  }

  private async reject(
    worker: WorkerContext,
    pending: PendingRow,
  ): Promise<string> {
    await this.convex.mutation('channels:rejectPending', {
      orgId: worker.orgId,
      pendingId: pending.id,
      candidates: pending.candidates,
      modelVersion: pending.model_version,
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
    const row = await this.convex.query<{
      id: string;
      org_id: string;
      display_name: string;
    } | null>('channels:resolveWorkerByPhone', { phone });
    if (!row) return null;
    return {
      workerId: row.id,
      orgId: row.org_id,
      displayName: row.display_name,
    };
  }

  private async attachStoredMedia(
    worker: WorkerContext,
    message: InboundMessage,
    attachmentId: string,
    contentType: string,
  ): Promise<void> {
    await this.convex.mutation('channels:attachStoredMedia', {
      orgId: worker.orgId,
      channel: message.channel,
      externalId: message.externalId,
      mediaRefs: [{ url: attachmentId, contentType }],
    });
  }

  private async recordInbound(
    message: InboundMessage,
    phone: string,
    worker: WorkerContext,
  ): Promise<boolean> {
    return await this.convex.mutation<boolean>('channels:recordInbound', {
      orgId: worker.orgId,
      channel: message.channel,
      externalId: message.externalId,
      workerId: worker.workerId,
      fromNumber: phone,
      toNumber: message.to,
      body: message.body.slice(0, 2000),
      mediaCount: message.media.length,
      mediaRefs: message.media,
      raw: message.raw,
    });
  }

  private async markMessage(
    orgId: string,
    message: InboundMessage,
    status: 'processed' | 'failed',
    error: string | null = null,
    costRecordId: string | null = null,
  ): Promise<void> {
    await this.convex.mutation('channels:markMessage', {
      orgId,
      channel: message.channel,
      externalId: message.externalId,
      status,
      error,
      costRecordId,
    });
  }

  private async pendingFor(
    orgId: string,
    channel: ChannelKind,
    phone: string,
  ): Promise<PendingRow | null> {
    return await this.convex.query<PendingRow | null>('channels:pendingFor', {
      orgId,
      channel,
      phone,
    });
  }

  private async savePending(
    worker: WorkerContext,
    channel: ChannelKind,
    phone: string,
    costRecordId: string,
    state: 'awaiting_amount' | 'awaiting_job',
    candidates: ProposedJob[],
    modelVersion = 'rules-v1',
  ): Promise<void> {
    await this.convex.mutation('channels:savePending', {
      orgId: worker.orgId,
      workerId: worker.workerId,
      channel,
      phone,
      costRecordId,
      state,
      candidates,
      modelVersion,
    });
  }

  private async clearPending(
    orgId: string,
    channel: ChannelKind,
    phone: string,
  ): Promise<void> {
    if (!phone) return;
    await this.convex.mutation('channels:clearPending', {
      orgId,
      channel,
      phone,
    });
  }

  private async loadCost(
    orgId: string,
    costRecordId: string,
  ): Promise<CostRow | null> {
    return await this.convex.query<CostRow | null>('channels:loadCost', {
      orgId,
      costRecordId,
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
      raw?: unknown;
    },
  ): Promise<string> {
    return await this.convex.mutation<string>('channels:createCostRecord', {
      orgId: worker.orgId,
      amountCents: input.amountCents,
      vendor: input.vendor,
      description: input.description,
      incurredOn: input.incurredOn,
      ingestKey: input.ingestKey,
      raw: input.raw ?? null,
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
