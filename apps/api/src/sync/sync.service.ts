import { Injectable, Logger, Optional } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { AlertsService } from '../alerts/alerts.service.js';
import { DbService } from '../db/db.service.js';
import { CostIngestService } from '../matching/ingest.service.js';
import { JobberClient } from '../providers/jobber/jobber.client.js';
import {
  mapExpense,
  mapJob,
  mapTimesheet,
  type MappedJob,
} from '../providers/jobber/jobber.mapper.js';
import {
  EXPENSES_QUERY,
  JOBS_QUERY,
  TIMESHEETS_QUERY,
} from '../providers/jobber/jobber.queries.js';
import type {
  JobberConnection,
  JobberExpense,
  JobberJob,
  JobberTimesheet,
} from '../providers/jobber/jobber.types.js';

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
}

@Injectable()
export class SyncService {
  private readonly logger = new Logger(SyncService.name);

  constructor(
    private readonly db: DbService,
    private readonly jobber: JobberClient,
    @Optional() private readonly ingest?: CostIngestService,
    @Optional() private readonly alerts?: AlertsService,
  ) {}

  async syncAll(
    orgId: string,
    connectionId: string,
    mode: SyncMode = 'backfill',
  ): Promise<Record<SyncResource, SyncStats | { error: string }>> {
    const result: Record<string, SyncStats | { error: string }> = {};
    for (const resource of [
      'jobs',
      'expenses',
      'timesheets',
    ] as SyncResource[]) {
      try {
        result[resource] = await this.sync(orgId, connectionId, resource, mode);
      } catch (error) {
        const message = (error as Error).message;
        this.logger.error(`${resource} sync failed: ${message}`);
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

  /** One resource, one sync_run row. A failure in one resource never blocks another. */
  async sync(
    orgId: string,
    connectionId: string,
    resource: SyncResource,
    mode: SyncMode = 'backfill',
  ): Promise<SyncStats> {
    const runId = await this.startRun(orgId, connectionId, resource, mode);
    const stats: SyncStats = {
      fetched: 0,
      applied: 0,
      skipped: 0,
      cost: 0,
      pages: 0,
    };

    try {
      let after: string | null = null;
      for (let page = 0; page < MAX_PAGES; page += 1) {
        const result = await this.fetchPage(
          orgId,
          connectionId,
          resource,
          after,
        );
        stats.pages += 1;
        stats.cost += result.cost ?? 0;
        stats.fetched += result.nodes.length;

        await this.db.withOrg(orgId, async (client) => {
          for (const node of result.nodes) {
            const applied = await this.applyNode(client, orgId, resource, node);
            if (applied) stats.applied += 1;
            else stats.skipped += 1;
          }
        });

        if (!result.hasNextPage || !result.endCursor) break;
        after = result.endCursor;
      }

      await this.finishRun(orgId, runId, 'succeeded', stats);
      await this.afterIngest(orgId, resource);
      return stats;
    } catch (error) {
      await this.finishRun(
        orgId,
        runId,
        'failed',
        stats,
        (error as Error).message,
      );
      throw error;
    }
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
      const { data, cost } = await this.jobber.query<{
        jobs: JobberConnection<JobberJob>;
      }>(orgId, connectionId, JOBS_QUERY, variables);
      return {
        nodes: (data.jobs.edges ?? []).map((edge) => edge.node),
        hasNextPage: data.jobs.pageInfo?.hasNextPage ?? false,
        endCursor: data.jobs.pageInfo?.endCursor ?? null,
        cost,
      };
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

  private async applyNode(
    client: PoolClient,
    orgId: string,
    resource: SyncResource,
    node: unknown,
  ): Promise<boolean> {
    if (resource === 'jobs')
      return this.applyJob(client, orgId, mapJob(node as JobberJob));
    if (resource === 'expenses') {
      const mapped = mapExpense(node as JobberExpense);
      return mapped ? this.applyExpense(client, orgId, mapped) : false;
    }
    const mapped = mapTimesheet(node as JobberTimesheet);
    return mapped ? this.applyTimesheet(client, orgId, mapped) : false;
  }

  private async applyJob(
    client: PoolClient,
    orgId: string,
    job: MappedJob,
  ): Promise<boolean> {
    let customerId: string | null = null;
    if (job.client) {
      const customer = await client.query<{ id: string }>(
        `insert into customer (org_id, source_provider, source_external_id, display_name)
         values ($1, 'jobber', $2, $3)
         on conflict (org_id, source_provider, source_external_id) do update
           set display_name = excluded.display_name, updated_at = now()
         returning id`,
        [orgId, job.client.externalId, job.client.displayName],
      );
      customerId = customer.rows[0].id;
    }

    let propertyId: string | null = null;
    if (job.property.externalId) {
      const property = await client.query<{ id: string }>(
        `insert into property
           (org_id, source_provider, source_external_id, customer_id, line1, line2, city, region,
            postal_code, country)
         values ($1, 'jobber', $2, $3, $4, $5, $6, $7, $8, $9)
         on conflict (org_id, source_provider, source_external_id) do update
           set customer_id = coalesce(excluded.customer_id, property.customer_id),
               line1 = excluded.line1, line2 = excluded.line2, city = excluded.city,
               region = excluded.region, postal_code = excluded.postal_code,
               country = excluded.country
         returning id`,
        [
          orgId,
          job.property.externalId,
          customerId,
          job.property.line1,
          job.property.line2,
          job.property.city,
          job.property.region,
          job.property.postalCode,
          job.property.country,
        ],
      );
      propertyId = property.rows[0].id;
    }

    const row = await client.query<{ id: string }>(
      `insert into job
         (org_id, source_provider, source_external_id, job_number, title, status, raw_status,
          job_type, customer_id, property_id, start_at, end_at, completed_at, quoted_total_cents,
          invoiced_total_cents, source_updated_at, synced_at, raw)
       values ($1, 'jobber', $2, $3, $4, $5::job_status, $6, $7, $8, $9, $10, $11, $12, $13, $14,
               $15, now(), $16)
       on conflict (org_id, source_provider, source_external_id) do update
         set job_number = excluded.job_number,
             title = excluded.title,
             status = excluded.status,
             raw_status = excluded.raw_status,
             job_type = excluded.job_type,
             customer_id = excluded.customer_id,
             property_id = excluded.property_id,
             start_at = excluded.start_at,
             end_at = excluded.end_at,
             completed_at = excluded.completed_at,
             quoted_total_cents = excluded.quoted_total_cents,
             invoiced_total_cents = excluded.invoiced_total_cents,
             source_updated_at = excluded.source_updated_at,
             synced_at = now(),
             raw = excluded.raw,
             updated_at = now()
       returning id`,
      [
        orgId,
        job.externalId,
        job.jobNumber,
        job.title,
        job.status,
        job.rawStatus,
        job.jobType,
        customerId,
        propertyId,
        job.startAt,
        job.endAt,
        job.completedAt,
        job.quotedTotalCents,
        job.invoicedTotalCents,
        job.sourceUpdatedAt,
        JSON.stringify(job.raw),
      ],
    );
    const jobId = row.rows[0].id;
    await this.replaceEstimateLines(client, orgId, jobId, job);
    await client.query(`select recompute_job_cost_summary($1)`, [jobId]);

    for (const visit of job.visits) {
      await client.query(
        `insert into job_visit
           (org_id, job_id, source_provider, source_external_id, start_at, end_at, status,
            property_id)
         values ($1, $2, 'jobber', $3, $4, $5, $6, $7)
         on conflict (org_id, source_provider, source_external_id) do update
           set start_at = excluded.start_at, end_at = excluded.end_at, status = excluded.status,
               property_id = excluded.property_id`,
        [
          orgId,
          jobId,
          visit.externalId,
          visit.startAt,
          visit.endAt,
          visit.status,
          propertyId,
        ],
      );
    }

    return true;
  }

  private async replaceEstimateLines(
    client: PoolClient,
    orgId: string,
    jobId: string,
    job: MappedJob,
  ): Promise<void> {
    // null means the provider didn't expose line items in this response; keep
    // the existing snapshot rather than erasing it.
    if (job.estimateLines === null) return;

    // Replacing keeps the table in sync with the provider snapshot (deleted
    // lines disappear) while the estimate_line summary trigger refreshes costs.
    await client.query(
      `delete from estimate_line
        where org_id = $1 and job_id = $2 and source_provider = 'jobber'`,
      [orgId, jobId],
    );

    for (const line of job.estimateLines) {
      await client.query(
        `insert into estimate_line
           (org_id, job_id, source_provider, source_external_id, line_type, description,
            quantity, unit, unit_cost_cents, unit_price_cents, total_cents, category,
            item_external_id)
         values ($1, $2, 'jobber', $3, $4::estimate_line_type, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          orgId,
          jobId,
          line.externalId,
          line.lineType,
          line.description,
          line.quantity,
          line.unit,
          line.unitCostCents,
          line.unitPriceCents,
          line.totalCents,
          line.category,
          line.itemExternalId,
        ],
      );
    }
  }

  private async applyExpense(
    client: PoolClient,
    orgId: string,
    expense: {
      externalId: string;
      amountCents: number;
      incurredOn: string;
      description: string | null;
      linkedJobExternalId: string | null;
      raw: unknown;
    },
  ): Promise<boolean> {
    const record = await client.query<{ id: string }>(
      `insert into cost_record
         (org_id, source, source_provider, source_external_id, cost_type, amount_cents,
          description, incurred_on, ingest_key, raw)
       values ($1, 'fsm', 'jobber', $2, 'material', $3, $4, $5, $6, $7)
       on conflict (org_id, ingest_key) do update
         set amount_cents = excluded.amount_cents,
             description = excluded.description,
             incurred_on = excluded.incurred_on,
             raw = excluded.raw,
             updated_at = now()
       returning id`,
      [
        orgId,
        expense.externalId,
        expense.amountCents,
        expense.description,
        expense.incurredOn,
        `jobber:expense:${expense.externalId}`,
        JSON.stringify(expense.raw),
      ],
    );
    const costRecordId = record.rows[0].id;

    if (expense.linkedJobExternalId && expense.amountCents > 0) {
      const job = await client.query<{ id: string }>(
        `select id from job
          where org_id = $1 and source_provider = 'jobber' and source_external_id = $2`,
        [orgId, expense.linkedJobExternalId],
      );
      const jobId = job.rows[0]?.id;
      if (jobId) {
        // The provider link is authoritative: treat it as a confirmed match.
        await client.query(
          `insert into cost_allocation (org_id, cost_record_id, job_id, amount_cents)
           values ($1, $2, $3, $4)
           on conflict (org_id, cost_record_id, job_id) do update
             set amount_cents = excluded.amount_cents`,
          [orgId, costRecordId, jobId, expense.amountCents],
        );
      }
    }

    return true;
  }

  private async applyTimesheet(
    client: PoolClient,
    orgId: string,
    entry: {
      externalId: string;
      minutes: number;
      workDate: string;
      startedAt: string | null;
      endedAt: string | null;
      billRateCents: number | null;
      jobExternalId: string | null;
      worker: { externalId: string; displayName: string } | null;
      raw: unknown;
    },
  ): Promise<boolean> {
    let workerId: string | null = null;
    if (entry.worker) {
      const worker = await client.query<{ id: string }>(
        `insert into worker (org_id, source_provider, source_external_id, display_name)
         values ($1, 'jobber', $2, $3)
         on conflict (org_id, source_provider, source_external_id) do update
           set display_name = excluded.display_name
         returning id`,
        [orgId, entry.worker.externalId, entry.worker.displayName],
      );
      workerId = worker.rows[0].id;
    }

    let jobId: string | null = null;
    if (entry.jobExternalId) {
      const job = await client.query<{ id: string }>(
        `select id from job
          where org_id = $1 and source_provider = 'jobber' and source_external_id = $2`,
        [orgId, entry.jobExternalId],
      );
      jobId = job.rows[0]?.id ?? null;
    }

    await client.query(
      `insert into time_entry
         (org_id, job_id, worker_id, source_provider, source_external_id, work_date, started_at,
          ended_at, minutes, bill_rate_cents, status, ingest_key, raw)
       values ($1, $2, $3, 'jobber', $4, $5, $6, $7, $8, $9, $10::cost_status, $11, $12)
       on conflict (org_id, ingest_key) do update
         set job_id = excluded.job_id,
             worker_id = excluded.worker_id,
             work_date = excluded.work_date,
             started_at = excluded.started_at,
             ended_at = excluded.ended_at,
             minutes = excluded.minutes,
             bill_rate_cents = excluded.bill_rate_cents,
             raw = excluded.raw,
             updated_at = now()`,
      [
        orgId,
        jobId,
        workerId,
        entry.externalId,
        entry.workDate,
        entry.startedAt,
        entry.endedAt,
        entry.minutes,
        entry.billRateCents,
        jobId ? 'matched' : 'unmatched',
        `jobber:timesheet:${entry.externalId}`,
        JSON.stringify(entry.raw),
      ],
    );

    if (jobId && workerId) {
      await client.query(
        `insert into job_worker_day (org_id, job_id, worker_id, work_date, minutes, source)
         values ($1, $2, $3, $4, $5, 'timesheet')
         on conflict (job_id, worker_id, work_date) do nothing`,
        [orgId, jobId, workerId, entry.workDate, entry.minutes],
      );
    }

    return true;
  }

  private async afterIngest(
    orgId: string,
    resource: SyncResource,
  ): Promise<void> {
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

  private async startRun(
    orgId: string,
    connectionId: string,
    resource: SyncResource,
    mode: SyncMode,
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
    stats: SyncStats,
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
