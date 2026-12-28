import {
  BadRequestException,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { QuickBooksReconciliationService } from '../accounting/reconciliation.service.js';
import { DbService } from '../db/db.service.js';
import { ConnectionsService } from '../connections/connections.service.js';
import { OrgGuard, OrgId } from '../tenancy/org-context.js';
import { JobberJobSyncService } from './jobber-jobs.service.js';
import { SyncService, type SyncMode } from './sync.service.js';

@Controller()
@UseGuards(OrgGuard)
export class SyncController {
  constructor(
    private readonly sync: SyncService,
    private readonly jobberJobs: JobberJobSyncService,
    private readonly connections: ConnectionsService,
    private readonly db: DbService,
    private readonly reconciliation: QuickBooksReconciliationService,
  ) {}

  @Post('connections/:id/sync')
  async run(@OrgId() orgId: string, @Param('id') connectionId: string) {
    const connection = await this.connections.findConnection(orgId, connectionId);
    if (!connection) throw new NotFoundException('connection not found');
    if (connection.provider === 'quickbooks') {
      return this.reconciliation.syncAll(orgId, connectionId, 'backfill');
    }
    if (connection.provider !== 'jobber') {
      return this.sync.syncAll(orgId, connectionId, 'backfill');
    }

    // Jobs are migrated to Convex; expenses and timesheets still use the
    // Postgres path until their own migration lands.
    const result: Record<string, unknown> = {};
    try {
      result.jobs = await this.jobberJobs.sync(orgId, connectionId, 'backfill');
    } catch (error) {
      result.jobs = { error: (error as Error).message };
    }
    for (const resource of ['expenses', 'timesheets'] as const) {
      try {
        result[resource] = await this.sync.sync(orgId, connectionId, resource, 'backfill');
      } catch (error) {
        result[resource] = { error: (error as Error).message };
      }
    }
    return result;
  }

  @Get('connections/:id/runs')
  async runs(@OrgId() orgId: string, @Param('id') connectionId: string) {
    return this.db.withOrg(orgId, async (client) => {
      const result = await client.query(
        `select id, resource, mode::text, status, started_at, finished_at, stats, error
           from sync_run
          where connection_id = $1
          order by started_at desc, id desc
          limit 25`,
        [connectionId],
      );
      return result.rows;
    });
  }

  /** Backfill of one resource, useful while a resource is being debugged. */
  @Post('connections/:id/sync/:resource')
  async runOne(
    @OrgId() orgId: string,
    @Param('id') connectionId: string,
    @Param('resource') resource: string,
    @Query('mode') requestedMode?: string,
  ) {
    const mode: SyncMode =
      requestedMode === 'backfill' ||
      requestedMode === 'incremental' ||
      requestedMode === 'reconcile' ||
      requestedMode === 'webhook'
        ? requestedMode
        : 'incremental';
    const connection = await this.connections.findConnection(orgId, connectionId);
    if (!connection) throw new NotFoundException('connection not found');
    if (connection.provider === 'quickbooks') {
      if (resource !== 'purchases' && resource !== 'attachables') {
        throw new BadRequestException('unknown QuickBooks resource');
      }
      return this.reconciliation.syncResource(
        orgId,
        connectionId,
        resource,
        mode,
      );
    }
    if (!['jobs', 'expenses', 'timesheets'].includes(resource)) {
      throw new BadRequestException('unknown resource');
    }
    if (resource === 'jobs') {
      return this.jobberJobs.sync(orgId, connectionId, mode);
    }
    return this.sync.sync(orgId, connectionId, resource as 'expenses' | 'timesheets', mode);
  }

  @Get('connections/current')
  async current(@OrgId() orgId: string) {
    return this.connections.findJobberConnection(orgId);
  }
}
