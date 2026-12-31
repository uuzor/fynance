import {
  BadRequestException,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { AlertsService } from '../alerts/alerts.service.js';
import { CaptureInterpreter } from '../ai/capture-interpreter.js';
import { AttachmentStore } from '../channels/attachment-store.js';
import { ConnectionsService } from '../connections/connections.service.js';
import { ConvexService } from '../db/convex.service.js';
import { CostIngestService } from '../matching/ingest.service.js';
import { QuickBooksClient } from '../providers/quickbooks/quickbooks.client.js';
import {
  quickBooksLiveEnabled,
  resolveQuickBooksCapabilities,
} from '../providers/quickbooks/quickbooks.capabilities.js';
import {
  mapAttachable,
  mapPurchase,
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
  truncated: boolean;
}

interface ApplyResult {
  id: string;
  created: boolean;
  jobId: string | null;
}

interface SeededPurchaseRow {
  id: string;
  source_external_id: string;
  amount_cents: number;
  incurred_on: string;
  description: string | null;
  vendor_name_raw: string | null;
  qbo_vendor_id: string | null;
  raw: QboPurchase | null;
  lines: Array<{
    line_no: number;
    description: string | null;
    amount_cents: number;
    category: string | null;
    item_external_id: string | null;
  }>;
}

function isoDay(value: string | Date): string {
  return value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
}

@Injectable()
export class QuickBooksReconciliationService {
  private readonly logger = new Logger(QuickBooksReconciliationService.name);

  constructor(
    private readonly convex: ConvexService,
    private readonly connections: ConnectionsService,
    private readonly quickbooks: QuickBooksClient,
    private readonly attachmentStore: AttachmentStore,
    @Optional() private readonly ingest?: CostIngestService,
    @Optional() private readonly alerts?: AlertsService,
    @Optional() private readonly interpreter?: CaptureInterpreter,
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

    await this.convex
      .mutation('connections:touchSynced', { orgId, connectionId })
      .catch((error: unknown) => {
        this.logger.warn(
          `QuickBooks sync finished but connection timestamp failed: ${(error as Error).message}`,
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
    const stats: QuickBooksSyncStats = {
      fetched: 0,
      applied: 0,
      skipped: 0,
      cost: 0,
      pages: 0,
      mode: live ? 'live' : 'seeded',
      truncated: false,
    };
    const since = live
      ? await this.incrementalSince(orgId, connectionId, resource, mode)
      : null;
    const runId = await this.startRun(orgId, connectionId, resource, mode, stats);

    try {
      if (resource === 'purchases') {
        if (live) {
          let latestUpdatedAt: string | null = null;
          for (let page = 0; page < MAX_PAGES; page += 1) {
            const startPosition = page * PAGE_SIZE + 1;
            const nodes = await this.quickbooks.listPurchasesPage(
              orgId,
              connectionId,
              realmId,
              startPosition,
              PAGE_SIZE,
              since,
            );
            stats.pages += 1;
            stats.fetched += nodes.length;
            if (nodes.length === 0) break;
            for (const node of nodes) {
              const mapped = mapPurchase(node);
              if (!mapped) {
                stats.skipped += 1;
                continue;
              }
              const updatedAt = node.MetaData?.LastUpdatedTime;
              if (updatedAt && (!latestUpdatedAt || updatedAt > latestUpdatedAt)) {
                latestUpdatedAt = updatedAt;
              }
              await this.applyPurchase(orgId, mapped);
              stats.applied += 1;
            }
            if (nodes.length < PAGE_SIZE) break;
            if (page === MAX_PAGES - 1) stats.truncated = true;
          }
          if (!stats.truncated) {
            await this.saveCheckpoint(orgId, connectionId, resource, {
              since: latestUpdatedAt ?? new Date().toISOString(),
            });
          }
        } else {
          const purchases = await this.loadSeededPurchases(orgId);
          stats.pages = 1;
          stats.fetched = purchases.length;
          for (const purchase of purchases) {
            await this.applyPurchase(orgId, purchase);
            stats.applied += 1;
          }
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
          if (page === MAX_PAGES - 1) stats.truncated = true;
        }
      } else {
        const seeded = await this.convex.query<number>(
          'reconciliation:seededAttachmentCount',
          { orgId },
        );
        stats.pages = 1;
        stats.fetched = seeded;
        stats.skipped = seeded;
      }

      await this.finishRun(
        orgId,
        runId,
        stats.truncated ? 'partial' : 'succeeded',
        stats,
        stats.truncated ? `stopped after ${MAX_PAGES} pages; more rows remain` : undefined,
      );
      if (live && resource === 'purchases') {
        await this.afterLiveIngest(orgId);
      }
      return stats;
    } catch (error) {
      await this.finishRun(orgId, runId, 'failed', stats, (error as Error).message);
      throw error;
    }
  }

  async applyPurchase(orgId: string, purchase: MappedPurchase): Promise<ApplyResult> {
    return await this.convex.mutation<ApplyResult>('reconciliation:applyPurchase', {
      orgId,
      purchase,
    });
  }

  private async applyAttachable(
    orgId: string,
    connectionId: string,
    node: QboAttachable,
  ): Promise<boolean> {
    const mapped = mapAttachable(node);
    if (!mapped?.targetPurchaseId || !mapped.downloadUri) return false;

    const exists = await this.convex.query<boolean>('reconciliation:purchaseExists', {
      orgId,
      targetPurchaseId: mapped.targetPurchaseId,
    });
    if (!exists) return false;

    const bytes = await this.quickbooks.downloadAttachable(
      orgId,
      connectionId,
      mapped.downloadUri,
    );
    if (bytes.length === 0) return false;
    const stored = await this.attachmentStore.put(bytes, mapped.contentType);
    const facts =
      this.interpreter?.configured === true
        ? await this.interpreter.interpret({
            bytes,
            contentType: mapped.contentType,
            text: [mapped.note, mapped.fileName].filter(Boolean).join('\n'),
          })
        : null;
    return await this.convex.mutation<boolean>('reconciliation:applyAttachable', {
      orgId,
      targetPurchaseId: mapped.targetPurchaseId,
      attachment: {
        storageKey: stored.storageKey,
        contentType: mapped.contentType,
        sizeBytes: stored.sizeBytes,
        sha256: stored.sha256,
      },
      extraction: facts
        ? {
            status: 'extracted',
            extracted: facts,
            model: facts.model,
            extractedAt: new Date().toISOString(),
          }
        : null,
    });
  }

  private async loadSeededPurchases(orgId: string): Promise<MappedPurchase[]> {
    const rows = await this.convex.query<SeededPurchaseRow[]>(
      'reconciliation:seededPurchases',
      { orgId },
    );

    return rows.map((row) => {
      const raw = row.raw && Object.keys(row.raw).length > 0 ? row.raw : null;
      const rawPurchase: QboPurchase =
        raw ??
        ({
          Id: row.source_external_id,
          TotalAmt: Number(row.amount_cents) / 100,
          TxnDate: isoDay(row.incurred_on),
          PrivateNote: row.description,
          EntityRef: row.vendor_name_raw
            ? { name: row.vendor_name_raw, value: row.qbo_vendor_id ?? undefined }
            : null,
        } as QboPurchase);
      const mapped = mapPurchase(rawPurchase);
      const mappedLines: MappedPurchaseLine[] = row.lines.map((line) => ({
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
      }));
      return {
        externalId: row.source_external_id,
        syncToken: mapped?.syncToken ?? null,
        docNumber: mapped?.docNumber ?? null,
        amountCents: Number(row.amount_cents),
        incurredOn: isoDay(row.incurred_on),
        description: row.description,
        vendorName: row.vendor_name_raw,
        vendorExternalId: row.qbo_vendor_id,
        vendorType: mapped?.vendorType ?? null,
        costType: mapped?.costType ?? 'material',
        paymentType: mapped?.paymentType ?? null,
        accountRef: mapped?.accountRef ?? null,
        currency: mapped?.currency ?? 'USD',
        lines: mappedLines.length > 0 ? mappedLines : (mapped?.lines ?? []),
        jobRef: mapped?.jobRef ?? null,
        allJobRefs: mapped?.allJobRefs ?? [],
        raw: rawPurchase,
      };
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
    const data = await this.convex.query<{
      generatedAt: string;
      summary: {
        purchases: number;
        matchedToJob: number;
        unmatched: number;
        missingReceipts: number;
        unverifiedReceipts: number;
        verifiedReceipts: number;
        vendors: number;
        vendorLinked: number;
      };
      lastSync: {
        resource: string;
        status: string;
        startedAt: string;
        finishedAt: string | null;
        stats: unknown;
        error: string | null;
      } | null;
      items: unknown[];
    }>('reconciliation:report', { orgId, connectionId: connection.id });

    return {
      connectionId: connection.id,
      realmId: connection.external_account_id,
      liveEnabled: quickBooksLiveEnabled() && capabilities.readPurchases,
      mode: quickBooksLiveEnabled() && capabilities.readPurchases ? 'live' : 'seeded',
      ...data,
    };
  }

  private async incrementalSince(
    orgId: string,
    connectionId: string,
    resource: QuickBooksSyncResource,
    mode: QuickBooksSyncMode,
  ): Promise<string | null> {
    if (mode !== 'incremental') return null;
    const checkpoint = await this.convex.query<{ lastSuccessAt: string | null } | null>(
      'sync:getCursor',
      { orgId, connectionId, resource },
    );
    if (!checkpoint?.lastSuccessAt) return null;
    const time = Date.parse(checkpoint.lastSuccessAt);
    if (!Number.isFinite(time)) return null;
    // Overlap slightly so a write committed during the previous sync is not lost.
    return new Date(time - 5 * 60 * 1000).toISOString();
  }

  private async saveCheckpoint(
    orgId: string,
    connectionId: string,
    resource: QuickBooksSyncResource,
    cursor: Record<string, unknown>,
  ): Promise<void> {
    await this.convex
      .mutation('sync:saveCursor', {
        orgId,
        connectionId,
        resource,
        cursor,
        status: 'succeeded',
      })
      .catch((error: unknown) => {
        this.logger.warn(
          `QuickBooks ${resource} checkpoint failed: ${(error as Error).message}`,
        );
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
    stats: QuickBooksSyncStats,
  ): Promise<string> {
    return await this.convex.mutation<string>('sync:startRun', {
      orgId,
      connectionId,
      resource,
      mode,
      stats,
    });
  }

  private async finishRun(
    orgId: string,
    runId: string,
    status: 'succeeded' | 'partial' | 'failed',
    stats: QuickBooksSyncStats,
    error?: string,
  ): Promise<void> {
    await this.convex.mutation('sync:finishRun', {
      orgId,
      runId,
      status,
      stats,
      error: error ?? null,
    });
  }
}
