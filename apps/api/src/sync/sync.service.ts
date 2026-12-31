import { Injectable, Logger, Optional } from '@nestjs/common';
import { AlertsService } from '../alerts/alerts.service.js';
import { ConvexService } from '../db/convex.service.js';
import { CostIngestService } from '../matching/ingest.service.js';
import { JobberClient } from '../providers/jobber/jobber.client.js';
import { mapExpense, mapTimesheet } from '../providers/jobber/jobber.mapper.js';
import {
  EXPENSES_QUERY,
  TIMESHEETS_QUERY,
} from '../providers/jobber/jobber.queries.js';
import type {
  JobberConnection,
  JobberExpense,
  JobberTimesheet,
} from '../providers/jobber/jobber.types.js';
import {
  JobberJobSyncService,
  type JobImportStats,
} from './jobber-jobs.service.js';

const PAGE_SIZE = 100;
const MAX_PAGES = 20;

export type SyncResource = 'jobs' | 'expenses' | 'timesheets';
export type SyncMode = 'backfill' | 'incremental' | 'reconcile' | 'webhook';

export interface SyncStats {
  fetched: number;
  applied: number;
  skipped: number;
  cost: number;
  pages: number;
  truncated: boolean;
}

export interface SyncRunDto {
  id: string;
  resource: string;
  mode: string;
  status: string;
  started_at: string;
  finished_at: string | null;
  stats: unknown;
  error: string | null;
}

type SyncResult = SyncStats | JobImportStats | { error: string };

@Injectable()
export class SyncService {
  private readonly logger = new Logger(SyncService.name);

  constructor(
    private readonly convex: ConvexService,
    private readonly jobber: JobberClient,
    private readonly jobs: JobberJobSyncService,
    @Optional() private readonly ingest?: CostIngestService,
    @Optional() private readonly alerts?: AlertsService,
  ) {}

  async syncAll(
    orgId: string,
    connectionId: string,
    mode: SyncMode = 'backfill',
  ): Promise<Record<SyncResource, SyncResult>> {
    const result: Record<string, SyncResult> = {};
    for (const resource of ['jobs', 'expenses', 'timesheets'] as SyncResource[]) {
      try {
        result[resource] =
          resource === 'jobs'
            ? await this.jobs.sync(orgId, connectionId, mode)
            : await this.sync(orgId, connectionId, resource, mode);
      } catch (error) {
        const message = (error as Error).message;
        this.logger.error(`${resource} sync failed: ${message}`);
        result[resource] = { error: message };
      }
    }

    await this.convex
      .mutation('connections:touchSynced', { orgId, connectionId })
      .catch((error: unknown) => {
        this.logger.warn(
          `sync finished but connection timestamp failed: ${(error as Error).message}`,
        );
      });

    return result as Record<SyncResource, SyncResult>;
  }

  /** One resource, one sync_run row. A failure in one resource never blocks another. */
  async sync(
    orgId: string,
    connectionId: string,
    resource: SyncResource,
    mode: SyncMode = 'backfill',
  ): Promise<SyncStats> {
    if (resource === 'jobs') {
      const result = await this.jobs.sync(orgId, connectionId, mode);
      return {
        fetched: result.fetched,
        applied: result.created + result.updated,
        skipped: result.skipped,
        cost: result.cost,
        pages: result.pages,
        truncated: result.truncated,
      };
    }

    const stats: SyncStats = {
      fetched: 0,
      applied: 0,
      skipped: 0,
      cost: 0,
      pages: 0,
      truncated: false,
    };
    const runId = await this.convex.mutation<string>('sync:startRun', {
      orgId,
      connectionId,
      resource,
      mode,
      stats,
    });

    try {
      let after: string | null = null;
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const result = await this.fetchPage(orgId, connectionId, resource, after);
        stats.pages += 1;
        stats.cost += result.cost ?? 0;
        stats.fetched += result.nodes.length;

        const mapped = result.nodes
          .map((node) =>
            resource === 'expenses'
              ? mapExpense(node as JobberExpense)
              : mapTimesheet(node as JobberTimesheet),
          )
          .filter((node): node is NonNullable<typeof node> => node !== null);

        if (mapped.length > 0) {
          const applied = await this.convex.mutation<{
            seen: number;
            created: number;
            updated: number;
            skipped: number;
          }>(
            resource === 'expenses'
              ? 'sync:upsertJobberExpenses'
              : 'sync:upsertJobberTimesheets',
            {
              orgId,
              [resource === 'expenses' ? 'expenses' : 'timesheets']: mapped,
            },
          );
          stats.applied += applied.created + applied.updated;
          stats.skipped += applied.skipped;
        }

        if (!result.hasNextPage || !result.endCursor) break;
        after = result.endCursor;
        if (page === MAX_PAGES - 1) stats.truncated = true;
      }

      await this.finishRun(
        orgId,
        runId,
        stats.truncated ? 'partial' : 'succeeded',
        stats,
        stats.truncated ? `stopped after ${MAX_PAGES} pages; more rows remain` : undefined,
      );
      await this.afterIngest(orgId, resource);
      return stats;
    } catch (error) {
      await this.finishRun(orgId, runId, 'failed', stats, (error as Error).message);
      throw error;
    }
  }

  async listRuns(orgId: string, connectionId: string): Promise<SyncRunDto[]> {
    return await this.convex.query<SyncRunDto[]>('sync:listRuns', {
      orgId,
      connectionId,
      limit: 25,
    });
  }

  private async fetchPage(
    orgId: string,
    connectionId: string,
    resource: SyncResource,
    after: string | null,
  ): Promise<{
    nodes: unknown[];
    hasNextPage: boolean;
    endCursor: string | null;
    cost: number | null;
  }> {
    const variables = { first: PAGE_SIZE, after };

    if (resource === 'jobs') {
      throw new Error('Jobber jobs are synced by JobberJobSyncService');
    }

    if (resource === 'expenses') {
      const { data, cost } = await this.jobber.query<{
        expenses: JobberConnection<JobberExpense>;
      }>(orgId, connectionId, EXPENSES_QUERY, variables);
      return {
        nodes: (data.expenses.edges ?? []).map((edge) => edge.node),
        hasNextPage: data.expenses.pageInfo?.hasNextPage ?? false,
        endCursor: data.expenses.pageInfo?.endCursor ?? null,
        cost,
      };
    }

    const { data, cost } = await this.jobber.query<{
      timeSheetEntries: JobberConnection<JobberTimesheet>;
    }>(orgId, connectionId, TIMESHEETS_QUERY, variables);
    return {
      nodes: (data.timeSheetEntries.edges ?? []).map((edge) => edge.node),
      hasNextPage: data.timeSheetEntries.pageInfo?.hasNextPage ?? false,
      endCursor: data.timeSheetEntries.pageInfo?.endCursor ?? null,
      cost,
    };
  }

  private async afterIngest(orgId: string, resource: SyncResource): Promise<void> {
    try {
      if (resource === 'expenses' && this.ingest) {
        await this.ingest.sweep(orgId);
      }
      if (this.alerts) {
        await this.alerts.evaluate(orgId);
      }
    } catch (error) {
      // A failed sweep must not turn a successful provider sync into a failure.
      this.logger.warn(
        `${resource} post-ingest work failed: ${(error as Error).message}`,
      );
    }
  }

  private async finishRun(
    orgId: string,
    runId: string,
    status: 'succeeded' | 'partial' | 'failed',
    stats: SyncStats,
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
