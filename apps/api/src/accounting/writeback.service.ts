import { readFile } from 'node:fs/promises';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { AttachmentsService } from '../attachments/attachments.service.js';
import { numberEnv } from '../config/env.js';
import {
  ConnectionsService,
  QuickBooksAuthError,
} from '../connections/connections.service.js';
import { ConvexService } from '../db/convex.service.js';
import {
  QuickBooksApiError,
  QuickBooksClient,
} from '../providers/quickbooks/quickbooks.client.js';
import {
  quickBooksLiveEnabled,
  resolveQuickBooksCapabilities,
} from '../providers/quickbooks/quickbooks.capabilities.js';
import {
  buildPurchaseDraft,
  type PurchaseDraftAllocation,
} from '../providers/quickbooks/quickbooks.mapper.js';
import { requestActorId } from '../tenancy/actor.js';
import type { BatchExecution } from '../settings/settings.service.js';
import {
  mimeExtension,
  newBatchId,
  outboxBackoffSeconds,
  purchaseDraftConfigFromEnv,
  requestIdFor,
  summarizeBatch,
  type BatchSummary,
  type BatchSummaryItem,
} from './writeback.logic.js';

export interface PrepareResult {
  id: string;
  costRecordId: string;
  status: string;
  created: boolean;
}

export interface BatchCreation {
  batchId: string | null;
  trigger: 'manual' | 'auto_on_close';
  mode: 'live' | 'dry_run';
  approved: number;
  skipped: number;
  capability: {
    live: boolean;
    writeExpenses: boolean;
    attachReceipts: boolean;
  };
  items: {
    writeBackId: string;
    costRecordId: string;
    status: string;
  }[];
}

export interface EligibleWriteBackItem {
  costRecordId: string;
  jobId: string | null;
  jobLabel: string | null;
  jobNumber: string | null;
  jobReference: string | null;
  allocations: { jobId: string | null; amountCents: number }[];
  amountCents: number;
  allocatedCents: number;
  vendor: string | null;
  incurredOn: string | null;
  source: string;
  channel: 'qbo' | 'whatsapp';
}

export interface EligibleWriteBackResult {
  items: EligibleWriteBackItem[];
  count: number;
  totalCents: number;
}

export interface WriteBackProcessResult {
  outboxId: string;
  writeBackId: string;
  costRecordId: string;
  status: 'succeeded' | 'retrying' | 'failed' | 'needs_manual' | 'skipped';
  externalId: string | null;
  error: string | null;
}

export interface OutboxProcessSummary {
  claimed: number;
  succeeded: number;
  retrying: number;
  failed: number;
  needsManual: number;
  skipped: number;
  results: WriteBackProcessResult[];
}

interface LiveCandidate {
  id: string;
  amountCents: number;
  incurredOn: string | null;
  description: string | null;
  vendorName: string | null;
  vendorQboId: string | null;
  allocations: PurchaseDraftAllocation[];
}

interface OutboxContextRow {
  outbox_id: string;
  outbox_aggregate_id: string;
  outbox_event_type: string;
  outbox_payload: Record<string, unknown>;
  outbox_status: string;
  outbox_attempts: number;
  write_back_id: string | null;
  cost_record_id: string | null;
  write_back_status: string | null;
  idempotency_key: string | null;
  request: Record<string, unknown> | null;
  external_id: string | null;
  external_sync_token: string | null;
  attempts: number | null;
  last_error: string | null;
  amount_cents: number | null;
}

interface AttachmentRow {
  id: string;
  content_type: string;
  sha256: string;
}

function isUuid(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
  );
}

function errorMessage(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).slice(0, 2000);
}

@Injectable()
export class WritebackService {
  private readonly logger = new Logger(WritebackService.name);

  constructor(
    private readonly convex: ConvexService,
    private readonly connections: ConnectionsService,
    private readonly quickbooks: QuickBooksClient,
    @Optional() private readonly attachments?: AttachmentsService,
  ) {}

  /**
   * Records an intent row as soon as a cost becomes allocation-ready. Pending
   * rows are not sent until a manual batch or auto-on-close approves them.
   */
  async prepare(orgId: string, costRecordId: string): Promise<PrepareResult | null> {
    if (!isUuid(costRecordId)) throw new BadRequestException('costRecordId must be a UUID');
    return await this.convex.mutation<PrepareResult | null>('writeback:prepare', {
      orgId,
      costRecordId,
      actorId: requestActorId(orgId),
    });
  }

  private async requireCapability(
    orgId: string,
  ): Promise<{
    connection: { id: string; external_account_id: string };
    capability: BatchCreation['capability'];
  }> {
    const connection = await this.connections.findQuickBooksConnection(orgId);
    if (!connection) {
      throw new ConflictException('QuickBooks connection is not active');
    }
    const capabilities = resolveQuickBooksCapabilities(connection.capabilities);
    const live = quickBooksLiveEnabled();
    const capability = {
      live,
      writeExpenses: capabilities.writeExpenses,
      attachReceipts: capabilities.attachReceipts,
    };
    if (!live) {
      throw new ConflictException(
        'QuickBooks write-back is disabled by the capability flag (QBO_LIVE_ENABLED is not true)',
      );
    }
    if (!capabilities.writeExpenses) {
      throw new ConflictException(
        'QuickBooks connection does not have the expense write capability',
      );
    }
    return {
      connection: {
        id: connection.id,
        external_account_id: connection.external_account_id,
      },
      capability,
    };
  }

  /** Approves every eligible cost for one explicit batch and queues outbox work. */
  async eligible(orgId: string, jobId?: string): Promise<EligibleWriteBackResult> {
    return await this.convex.query<EligibleWriteBackResult>('writeback:eligible', {
      orgId,
      jobId: jobId ?? null,
      costRecordIds: null,
    });
  }

  private async resolveBatchExecution(orgId: string): Promise<BatchExecution> {
    const settings = await this.convex
      .query<{ batchExecution?: string }>('settings:get', { orgId })
      .catch(() => null);
    const configured = settings?.batchExecution;
    if (configured === 'dry_run' || configured === 'live') return configured;
    return quickBooksLiveEnabled() ? 'live' : 'dry_run';
  }

  private async createDryRunBatch(
    orgId: string,
    options: {
      jobId?: string;
      costRecordIds?: string[];
      trigger?: 'manual' | 'auto_on_close';
    },
  ): Promise<BatchCreation> {
    const trigger = options.trigger ?? 'manual';
    const created = await this.convex.mutation<{
      batchId: string | null;
      approved: number;
      skipped: number;
      items: {
        writeBackId: string;
        costRecordId: string;
        status: string;
        externalId: string;
      }[];
    }>('writeback:createDryRunBatch', {
      orgId,
      jobId: options.jobId ?? null,
      costRecordIds: options.costRecordIds ?? null,
      trigger,
      actorId: requestActorId(orgId),
    });
    const connection = await this.connections
      .findQuickBooksConnection(orgId)
      .catch(() => null);
    const capabilities = resolveQuickBooksCapabilities(connection?.capabilities);
    return {
      ...created,
      trigger,
      mode: 'dry_run',
      capability: {
        live: quickBooksLiveEnabled(),
        writeExpenses: capabilities.writeExpenses,
        attachReceipts: capabilities.attachReceipts,
      },
    };
  }

  async createBatch(
    orgId: string,
    options: {
      jobId?: string;
      costRecordIds?: string[];
      trigger?: 'manual' | 'auto_on_close';
    } = {},
  ): Promise<BatchCreation> {
    const trigger = options.trigger ?? 'manual';
    if (options.jobId !== undefined && !isUuid(options.jobId)) {
      throw new BadRequestException('jobId must be a UUID');
    }
    if (
      options.costRecordIds !== undefined &&
      (!Array.isArray(options.costRecordIds) ||
        options.costRecordIds.some((id) => !isUuid(id)))
    ) {
      throw new BadRequestException('costRecordIds must be an array of UUIDs');
    }
    const execution = await this.resolveBatchExecution(orgId);
    if (execution === 'dry_run') {
      return this.createDryRunBatch(orgId, options);
    }
    const { capability } = await this.requireCapability(orgId);
    const batchId = newBatchId();
    const config = purchaseDraftConfigFromEnv();
    const candidates = await this.convex.query<LiveCandidate[]>(
      'writeback:liveCandidates',
      {
        orgId,
        jobId: options.jobId ?? null,
        costRecordIds:
          options.costRecordIds && options.costRecordIds.length > 0
            ? options.costRecordIds
            : null,
      },
    );
    if (candidates.length === 0) {
      return {
        batchId: null,
        trigger,
        mode: 'live',
        approved: 0,
        skipped: 0,
        capability,
        items: [],
      };
    }

    const items = candidates.map((row) => ({
      costRecordId: row.id,
      amountCents: row.amountCents,
      vendor: row.vendorName,
      incurredOn: row.incurredOn,
      request: buildPurchaseDraft(
        {
          costRecordId: row.id,
          amountCents: row.amountCents,
          incurredOn: row.incurredOn ?? new Date().toISOString().slice(0, 10),
          description: row.description,
          vendorName: row.vendorName,
          vendorQboId: row.vendorQboId,
          allocations: row.allocations,
        },
        config,
      ),
    }));

    const saved = await this.convex.mutation<{
      batchId: string | null;
      approved: number;
      skipped: number;
      items: { writeBackId: string; costRecordId: string; status: string }[];
    }>('writeback:approveLiveBatch', {
      orgId,
      batchId,
      trigger,
      actorId: requestActorId(orgId),
      items,
    });

    return {
      ...saved,
      trigger,
      mode: 'live',
      capability,
    };
  }

  async processOutbox(orgId: string, limit = 25): Promise<OutboxProcessSummary> {
    const safeLimit = Math.max(1, Math.min(100, Math.trunc(limit)));
    const ids = await this.convex.query<string[]>('writeback:outboxPending', {
      orgId,
      limit: safeLimit,
    });

    const summary: OutboxProcessSummary = {
      claimed: ids.length,
      succeeded: 0,
      retrying: 0,
      failed: 0,
      needsManual: 0,
      skipped: 0,
      results: [],
    };
    for (const id of ids) {
      try {
        const result = await this.processOutboxRow(orgId, id);
        if (!result) continue;
        summary.results.push(result);
        if (result.status === 'succeeded') summary.succeeded += 1;
        else if (result.status === 'retrying') summary.retrying += 1;
        else if (result.status === 'failed') summary.failed += 1;
        else if (result.status === 'needs_manual') summary.needsManual += 1;
        else summary.skipped += 1;
      } catch (error) {
        this.logger.error(
          `outbox ${id} failed unexpectedly: ${errorMessage(error)}`,
        );
        summary.failed += 1;
      }
    }
    return summary;
  }

  private async processOutboxRow(
    orgId: string,
    outboxId: string,
  ): Promise<WriteBackProcessResult | null> {
    const context = await this.convex.query<OutboxContextRow | null>(
      'writeback:outboxContext',
      { orgId, outboxId },
    );
    if (!context || context.outbox_status !== 'pending') return null;
    if (context.outbox_event_type !== 'writeback.execute') {
      await this.convex.mutation('writeback:markOutboxDispatched', { orgId, outboxId });
      return null;
    }
    if (!context.write_back_id || !context.cost_record_id) {
      await this.convex.mutation('writeback:markOutboxFailed', {
        orgId,
        outboxId,
        error: 'write_back row is missing',
      });
      return null;
    }

    const writeBackId = context.write_back_id;
    const costRecordId = context.cost_record_id;
    const base = { outboxId: context.outbox_id, writeBackId, costRecordId };

    if (
      context.write_back_status === 'succeeded' ||
      context.write_back_status === 'approved' ||
      context.write_back_status === 'pending' ||
      context.write_back_status === 'sent'
    ) {
      // Eligible for execution / receipt retry.
    } else {
      await this.convex.mutation('writeback:markOutboxFailed', {
        orgId,
        outboxId: context.outbox_id,
        error: `write_back is ${context.write_back_status}`,
      });
      return {
        ...base,
        status: 'skipped',
        externalId: context.external_id,
        error: `write_back is ${context.write_back_status}`,
      };
    }

    const connection = await this.connections.findQuickBooksConnection(orgId);
    const capabilities = resolveQuickBooksCapabilities(connection?.capabilities);
    const capabilityError = !connection
      ? 'QuickBooks connection is not active'
      : !quickBooksLiveEnabled()
        ? 'QuickBooks write-back capability is disabled (QBO_LIVE_ENABLED is not true)'
        : !capabilities.writeExpenses
          ? 'QuickBooks connection lacks the expense write capability'
          : null;

    if (capabilityError || !connection) {
      return this.finishTerminal(
        orgId,
        context,
        'needs_manual',
        capabilityError ?? 'QuickBooks connection is not active',
        context.external_id,
      );
    }

    const request = (context.request ?? {}) as Record<string, unknown>;
    if (!Array.isArray(request.Line)) {
      return this.finishTerminal(
        orgId,
        context,
        'needs_manual',
        'write-back request is missing purchase lines',
        context.external_id,
      );
    }

    let externalId = context.external_id;
    let syncToken = context.external_sync_token;
    const requestResult =
      request._result && typeof request._result === 'object'
        ? (request._result as { attachments?: unknown })
        : {};
    const uploaded = new Set<string>(
      Array.isArray(requestResult.attachments)
        ? requestResult.attachments.filter((id): id is string => typeof id === 'string')
        : [],
    );
    const draft = { ...request };
    delete draft._result;

    try {
      if (!externalId) {
        const purchase = await this.quickbooks.createPurchase(
          orgId,
          connection.id,
          connection.external_account_id,
          draft,
          requestIdFor(context.idempotency_key ?? writeBackId),
        );
        externalId = String(purchase.Id);
        syncToken = purchase.SyncToken != null ? String(purchase.SyncToken) : null;
        await this.convex.mutation('writeback:markSent', {
          orgId,
          writeBackId,
          externalId,
          syncToken,
          beforeStatus: context.write_back_status,
        });
      }

      const attachments = await this.convex.query<AttachmentRow[]>(
        'writeback:outboxAttachments',
        { orgId, costRecordId },
      );

      if (capabilities.attachReceipts && attachments.length > 0 && this.attachments) {
        for (const attachment of attachments) {
          if (uploaded.has(attachment.id)) continue;
          const file = await this.attachments.open(orgId, attachment.id);
          const bytes = await readFile(file.path);
          const fileName = `receipt-${attachment.id.slice(0, 8)}${mimeExtension(attachment.content_type)}`;
          const attachable = await this.quickbooks.uploadAttachable(
            orgId,
            connection.id,
            connection.external_account_id,
            {
              purchaseId: externalId,
              fileName,
              contentType: file.contentType,
              bytes,
              note: 'Fynance receipt',
              category: 'Receipt',
              requestId: requestIdFor(
                `${context.idempotency_key ?? writeBackId}:attachment:${attachment.id}`,
              ),
            },
          );
          uploaded.add(attachment.id);
          const nextRequest = {
            ...request,
            _result: { attachments: [...uploaded] },
          };
          await this.convex.mutation('writeback:recordAttachment', {
            orgId,
            writeBackId,
            request: nextRequest,
            attachmentId: attachment.id,
            attachableId: String(attachable.Id),
            purchaseId: externalId,
          });
        }
      }

      await this.convex.mutation('writeback:markSucceeded', {
        orgId,
        writeBackId,
        outboxId: context.outbox_id,
        externalId,
        syncToken,
        attachmentIds: [...uploaded],
      });
      return {
        ...base,
        status: 'succeeded',
        externalId,
        error: null,
      };
    } catch (error) {
      return this.handleProcessFailure(orgId, context, error, externalId);
    }
  }

  private async finishTerminal(
    orgId: string,
    context: OutboxContextRow,
    status: 'failed' | 'needs_manual',
    message: string,
    externalId: string | null,
  ): Promise<WriteBackProcessResult> {
    const writeBackId = context.write_back_id as string;
    const costRecordId = context.cost_record_id as string;
    await this.convex.mutation('writeback:markTerminal', {
      orgId,
      writeBackId,
      outboxId: context.outbox_id,
      status,
      error: message,
      externalId,
      beforeStatus: context.write_back_status ?? 'unknown',
      beforeAttempts: context.attempts ?? null,
    });
    this.logger.warn(`write_back ${writeBackId} -> ${status}: ${message}`);
    return {
      outboxId: context.outbox_id,
      writeBackId,
      costRecordId,
      status,
      externalId,
      error: message,
    };
  }

  private async handleProcessFailure(
    orgId: string,
    context: OutboxContextRow,
    error: unknown,
    externalId: string | null,
  ): Promise<WriteBackProcessResult> {
    const message = errorMessage(error);
    const apiError = error instanceof QuickBooksApiError ? error : null;
    const authError = error instanceof QuickBooksAuthError ? error : null;
    const status = apiError?.status ?? 0;
    const retryable = apiError
      ? status === 0 || status === 429 || status >= 500 || status === 409
      : !authError;
    const attempts = Number(context.attempts ?? 0) + 1;
    const maxAttempts = Math.max(1, numberEnv('QBO_WRITEBACK_MAX_ATTEMPTS', 5));
    const writeBackId = context.write_back_id as string;
    const costRecordId = context.cost_record_id as string;

    if (retryable && attempts < maxAttempts) {
      const backoff = outboxBackoffSeconds(attempts);
      await this.convex.mutation('writeback:markRetry', {
        orgId,
        writeBackId,
        outboxId: context.outbox_id,
        attempts,
        backoffSeconds: backoff,
        error: message,
        beforeStatus: context.write_back_status ?? 'unknown',
        beforeAttempts: context.attempts ?? null,
      });
      return {
        outboxId: context.outbox_id,
        writeBackId,
        costRecordId,
        status: 'retrying',
        externalId,
        error: message,
      };
    }

    const finalStatus = retryable ? 'failed' : 'needs_manual';
    return this.finishTerminal(orgId, context, finalStatus, message, externalId);
  }

  async retry(orgId: string, writeBackId: string): Promise<{ id: string; status: string }> {
    if (!isUuid(writeBackId)) throw new BadRequestException('writeBackId must be a UUID');
    return await this.convex.mutation<{ id: string; status: string }>('writeback:retry', {
      orgId,
      writeBackId,
      actorId: requestActorId(orgId),
    });
  }

  async list(orgId: string, status?: string) {
    return this.convex.query<{ items: unknown[] }>('writeback:list', {
      orgId,
      status: status ?? null,
    });
  }

  async listOutbox(orgId: string, status?: string) {
    return this.convex.query<{ items: unknown[] }>('writeback:listOutbox', {
      orgId,
      status: status ?? null,
    });
  }

  async getBatch(orgId: string, batchId: string): Promise<BatchSummary> {
    if (!batchId || batchId.length > 80) {
      throw new BadRequestException('batchId is required');
    }
    const rows = await this.convex.query<any[]>('writeback:batchData', {
      orgId,
      batchId,
    });
    if (rows.length === 0) throw new NotFoundException('batch not found');
    const items: BatchSummaryItem[] = rows.map((row) => ({
      writeBackId: row.write_back_id,
      costRecordId: row.cost_record_id,
      costRecordStatus: row.record_status,
      writeBackStatus: row.write_back_status,
      outboxStatus: row.outbox_status,
      externalId: row.external_id,
      amountCents: row.amount_cents == null ? null : Number(row.amount_cents),
      vendor: row.vendor_name_raw,
      incurredOn: row.incurred_on ? String(row.incurred_on).slice(0, 10) : null,
      lastError: row.last_error ?? row.outbox_error,
      attempts: Number(row.attempts ?? 0),
    }));
    const trigger =
      typeof rows[0]?.payload?.trigger === 'string'
        ? (rows[0].payload.trigger as string)
        : null;
    const summary = summarizeBatch(batchId, items, trigger);
    summary.createdAt = rows[0]?.created_at
      ? new Date(rows[0].created_at).toISOString()
      : null;
    return summary;
  }

  async recallBatch(
    orgId: string,
    batchId: string,
  ): Promise<{ batchId: string; recalled: number; mode: 'dry_run' }> {
    if (!batchId || batchId.length > 80) {
      throw new BadRequestException('batchId is required');
    }
    return await this.convex.mutation('writeback:recallDryRunBatch', {
      orgId,
      batchId,
      actorId: requestActorId(orgId),
    });
  }

  async closeJob(
    orgId: string,
    jobId: string,
  ): Promise<{
    job: { id: string; status: string; completedAt: string | null };
    batchMode: 'manual' | 'auto_on_close';
    batchId: string | null;
    batch: BatchSummary | null;
    batchError: string | null;
  }> {
    if (!isUuid(jobId)) throw new BadRequestException('jobId must be a UUID');
    const closed = await this.convex.mutation<{
      job: { id: string; status: string; completedAt: string | null };
      batchMode: 'manual' | 'auto_on_close';
    } | null>('writeback:closeJob', { orgId, jobId });
    if (!closed) throw new NotFoundException('job not found');
    if (closed.batchMode !== 'auto_on_close') {
      return { ...closed, batchId: null, batch: null, batchError: null };
    }
    try {
      const created = await this.createBatch(orgId, {
        jobId,
        trigger: 'auto_on_close',
      });
      if (!created.batchId) {
        return { ...closed, batchId: null, batch: null, batchError: null };
      }
      await this.processOutbox(orgId, 100);
      const batch = await this.getBatch(orgId, created.batchId);
      return { ...closed, batchId: created.batchId, batch, batchError: null };
    } catch (error) {
      return {
        ...closed,
        batchId: null,
        batch: null,
        batchError: errorMessage(error),
      };
    }
  }
}
