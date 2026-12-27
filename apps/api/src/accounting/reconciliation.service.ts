import {
  BadRequestException,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import type { PoolClient } from 'pg';
import { AlertsService } from '../alerts/alerts.service.js';
import { AttachmentStore } from '../channels/attachment-store.js';
import { ConnectionsService } from '../connections/connections.service.js';
import { DbService } from '../db/db.service.js';
import { CostIngestService } from '../matching/ingest.service.js';
import { QuickBooksClient } from '../providers/quickbooks/quickbooks.client.js';
import {
  quickBooksLiveEnabled,
  resolveQuickBooksCapabilities,
} from '../providers/quickbooks/quickbooks.capabilities.js';
import {
  mapAttachable,
  mapPurchase,
  normaliseVendorName,
  type MappedPurchase,
  type MappedPurchaseLine,
} from '../providers/quickbooks/quickbooks.mapper.js';
import type {
  QboAttachable,
  QboPurchase,
} from '../providers/quickbooks/quickbooks.types.js';

const PAGE_SIZE = 100;
const MAX_PAGES = 20;

export type QuickBooksSyncResource = 'purchases' | 'attachables';
export type QuickBooksSyncMode =
  | 'backfill'
  | 'incremental'
  | 'reconcile'
  | 'webhook';

export interface QuickBooksSyncStats {
  fetched: number;
  applied: number;
  skipped: number;
  cost: number;
  pages: number;
  mode: 'live' | 'seeded';
}

interface SeededPurchaseRow {
  id: string;
  source_external_id: string;
  amount_cents: number;
  incurred_on: string | Date;
  description: string | null;
  vendor_name_raw: string | null;
  qbo_vendor_id: string | null;
  raw: QboPurchase | null;
}

interface SeededLineRow {
  cost_record_id: string;
  line_no: number;
  description: string | null;
  amount_cents: number;
  category: string | null;
  item_external_id: string | null;
}

function isoDay(value: string | Date): string {
  return value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
}

interface ApplyResult {
  id: string;
  created: boolean;
  jobId: string | null;
}

@Injectable()
export class QuickBooksReconciliationService {
  private readonly logger = new Logger(QuickBooksReconciliationService.name);

  constructor(
    private readonly db: DbService,
    private readonly connections: ConnectionsService,
    private readonly quickbooks: QuickBooksClient,
    private readonly attachmentStore: AttachmentStore,
    @Optional() private readonly ingest?: CostIngestService,
    @Optional() private readonly alerts?: AlertsService,
  ) {}

  async syncAll(
    orgId: string,
    connectionId: string,
    mode: QuickBooksSyncMode = 'backfill',
  ): Promise<Record<QuickBooksSyncResource, QuickBooksSyncStats | { error: string }>> {
    const result: Record<string, QuickBooksSyncStats | { error: string }> = {};
    for (const resource of ['purchases', 'attachables'] as QuickBooksSyncResource[]) {
      try {
        result[resource] = await this.syncResource(orgId, connectionId, resource, mode);
      } catch (error) {
        const message = (error as Error).message;
        this.logger.error(`QuickBooks ${resource} sync failed: ${message}`);
        result[resource] = { error: message };
      }
    }

    await this.db.withOrg(orgId, async (client) => {
      await client.query(
        'update connection set last_synced_at = now() where id = $1',
        [connectionId],
      );
    });
    return result;
  }

  async syncResource(
    orgId: string,
    connectionId: string,
    resource: QuickBooksSyncResource,
    mode: QuickBooksSyncMode = 'backfill',
  ): Promise<QuickBooksSyncStats> {
    if (!['purchases', 'attachables'].includes(resource)) {
      throw new BadRequestException('unknown QuickBooks resource');
    }
    const connection = await this.connections.findConnection(orgId, connectionId);
    if (!connection || connection.provider !== 'quickbooks') {
      throw new BadRequestException('QuickBooks connection not found');
    }
    if (connection.status !== 'active') {
      throw new BadRequestException('QuickBooks connection is not active');
    }

    const capabilities = resolveQuickBooksCapabilities(connection.capabilities);
    const live = quickBooksLiveEnabled() && capabilities.readPurchases;
    const realmId = connection.external_account_id;
    const runId = await this.startRun(orgId, connectionId, resource, mode);
    const stats: QuickBooksSyncStats = {
      fetched: 0,
      applied: 0,
      skipped: 0,
      cost: 0,
      pages: 0,
      mode: live ? 'live' : 'seeded',
    };

    try {
      if (resource === 'purchases') {
        if (live) {
          for (let page = 0; page < MAX_PAGES; page += 1) {
            const startPosition = page * PAGE_SIZE + 1;
            const nodes = await this.quickbooks.listPurchasesPage(
              orgId,
              connectionId,
              realmId,
              startPosition,
              PAGE_SIZE,
            );
            stats.pages += 1;
            stats.fetched += nodes.length;
            if (nodes.length === 0) break;
            await this.db.withOrg(orgId, async (client) => {
              for (const node of nodes) {
                const mapped = mapPurchase(node);
                if (!mapped) {
                  stats.skipped += 1;
                  continue;
                }
                await this.applyPurchaseInTx(client, orgId, mapped);
                stats.applied += 1;
              }
            });
            if (nodes.length < PAGE_SIZE) break;
          }
        } else {
          const purchases = await this.loadSeededPurchases(orgId);
          stats.pages = 1;
          stats.fetched = purchases.length;
          await this.db.withOrg(orgId, async (client) => {
            for (const purchase of purchases) {
              await this.applyPurchaseInTx(client, orgId, purchase);
              stats.applied += 1;
            }
          });
        }
      } else if (live) {
        for (let page = 0; page < MAX_PAGES; page += 1) {
          const startPosition = page * PAGE_SIZE + 1;
          const nodes = await this.quickbooks.listAttachablesPage(
            orgId,
            connectionId,
            realmId,
            startPosition,
            PAGE_SIZE,
          );
          stats.pages += 1;
          stats.fetched += nodes.length;
          if (nodes.length === 0) break;
          for (const node of nodes) {
            const applied = await this.applyAttachable(orgId, connectionId, node);
            if (applied) stats.applied += 1;
            else stats.skipped += 1;
          }
          if (nodes.length < PAGE_SIZE) break;
        }
      } else {
        // Seeded mode keeps the receipt files that already arrived with the
        // seed; there is no provider call to make.
        const seeded = await this.db.withOrg(orgId, async (client) => {
          const result = await client.query<{ count: string }>(
            `select count(*) as count from attachment where source = 'qbo'`,
          );
          return Number(result.rows[0]?.count ?? 0);
        });
        stats.pages = 1;
        stats.fetched = seeded;
        stats.skipped = seeded;
      }

      await this.finishRun(orgId, runId, 'succeeded', stats);
      if (live && resource === 'purchases') {
        await this.afterLiveIngest(orgId);
      }
      return stats;
    } catch (error) {
      await this.finishRun(orgId, runId, 'failed', stats, (error as Error).message);
      throw error;
    }
  }

  async applyPurchase(
    orgId: string,
    purchase: MappedPurchase,
  ): Promise<ApplyResult> {
    return this.db.withOrg(orgId, (client) =>
      this.applyPurchaseInTx(client, orgId, purchase),
    );
  }

  private async applyPurchaseInTx(
    client: PoolClient,
    orgId: string,
    purchase: MappedPurchase,
  ): Promise<ApplyResult> {
    let vendorId: string | null = null;
    if (purchase.vendorName?.trim()) {
      const normalized = normaliseVendorName(purchase.vendorName);
      const vendor = await client.query<{ id: string }>(
        `insert into vendor (org_id, name, normalized_name, default_cost_type, qbo_vendor_id)
         values ($1, $2, $3, 'material', $4)
         on conflict (org_id, normalized_name) do update
           set name = excluded.name,
               qbo_vendor_id = coalesce(excluded.qbo_vendor_id, vendor.qbo_vendor_id)
         returning id`,
        [orgId, purchase.vendorName.trim(), normalized, purchase.vendorExternalId],
      );
      vendorId = vendor.rows[0]?.id ?? null;
    } else if (purchase.vendorExternalId) {
      const vendor = await client.query<{ id: string }>(
        `select id from vendor where org_id = $1 and qbo_vendor_id = $2 limit 1`,
        [orgId, purchase.vendorExternalId],
      );
      vendorId = vendor.rows[0]?.id ?? null;
    }

    const ingestKey = `qbo:purchase:${purchase.externalId}`;
    const existing = await client.query<{
      id: string;
      amount_cents: number;
      allocated_cents: number;
    }>(
      `select id, amount_cents, allocated_cents
         from cost_record
        where org_id = $1
          and (ingest_key = $2
               or (source_provider = 'quickbooks' and source_external_id = $3))
        limit 1
        for update`,
      [orgId, ingestKey, purchase.externalId],
    );
    const previous = existing.rows[0] ?? null;
    const amountCents =
      previous && Number(previous.allocated_cents) > purchase.amountCents
        ? Number(previous.amount_cents)
        : purchase.amountCents;

    let recordId: string;
    if (previous) {
      await client.query(
        `update cost_record
            set source = 'qbo',
                source_provider = 'quickbooks',
                source_external_id = $2,
                cost_type = 'material',
                amount_cents = $3,
                currency = $4,
                vendor_id = coalesce($5, vendor_id),
                vendor_name_raw = coalesce($6, vendor_name_raw),
                description = coalesce($7, description),
                incurred_on = $8,
                raw = $9,
                updated_at = now()
          where id = $1`,
        [
          previous.id,
          purchase.externalId,
          amountCents,
          purchase.currency ?? 'USD',
          vendorId,
          purchase.vendorName,
          purchase.description,
          purchase.incurredOn,
          purchase.raw ? JSON.stringify(purchase.raw) : null,
        ],
      );
      recordId = previous.id;
    } else {
      const inserted = await client.query<{ id: string }>(
        `insert into cost_record
           (org_id, source, source_provider, source_external_id, cost_type, amount_cents,
            currency, vendor_id, vendor_name_raw, description, incurred_on, ingest_key, raw)
         values ($1, 'qbo', 'quickbooks', $2, 'material', $3, $4, $5, $6, $7, $8, $9, $10)
         returning id`,
        [
          orgId,
          purchase.externalId,
          amountCents,
          purchase.currency ?? 'USD',
          vendorId,
          purchase.vendorName,
          purchase.description,
          purchase.incurredOn,
          ingestKey,
          purchase.raw ? JSON.stringify(purchase.raw) : null,
        ],
      );
      recordId = inserted.rows[0].id;
    }

    if (purchase.lines.length > 0) {
      await client.query('delete from cost_record_line where cost_record_id = $1', [
        recordId,
      ]);
      for (const [index, line] of purchase.lines.entries()) {
        await client.query(
          `insert into cost_record_line
             (org_id, cost_record_id, line_no, description, quantity, unit, unit_price_cents,
              amount_cents, category, item_external_id)
           values ($1, $2, $3, $4, 1, null, $5, $6, $7, $8)`,
          [
            orgId,
            recordId,
            line.lineNo || index + 1,
            line.description,
            line.amountCents,
            line.amountCents,
            line.accountName ?? line.itemName,
            line.itemRef,
          ],
        );
      }
    }

    let jobId: string | null = null;
    for (const ref of purchase.allJobRefs) {
      const job = await client.query<{ id: string }>(
        `select j.id
           from job j
          where j.org_id = $1
            and (j.source_external_id = $2
                 or j.job_number = $2
                 or j.reference = $2
                 or j.id::text = $2
                 or ($3::text is not null
                     and lower(coalesce(nullif(j.display_name, ''), j.title, '')) = lower($3)))
          order by case
            when j.source_external_id = $2 then 0
            when j.job_number = $2 then 1
            when j.reference = $2 then 2
            else 3
          end, j.id
          limit 1`,
        [orgId, ref.value, ref.name],
      );
      if (job.rows[0]) {
        jobId = job.rows[0].id;
        break;
      }
    }

    if (jobId && amountCents > 0) {
      const existingAllocations = await client.query<{
        job_id: string;
        amount_cents: number;
      }>(
        `select job_id, amount_cents from cost_allocation where cost_record_id = $1`,
        [recordId],
      );
      if (existingAllocations.rows.length === 0) {
        await client.query(
          `insert into cost_allocation (org_id, cost_record_id, job_id, amount_cents)
           values ($1, $2, $3, $4)`,
          [orgId, recordId, jobId, amountCents],
        );
        await client.query(
          `update cost_record
              set match_method = coalesce(match_method, 'provider_link'),
                  confidence = coalesce(confidence, 1.0)
            where id = $1`,
          [recordId],
        );
      } else if (
        existingAllocations.rows.length === 1 &&
        existingAllocations.rows[0].job_id === jobId
      ) {
        await client.query(
          `update cost_allocation
              set amount_cents = $1
            where org_id = $2 and cost_record_id = $3 and job_id = $4`,
          [amountCents, orgId, recordId, jobId],
        );
      }
    }

    return { id: recordId, created: !previous, jobId };
  }

  private async applyAttachable(
    orgId: string,
    connectionId: string,
    node: QboAttachable,
  ): Promise<boolean> {
    const mapped = mapAttachable(node);
    if (!mapped?.targetPurchaseId || !mapped.downloadUri) return false;

    const record = await this.db.withOrg(orgId, async (client) => {
      const result = await client.query<{ id: string }>(
        `select id from cost_record
          where source_provider = 'quickbooks' and source_external_id = $1
          limit 1`,
        [mapped.targetPurchaseId],
      );
      return result.rows[0] ?? null;
    });
    if (!record) return false;

    const bytes = await this.quickbooks.downloadAttachable(
      orgId,
      connectionId,
      mapped.downloadUri,
    );
    if (bytes.length === 0) return false;
    const stored = await this.attachmentStore.put(bytes, mapped.contentType);
    await this.db.withOrg(orgId, async (client) => {
      await client.query(
        `insert into attachment
           (org_id, cost_record_id, source, storage_key, content_type, size_bytes, sha256,
            extraction_status)
         values ($1, $2, 'qbo', $3, $4, $5, $6, 'uploaded')
         on conflict (org_id, sha256) do update
           set cost_record_id = coalesce(excluded.cost_record_id, attachment.cost_record_id)`,
        [
          orgId,
          record.id,
          stored.storageKey,
          mapped.contentType,
          stored.sizeBytes,
          stored.sha256,
        ],
      );
    });
    return true;
  }

  private async loadSeededPurchases(orgId: string): Promise<MappedPurchase[]> {
    return this.db.withOrg(orgId, async (client) => {
      const rows = await client.query<SeededPurchaseRow>(
        `select cr.id, cr.source_external_id, cr.amount_cents, cr.incurred_on,
                cr.description, cr.vendor_name_raw, v.qbo_vendor_id, cr.raw
           from cost_record cr
           left join vendor v on v.id = cr.vendor_id
          where cr.org_id = $1
            and cr.source = 'qbo'
            and cr.source_provider = 'quickbooks'
            and cr.source_external_id is not null
          order by cr.incurred_on, cr.id`,
        [orgId],
      );
      const ids = rows.rows.map((row) => row.id);
      const lines = ids.length
        ? await client.query<SeededLineRow>(
            `select cost_record_id, line_no, description, amount_cents, category,
                    item_external_id
               from cost_record_line
              where cost_record_id = any($1::uuid[])
              order by cost_record_id, line_no, id`,
            [ids],
          )
        : { rows: [] as SeededLineRow[] };
      const byRecord = new Map<string, SeededLineRow[]>();
      for (const line of lines.rows) {
        const list = byRecord.get(line.cost_record_id) ?? [];
        list.push(line);
        byRecord.set(line.cost_record_id, list);
      }

      return rows.rows.map((row) => {
        const raw = row.raw ?? null;
        const rawPurchase: QboPurchase = raw ?? {
          Id: row.source_external_id,
          TotalAmt: Number(row.amount_cents) / 100,
          TxnDate: isoDay(row.incurred_on),
          PrivateNote: row.description,
          EntityRef: row.vendor_name_raw
            ? { name: row.vendor_name_raw, value: row.qbo_vendor_id ?? undefined }
            : null,
        };
        const mapped = mapPurchase(rawPurchase);
        const mappedLines: MappedPurchaseLine[] = (byRecord.get(row.id) ?? []).map(
          (line) => ({
            lineNo: line.line_no,
            description: line.description,
            amountCents: Number(line.amount_cents),
            accountRef: null,
            accountName: line.category,
            itemRef: line.item_external_id,
            itemName: null,
            projectRef: null,
            projectName: null,
            customerRef: null,
            customerName: null,
            raw: line,
          }),
        );
        return {
          externalId: row.source_external_id,
          syncToken: mapped?.syncToken ?? null,
          docNumber: mapped?.docNumber ?? null,
          amountCents: Number(row.amount_cents),
          incurredOn: isoDay(row.incurred_on),
          description: row.description,
          vendorName: row.vendor_name_raw,
          vendorExternalId: row.qbo_vendor_id,
          paymentType: mapped?.paymentType ?? null,
          accountRef: mapped?.accountRef ?? null,
          currency: mapped?.currency ?? 'USD',
          lines: mappedLines.length > 0 ? mappedLines : (mapped?.lines ?? []),
          jobRef: mapped?.jobRef ?? null,
          allJobRefs: mapped?.allJobRefs ?? [],
          // Keep the fixture payload compact while retaining the original raw when it exists.
          raw: rawPurchase,
        };
      });
    });
  }

  async report(orgId: string, connectionId?: string) {
    const connection = connectionId
      ? await this.connections.findConnection(orgId, connectionId)
      : await this.connections.findQuickBooksConnection(orgId);
    if (!connection || connection.provider !== 'quickbooks') {
      throw new BadRequestException('QuickBooks connection not found');
    }
    const capabilities = resolveQuickBooksCapabilities(connection.capabilities);

    return this.db.withOrg(orgId, async (client) => {
      const [rows, runs, vendorCount] = await Promise.all([
        client.query<{
          id: string;
          source_external_id: string | null;
          amount_cents: number;
          allocated_cents: number;
          incurred_on: string | Date;
          status: string;
          vendor_name_raw: string | null;
          vendor_id: string | null;
          qbo_vendor_id: string | null;
          description: string | null;
          has_receipt: boolean;
          job_id: string | null;
          job_label: string | null;
          job_number: string | null;
          job_reference: string | null;
          write_back_status: string | null;
          write_back_external_id: string | null;
        }>(
          `select cr.id, cr.source_external_id, cr.amount_cents, cr.allocated_cents,
                  cr.incurred_on, cr.status::text, cr.vendor_name_raw, v.id as vendor_id,
                  v.qbo_vendor_id, cr.description,
                  exists(select 1 from attachment a where a.cost_record_id = cr.id) as has_receipt,
                  ca.job_id,
                  coalesce(nullif(j.display_name, ''), nullif(j.title, ''), j.job_number,
                           left(j.id::text, 8)) as job_label,
                  j.job_number, j.reference as job_reference,
                  wb.status::text as write_back_status,
                  wb.external_id as write_back_external_id
             from cost_record cr
             left join vendor v on v.id = cr.vendor_id
             left join lateral (
               select job_id from cost_allocation
                where cost_record_id = cr.id
                order by created_at, id limit 1
             ) ca on true
             left join job j on j.id = ca.job_id
             left join lateral (
               select status, external_id from write_back
                where cost_record_id = cr.id
                order by created_at desc limit 1
             ) wb on true
            where cr.source = 'qbo' and cr.source_provider = 'quickbooks'
            order by cr.incurred_on desc, cr.id`,
        ),
        client.query<{
          resource: string;
          status: string;
          started_at: string | Date;
          finished_at: string | Date | null;
          stats: Record<string, unknown>;
          error: string | null;
        }>(
          `select resource, status, started_at, finished_at, stats, error
             from sync_run
            where connection_id = $1
            order by started_at desc, id desc
            limit 1`,
          [connection.id],
        ),
        client.query<{ count: string }>(
          `select count(*) as count from vendor`,
        ),
      ]);

      const items = rows.rows.map((row) => ({
        id: row.id,
        externalId: row.source_external_id,
        amountCents: Number(row.amount_cents),
        allocatedCents: Number(row.allocated_cents),
        incurredOn: isoDay(row.incurred_on),
        status: row.status,
        vendor: row.vendor_name_raw,
        vendorLinked: Boolean(row.vendor_id),
        qboVendorId: row.qbo_vendor_id,
        description: row.description,
        hasReceipt: Boolean(row.has_receipt),
        jobId: row.job_id,
        jobLabel: row.job_label,
        jobNumber: row.job_number,
        jobReference: row.job_reference,
        writeBackStatus: row.write_back_status,
        writeBackExternalId: row.write_back_external_id,
      }));

      return {
        connectionId: connection.id,
        realmId: connection.external_account_id,
        liveEnabled: quickBooksLiveEnabled() && capabilities.readPurchases,
        mode: quickBooksLiveEnabled() && capabilities.readPurchases ? 'live' : 'seeded',
        generatedAt: new Date().toISOString(),
        summary: {
          purchases: items.length,
          matchedToJob: items.filter((item) => item.jobId).length,
          unmatched: items.filter((item) => !item.jobId).length,
          missingReceipts: items.filter((item) => !item.hasReceipt).length,
          vendors: Number(vendorCount.rows[0]?.count ?? 0),
          vendorLinked: items.filter((item) => item.vendorLinked).length,
        },
        lastSync: runs.rows[0]
          ? {
              resource: runs.rows[0].resource,
              status: runs.rows[0].status,
              startedAt: new Date(runs.rows[0].started_at).toISOString(),
              finishedAt: runs.rows[0].finished_at
                ? new Date(runs.rows[0].finished_at).toISOString()
                : null,
              stats: runs.rows[0].stats,
              error: runs.rows[0].error,
            }
          : null,
        items,
      };
    });
  }

  private async afterLiveIngest(orgId: string): Promise<void> {
    try {
      if (this.ingest) await this.ingest.sweep(orgId);
      if (this.alerts) await this.alerts.evaluate(orgId);
    } catch (error) {
      this.logger.warn(
        `QuickBooks post-ingest work failed: ${(error as Error).message}`,
      );
    }
  }

  private async startRun(
    orgId: string,
    connectionId: string,
    resource: QuickBooksSyncResource,
    mode: QuickBooksSyncMode,
  ): Promise<string> {
    return this.db.withOrg(orgId, async (client) => {
      const result = await client.query<{ id: string }>(
        `insert into sync_run (org_id, connection_id, resource, mode)
         values ($1, $2, $3, $4::sync_mode)
         returning id`,
        [orgId, connectionId, resource, mode],
      );
      return result.rows[0].id;
    });
  }

  private async finishRun(
    orgId: string,
    runId: string,
    status: 'succeeded' | 'failed',
    stats: QuickBooksSyncStats,
    error?: string,
  ): Promise<void> {
    await this.db.withOrg(orgId, async (client) => {
      await client.query(
        `update sync_run
            set status = $2, finished_at = now(), stats = $3, error = $4
          where id = $1`,
        [runId, status, JSON.stringify(stats), error ?? null],
      );
    });
  }
}
