import { readFile } from 'node:fs/promises';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { AttachmentsService } from '../attachments/attachments.service.js';
import { numberEnv } from '../config/env.js';
import {
  ConnectionsService,
  QuickBooksAuthError,
} from '../connections/connections.service.js';
import { DbService } from '../db/db.service.js';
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
import { resolveActorId } from '../tenancy/actor.js';
import {
  WRITEBACK_OPERATION,
  isEligibleForWriteBack,
  mimeExtension,
  newBatchId,
  outboxBackoffSeconds,
  purchaseDraftConfigFromEnv,
  requestIdFor,
  summarizeBatch,
  writebackIdempotencyKey,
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
    private readonly db: DbService,
    private readonly connections: ConnectionsService,
    private readonly quickbooks: QuickBooksClient,
    @Optional() private readonly attachments?: AttachmentsService,
  ) {}

  private async audit(
    client: PoolClient,
    orgId: string,
    actorType: 'user' | 'system' | 'integration',
    actorId: string | null,
    action: string,
    entityType: string,
    entityId: string | null,
    before: unknown,
    after: unknown,
  ): Promise<void> {
    await client.query(
      `insert into audit_log
         (org_id, actor_type, actor_id, action, entity_type, entity_id, before, after)
       values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb)`,
      [
        orgId,
        actorType,
        actorId,
        action,
        entityType,
        entityId,
        before === null ? null : JSON.stringify(before),
        after === null ? null : JSON.stringify(after),
      ],
    );
  }

  /**
   * Records an intent row as soon as a cost becomes allocation-ready. Pending
   * rows are not sent until a manual batch or auto-on-close approves them.
   */
  async prepare(orgId: string, costRecordId: string): Promise<PrepareResult | null> {
    if (!isUuid(costRecordId)) throw new BadRequestException('costRecordId must be a UUID');
    return this.db.withOrg(orgId, async (client) => {
      const connection = await client.query<{ id: string }>(
        `select id from connection where provider = 'quickbooks' and status = 'active' limit 1`,
      );
      if (!connection.rows[0]) return null;

      const record = await client.query<{
        id: string;
        status: string;
        amount_cents: number;
        allocated_cents: number;
        superseded_by_id: string | null;
        source: string;
        source_provider: string | null;
        source_external_id: string | null;
      }>(
        `select id, status::text, amount_cents, allocated_cents, superseded_by_id,
                source::text, source_provider::text, source_external_id
           from cost_record where id = $1 for update`,
        [costRecordId],
      );
      const row = record.rows[0];
      if (!row) return null;

      const eligible = isEligibleForWriteBack({
        status: row.status,
        amountCents: Number(row.amount_cents),
        allocatedCents: Number(row.allocated_cents),
        superseded: Boolean(row.superseded_by_id),
        source: row.source,
        sourceProvider: row.source_provider,
        sourceExternalId: row.source_external_id,
      });
      if (!eligible) {
        await client.query(
          `delete from write_back where cost_record_id = $1 and status = 'pending'`,
          [costRecordId],
        );
        return null;
      }

      const key = writebackIdempotencyKey(costRecordId);
      const inserted = await client.query<{ id: string; status: string }>(
        `insert into write_back
           (org_id, cost_record_id, target_provider, operation, idempotency_key, status)
         values ($1, $2, 'quickbooks', $3, $4, 'pending')
         on conflict (org_id, idempotency_key) do nothing
         returning id, status::text`,
        [orgId, costRecordId, WRITEBACK_OPERATION, key],
      );
      if (inserted.rows[0]) {
        const actorId = await resolveActorId(client, orgId);
        await this.audit(
          client,
          orgId,
          'user',
          actorId,
          'write_back.prepare',
          'write_back',
          inserted.rows[0].id,
          null,
          { status: 'pending', costRecordId },
        );
        return {
          id: inserted.rows[0].id,
          costRecordId,
          status: inserted.rows[0].status,
          created: true,
        };
      }
      const existing = await client.query<{ id: string; status: string }>(
        `select id, status::text from write_back
          where org_id = $1 and idempotency_key = $2`,
        [orgId, key],
      );
      const found = existing.rows[0];
      if (!found) return null;
      return {
        id: found.id,
        costRecordId,
        status: found.status,
        created: false,
      };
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
    const { capability } = await this.requireCapability(orgId);
    const idempotentBatchId = newBatchId();
    const config = purchaseDraftConfigFromEnv();

    return this.db.withOrg(orgId, async (client) => {
      const candidates = await client.query<{
        id: string;
        amount_cents: number;
        incurred_on: string | Date;
        description: string | null;
        vendor_name_raw: string | null;
        qbo_vendor_id: string | null;
      }>(
        `select cr.id, cr.amount_cents, cr.incurred_on, cr.description,
                cr.vendor_name_raw, v.qbo_vendor_id
           from cost_record cr
           left join vendor v on v.id = cr.vendor_id
          where cr.org_id = $1
            and cr.status = 'matched'
            and cr.allocated_cents = cr.amount_cents
            and cr.amount_cents > 0
            and cr.superseded_by_id is null
            and not ((cr.source = 'qbo' or cr.source_provider = 'quickbooks')
                     and cr.source_external_id is not null)
            and ($2::uuid is null
                 or exists (select 1 from cost_allocation ca
                             where ca.cost_record_id = cr.id and ca.job_id = $2::uuid))
            and ($3::uuid[] is null or cr.id = any($3::uuid[]))
            and not exists (
              select 1 from write_back wb
               where wb.cost_record_id = cr.id
                 and wb.status in ('approved', 'sent', 'succeeded', 'failed', 'needs_manual')
            )
          order by cr.incurred_on, cr.id
          limit 500`,
        [
          orgId,
          options.jobId ?? null,
          options.costRecordIds && options.costRecordIds.length > 0
            ? options.costRecordIds
            : null,
        ],
      );

      if (candidates.rows.length === 0) {
        return {
          batchId: null,
          trigger,
          approved: 0,
          skipped: 0,
          capability,
          items: [],
        };
      }

      const ids = candidates.rows.map((row) => row.id);
      const allocations = await client.query<{
        cost_record_id: string;
        job_id: string;
        amount_cents: number;
        job_number: string | null;
        reference: string | null;
        source_external_id: string | null;
        job_label: string | null;
      }>(
        `select ca.cost_record_id, ca.job_id, ca.amount_cents,
                j.job_number, j.reference, j.source_external_id,
                coalesce(nullif(j.display_name, ''), nullif(j.title, ''), j.job_number,
                         left(j.id::text, 8)) as job_label
           from cost_allocation ca
           join job j on j.id = ca.job_id
          where ca.cost_record_id = any($1::uuid[])
          order by ca.cost_record_id, ca.created_at, ca.id`,
        [ids],
      );
      const byRecord = new Map<string, PurchaseDraftAllocation[]>();
      for (const row of allocations.rows) {
        const list = byRecord.get(row.cost_record_id) ?? [];
        list.push({
          jobId: row.job_id,
          amountCents: Number(row.amount_cents),
          jobNumber: row.job_number,
          jobReference: row.reference,
          jobSourceExternalId: row.source_external_id,
          jobLabel: row.job_label,
        });
        byRecord.set(row.cost_record_id, list);
      }

      const actorId = await resolveActorId(client, orgId);
      const approvedAt = new Date().toISOString();
      const items: BatchCreation['items'] = [];

      for (const row of candidates.rows) {
        const draft = buildPurchaseDraft(
          {
            costRecordId: row.id,
            amountCents: Number(row.amount_cents),
            incurredOn:
              row.incurred_on instanceof Date
                ? row.incurred_on.toISOString().slice(0, 10)
                : String(row.incurred_on).slice(0, 10),
            description: row.description,
            vendorName: row.vendor_name_raw,
            vendorQboId: row.qbo_vendor_id,
            allocations: byRecord.get(row.id) ?? [],
          },
          config,
        );

        const key = writebackIdempotencyKey(row.id);
        const saved = await client.query<{ id: string; status: string }>(
          `insert into write_back
             (org_id, cost_record_id, target_provider, operation, idempotency_key, request,
              status, approved_by, approved_at, attempts, last_error)
           values ($1, $2, 'quickbooks', $3, $4, $5::jsonb, 'approved', $6, now(), 0, null)
           on conflict (org_id, idempotency_key) do update
             set request = excluded.request,
                 status = 'approved',
                 approved_by = excluded.approved_by,
                 approved_at = now(),
                 attempts = 0,
                 last_error = null,
                 completed_at = null
             where write_back.status = 'pending'
           returning id, status::text`,
          [
            orgId,
            row.id,
            WRITEBACK_OPERATION,
            key,
            JSON.stringify(draft),
            actorId,
          ],
        );
        if (!saved.rows[0]) continue;
        const writeBackId = saved.rows[0].id;
        await client.query(
          `insert into outbox
             (org_id, aggregate_type, aggregate_id, event_type, payload, status, available_at)
           select $1, 'write_back', $2, 'writeback.execute', $3::jsonb, 'pending', now()
            where not exists (
              select 1 from outbox
               where org_id = $1
                 and aggregate_type = 'write_back'
                 and aggregate_id = $2
                 and event_type = 'writeback.execute'
                 and status = 'pending'
            )`,
          [
            orgId,
            writeBackId,
            JSON.stringify({ batchId: idempotentBatchId, writeBackId, trigger }),
          ],
        );
        await this.audit(
          client,
          orgId,
          'user',
          actorId,
          'write_back.approve',
          'write_back',
          writeBackId,
          { status: 'pending', approvedAt: null },
          { status: 'approved', batchId: idempotentBatchId, trigger, approvedAt },
        );
        items.push({
          writeBackId,
          costRecordId: row.id,
          status: 'approved',
        });
      }

      return {
        batchId: items.length > 0 ? idempotentBatchId : null,
        trigger,
        approved: items.length,
        skipped: candidates.rows.length - items.length,
        capability,
        items,
      };
    });
  }

  async processOutbox(orgId: string, limit = 25): Promise<OutboxProcessSummary> {
    const safeLimit = Math.max(1, Math.min(100, Math.trunc(limit)));
    const rows = await this.db.withOrg(orgId, async (client) => {
      const result = await client.query<{ id: string }>(
        `select id from outbox
          where org_id = $1
            and status = 'pending'
            and available_at <= now()
          order by available_at, created_at, id
          limit $2`,
        [orgId, safeLimit],
      );
      return result.rows;
    });

    const summary: OutboxProcessSummary = {
      claimed: rows.length,
      succeeded: 0,
      retrying: 0,
      failed: 0,
      needsManual: 0,
      skipped: 0,
      results: [],
    };
    for (const row of rows) {
      try {
        const result = await this.processOutboxRow(orgId, row.id);
        if (!result) continue;
        summary.results.push(result);
        if (result.status === 'succeeded') summary.succeeded += 1;
        else if (result.status === 'retrying') summary.retrying += 1;
        else if (result.status === 'failed') summary.failed += 1;
        else if (result.status === 'needs_manual') summary.needsManual += 1;
        else summary.skipped += 1;
      } catch (error) {
        this.logger.error(
          `outbox ${row.id} failed unexpectedly: ${errorMessage(error)}`,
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
    const context = await this.db.withOrg(orgId, async (client) => {
      const result = await client.query<OutboxContextRow>(
        `select o.id as outbox_id,
                o.aggregate_id as outbox_aggregate_id,
                o.event_type as outbox_event_type,
                o.payload as outbox_payload,
                o.status as outbox_status,
                o.attempts as outbox_attempts,
                wb.id as write_back_id,
                wb.cost_record_id,
                wb.status::text as write_back_status,
                wb.idempotency_key,
                wb.request,
                wb.external_id,
                wb.external_sync_token,
                wb.attempts,
                wb.last_error,
                cr.amount_cents
           from outbox o
           left join write_back wb
             on wb.id = case
               when o.payload ? 'writeBackId' then (o.payload->>'writeBackId')::uuid
               else o.aggregate_id
             end
           left join cost_record cr on cr.id = wb.cost_record_id
          where o.id = $1 and o.org_id = $2`,
        [outboxId, orgId],
      );
      return result.rows[0] ?? null;
    });

    if (!context || context.outbox_status !== 'pending') return null;
    if (context.outbox_event_type !== 'writeback.execute') {
      await this.db.withOrg(orgId, async (client) => {
        await client.query(
          `update outbox set status = 'dispatched', dispatched_at = now()
            where id = $1`,
          [context.outbox_id],
        );
      });
      return null;
    }
    if (!context.write_back_id || !context.cost_record_id) {
      await this.db.withOrg(orgId, async (client) => {
        await client.query(
          `update outbox set status = 'failed', last_error = $2, dispatched_at = now(),
                  attempts = attempts + 1
            where id = $1`,
          [context.outbox_id, 'write_back row is missing'],
        );
      });
      return null;
    }

    const writeBackId = context.write_back_id;
    const costRecordId = context.cost_record_id;
    const base = {
      outboxId: context.outbox_id,
      writeBackId,
      costRecordId,
    };

    if (
      context.write_back_status === 'succeeded' ||
      context.write_back_status === 'approved' ||
      context.write_back_status === 'pending' ||
      context.write_back_status === 'sent'
    ) {
      // Eligible for execution / receipt retry.
    } else {
      await this.db.withOrg(orgId, async (client) => {
        await client.query(
          `update outbox
              set status = 'failed', dispatched_at = now(),
                  last_error = coalesce(last_error, $2)
            where id = $1`,
          [context.outbox_id, `write_back is ${context.write_back_status}`],
        );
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
        await this.db.withOrg(orgId, async (client) => {
          await client.query(
            `update write_back
                set status = 'sent', external_id = $2, external_sync_token = $3,
                    last_error = null
              where id = $1`,
            [writeBackId, externalId, syncToken],
          );
          await this.audit(
            client,
            orgId,
            'integration',
            null,
            'quickbooks.purchase.created',
            'write_back',
            writeBackId,
            { status: context.write_back_status, externalId: null },
            { status: 'sent', externalId, syncToken },
          );
        });
      }

      const attachments = await this.db.withOrg(orgId, async (client) => {
        const result = await client.query<AttachmentRow>(
          `select id, content_type, sha256 from attachment
            where cost_record_id = $1
            order by created_at, id`,
          [costRecordId],
        );
        return result.rows;
      });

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
          await this.db.withOrg(orgId, async (client) => {
            await client.query(
              `update write_back set request = $2::jsonb where id = $1`,
              [writeBackId, JSON.stringify(nextRequest)],
            );
            await this.audit(
              client,
              orgId,
              'integration',
              null,
              'quickbooks.attachable.uploaded',
              'write_back',
              writeBackId,
              null,
              {
                attachmentId: attachment.id,
                attachableId: String(attachable.Id),
                purchaseId: externalId,
              },
            );
          });
        }
      }

      await this.db.withOrg(orgId, async (client) => {
        await client.query(
          `update write_back
              set status = 'succeeded', external_id = $2, external_sync_token = $3,
                  attempts = attempts + 1, last_error = null, completed_at = now()
            where id = $1`,
          [writeBackId, externalId, syncToken],
        );
        await client.query(
          `update outbox
              set status = 'dispatched', dispatched_at = now(), attempts = attempts + 1,
                  last_error = null
            where id = $1`,
          [context.outbox_id],
        );
        await this.audit(
          client,
          orgId,
          'integration',
          null,
          'write_back.succeeded',
          'write_back',
          writeBackId,
          { status: 'sent', externalId },
          {
            status: 'succeeded',
            externalId,
            attachmentIds: [...uploaded],
          },
        );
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
    const attempts = Number(context.attempts ?? 0) + 1;
    await this.db.withOrg(orgId, async (client) => {
      await client.query(
        `update write_back
            set status = $2::writeback_status, attempts = $3, last_error = $4,
                completed_at = now()
          where id = $1`,
        [writeBackId, status, attempts, message],
      );
      await client.query(
        `update outbox
            set status = 'failed', attempts = attempts + 1, last_error = $2,
                dispatched_at = now()
          where id = $1`,
        [context.outbox_id, message],
      );
      await this.audit(
        client,
        orgId,
        'integration',
        null,
        `write_back.${status}`,
        'write_back',
        writeBackId,
        { status: context.write_back_status, attempts: context.attempts },
        { status, error: message, externalId },
      );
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
      await this.db.withOrg(orgId, async (client) => {
        await client.query(
          `update write_back
              set status = case when external_id is not null then 'sent'::writeback_status
                                else 'approved'::writeback_status end,
                  attempts = $2, last_error = $3
            where id = $1`,
          [writeBackId, attempts, message],
        );
        await client.query(
          `update outbox
              set status = 'pending', attempts = attempts + 1, last_error = $2,
                  available_at = now() + ($3::int * interval '1 second')
            where id = $1`,
          [context.outbox_id, message, backoff],
        );
        await this.audit(
          client,
          orgId,
          'integration',
          null,
          'write_back.retry',
          'write_back',
          writeBackId,
          { status: context.write_back_status, attempts: context.attempts },
          { status: 'approved', attempts, backoffSeconds: backoff, error: message },
        );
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
    return this.db.withOrg(orgId, async (client) => {
      const row = await client.query<{
        id: string;
        status: string;
        write_back_id: string | null;
        payload: Record<string, unknown> | null;
      }>(
        `select wb.id, wb.status::text,
                (select o.id from outbox o
                  where o.aggregate_type = 'write_back' and o.aggregate_id = wb.id
                  order by o.created_at desc limit 1) as write_back_id,
                (select o.payload from outbox o
                  where o.aggregate_type = 'write_back' and o.aggregate_id = wb.id
                  order by o.created_at desc limit 1) as payload
           from write_back wb where wb.id = $1 for update`,
        [writeBackId],
      );
      const current = row.rows[0];
      if (!current) throw new NotFoundException('write-back not found');
      if (!['failed', 'needs_manual'].includes(current.status)) {
        if (current.status === 'approved' || current.status === 'pending') {
          return { id: current.id, status: current.status };
        }
        throw new BadRequestException(`write-back is ${current.status} and cannot be retried`);
      }

      await client.query(
        `update write_back
            set status = 'approved', attempts = 0, last_error = null, completed_at = null
          where id = $1`,
        [writeBackId],
      );
      if (current.write_back_id) {
        await client.query(
          `update outbox
              set status = 'pending', available_at = now(), last_error = null
            where id = $1`,
          [current.write_back_id],
        );
      } else {
        const batchId = newBatchId();
        await client.query(
          `insert into outbox
             (org_id, aggregate_type, aggregate_id, event_type, payload, status, available_at)
           values ($1, 'write_back', $2, 'writeback.execute', $3::jsonb, 'pending', now())`,
          [
            orgId,
            writeBackId,
            JSON.stringify({ batchId, writeBackId, trigger: 'manual' }),
          ],
        );
      }
      const actorId = await resolveActorId(client, orgId);
      await this.audit(
        client,
        orgId,
        'user',
        actorId,
        'write_back.retry',
        'write_back',
        writeBackId,
        { status: current.status, attempts: null },
        { status: 'approved', attempts: 0 },
      );
      return { id: writeBackId, status: 'approved' };
    });
  }

  async list(orgId: string, status?: string) {
    return this.db.withOrg(orgId, async (client) => {
      const result = await client.query<{
        id: string;
        cost_record_id: string;
        status: string;
        operation: string;
        idempotency_key: string;
        external_id: string | null;
        attempts: number;
        last_error: string | null;
        created_at: string | Date;
        completed_at: string | Date | null;
        vendor_name_raw: string | null;
        amount_cents: number;
        incurred_on: string | Date;
      }>(
        `select wb.id, wb.cost_record_id, wb.status::text, wb.operation, wb.idempotency_key,
                wb.external_id, wb.attempts, wb.last_error, wb.created_at, wb.completed_at,
                cr.vendor_name_raw, cr.amount_cents, cr.incurred_on
           from write_back wb
           join cost_record cr on cr.id = wb.cost_record_id
          where ($1::text is null or wb.status::text = $1)
          order by wb.created_at desc, wb.id
          limit 200`,
        [status ?? null],
      );
      return {
        items: result.rows.map((row) => ({
          id: row.id,
          costRecordId: row.cost_record_id,
          status: row.status,
          operation: row.operation,
          idempotencyKey: row.idempotency_key,
          externalId: row.external_id,
          attempts: Number(row.attempts),
          lastError: row.last_error,
          createdAt: new Date(row.created_at).toISOString(),
          completedAt: row.completed_at ? new Date(row.completed_at).toISOString() : null,
          vendor: row.vendor_name_raw,
          amountCents: Number(row.amount_cents),
          incurredOn:
            row.incurred_on instanceof Date
              ? row.incurred_on.toISOString().slice(0, 10)
              : String(row.incurred_on).slice(0, 10),
        })),
      };
    });
  }

  async listOutbox(orgId: string, status?: string) {
    return this.db.withOrg(orgId, async (client) => {
      const result = await client.query(
        `select id, aggregate_type, aggregate_id, event_type, payload, status, attempts,
                available_at, created_at, dispatched_at, last_error
           from outbox
          where org_id = $1
            and ($2::text is null or status = $2)
          order by created_at desc, id
          limit 200`,
        [orgId, status ?? null],
      );
      return { items: result.rows };
    });
  }

  async getBatch(orgId: string, batchId: string): Promise<BatchSummary> {
    if (!batchId || batchId.length > 80) {
      throw new BadRequestException('batchId is required');
    }
    const result = await this.db.withOrg(orgId, async (client) => {
      const rows = await client.query<{
        payload: Record<string, unknown>;
        outbox_status: string;
        outbox_error: string | null;
        created_at: string | Date;
        write_back_id: string;
        cost_record_id: string;
        write_back_status: string;
        external_id: string | null;
        attempts: number;
        last_error: string | null;
        vendor_name_raw: string | null;
        amount_cents: number | null;
        incurred_on: string | Date | null;
        record_status: string | null;
      }>(
        `select o.payload, o.status as outbox_status, o.last_error as outbox_error,
                o.created_at,
                wb.id as write_back_id, wb.cost_record_id, wb.status::text as write_back_status,
                wb.external_id, wb.attempts, wb.last_error,
                cr.vendor_name_raw, cr.amount_cents, cr.incurred_on,
                cr.status::text as record_status
           from outbox o
           join write_back wb
             on wb.id = case
               when o.payload ? 'writeBackId' then (o.payload->>'writeBackId')::uuid
               else o.aggregate_id
             end
           left join cost_record cr on cr.id = wb.cost_record_id
          where o.org_id = $1
            and o.aggregate_type = 'write_back'
            and o.event_type = 'writeback.execute'
            and o.payload->>'batchId' = $2
          order by o.created_at, wb.id`,
        [orgId, batchId],
      );
      if (rows.rows.length === 0) throw new NotFoundException('batch not found');
      return rows.rows;
    });

    const items: BatchSummaryItem[] = result.map((row) => ({
      writeBackId: row.write_back_id,
      costRecordId: row.cost_record_id,
      costRecordStatus: row.record_status,
      writeBackStatus: row.write_back_status,
      outboxStatus: row.outbox_status,
      externalId: row.external_id,
      amountCents: row.amount_cents == null ? null : Number(row.amount_cents),
      vendor: row.vendor_name_raw,
      incurredOn: row.incurred_on
        ? row.incurred_on instanceof Date
          ? row.incurred_on.toISOString().slice(0, 10)
          : String(row.incurred_on).slice(0, 10)
        : null,
      lastError: row.last_error ?? row.outbox_error,
      attempts: Number(row.attempts ?? 0),
    }));
    const trigger =
      typeof result[0]?.payload?.trigger === 'string'
        ? (result[0].payload.trigger as string)
        : null;
    const summary = summarizeBatch(batchId, items, trigger);
    summary.createdAt =
      result[0]?.created_at
        ? new Date(result[0].created_at).toISOString()
        : null;
    return summary;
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
    const closed = await this.db.withOrg(orgId, async (client) => {
      const found = await client.query<{
        id: string;
        status: string;
        completed_at: string | Date | null;
      }>(
        `select id, status::text, completed_at from job where id = $1 for update`,
        [jobId],
      );
      const row = found.rows[0];
      if (!row) throw new NotFoundException('job not found');
      const updated = await client.query<{
        id: string;
        status: string;
        completed_at: string | Date | null;
      }>(
        `update job
            set status = case when status in ('cancelled', 'archived') then status
                              else 'completed'::job_status end,
                completed_at = coalesce(completed_at, now()),
                updated_at = now()
          where id = $1
          returning id, status::text, completed_at`,
        [jobId],
      );
      const settings = await client.query<{ batch_mode: string }>(
        `select coalesce((select batch_mode::text from org_settings where org_id = $1),
                         'manual') as batch_mode`,
        [orgId],
      );
      const actorId = await resolveActorId(client, orgId);
      await this.audit(
        client,
        orgId,
        'user',
        actorId,
        'job.close',
        'job',
        jobId,
        { status: row.status, completedAt: row.completed_at },
        { status: updated.rows[0].status, completedAt: updated.rows[0].completed_at },
      );
      return {
        job: {
          id: updated.rows[0].id,
          status: updated.rows[0].status,
          completedAt: updated.rows[0].completed_at
            ? new Date(updated.rows[0].completed_at).toISOString()
            : null,
        },
        batchMode:
          settings.rows[0]?.batch_mode === 'auto_on_close'
            ? ('auto_on_close' as const)
            : ('manual' as const),
      };
    });

    if (closed.batchMode !== 'auto_on_close') {
      return {
        ...closed,
        batchId: null,
        batch: null,
        batchError: null,
      };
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
      return {
        ...closed,
        batchId: created.batchId,
        batch,
        batchError: null,
      };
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
