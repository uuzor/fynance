import { Injectable, Logger } from '@nestjs/common';
import { ConvexService } from '../db/convex.service.js';
import { JobberClient, type QueryResult } from '../providers/jobber/jobber.client.js';
import { mapJob } from '../providers/jobber/jobber.mapper.js';
import { JOBS_QUERY } from '../providers/jobber/jobber.queries.js';
import type { JobberConnection, JobberJob } from '../providers/jobber/jobber.types.js';

const PAGE_SIZE = 100;
const MAX_PAGES = 20;
// Convex mutations are transactions. Keep provider pages smaller than the
// GraphQL page so line items and visits cannot push one transaction too large.
const APPLY_BATCH = 25;

export type JobSyncMode = 'backfill' | 'incremental' | 'reconcile' | 'webhook';

export interface JobImportStats {
  fetched: number;
  created: number;
  updated: number;
  skipped: number;
  pages: number;
  cost: number;
  truncated: boolean;
}

interface ApplyBatchResult {
  seen: number;
  created: number;
  updated: number;
  skipped: number;
}

@Injectable()
export class JobberJobSyncService {
  private readonly logger = new Logger(JobberJobSyncService.name);

  constructor(
    private readonly convex: ConvexService,
    private readonly jobber: JobberClient,
  ) {}

  /**
   * Import jobs from Jobber into Convex. Nest owns the provider call and
   * normalisation; Convex owns all tenant writes and the cost summaries.
   */
  async sync(
    orgId: string,
    connectionId: string,
    mode: JobSyncMode = 'backfill',
  ): Promise<JobImportStats> {
    const stats: JobImportStats = {
      fetched: 0,
      created: 0,
      updated: 0,
      skipped: 0,
      pages: 0,
      cost: 0,
      truncated: false,
    };
    const runId = await this.convex.mutation<string>('sync:startRun', {
      orgId,
      connectionId,
      resource: 'jobs',
      mode,
      stats,
    });

    try {
      let after: string | null = null;
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const result: QueryResult<{ jobs: JobberConnection<JobberJob> }> =
          await this.jobber.query<{ jobs: JobberConnection<JobberJob> }>(
            orgId,
            connectionId,
            JOBS_QUERY,
            { first: PAGE_SIZE, after },
          );
        stats.pages += 1;
        stats.cost += result.cost ?? 0;
        const nodes = (result.data.jobs.edges ?? []).map((edge) => edge.node);
        stats.fetched += nodes.length;

        const mapped = nodes.map((node) => mapJob(node));
        for (let index = 0; index < mapped.length; index += APPLY_BATCH) {
          const applied = await this.convex.mutation<ApplyBatchResult>(
            'sync:upsertJobberJobs',
            {
              orgId,
              jobs: mapped.slice(index, index + APPLY_BATCH),
            },
          );
          stats.created += applied.created;
          stats.updated += applied.updated;
          stats.skipped += applied.skipped;
        }

        if (!result.data.jobs.pageInfo?.hasNextPage) break;
        after = result.data.jobs.pageInfo.endCursor;
        if (!after) break;
        if (page === MAX_PAGES - 1) stats.truncated = true;
      }

      await this.convex.mutation('sync:finishRun', {
        orgId,
        runId,
        status: stats.truncated ? 'partial' : 'succeeded',
        stats,
        error: stats.truncated
          ? `stopped after ${MAX_PAGES} pages; more jobs remain`
          : null,
      });
      await this.convex
        .mutation('connections:touchSynced', { orgId, connectionId })
        .catch((error: unknown) => {
          this.logger.warn(
            `job import succeeded but connection timestamp failed: ${(error as Error).message}`,
          );
        });
      return stats;
    } catch (error) {
      try {
        await this.convex.mutation('sync:finishRun', {
          orgId,
          runId,
          status: 'failed',
          stats,
          error: (error as Error).message,
        });
      } catch (finishError) {
        this.logger.error(
          `could not record failed job import: ${(finishError as Error).message}`,
        );
      }
      throw error;
    }
  }
}
