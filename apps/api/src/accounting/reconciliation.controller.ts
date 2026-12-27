import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ConnectionsService } from '../connections/connections.service.js';
import { OrgGuard, OrgId } from '../tenancy/org-context.js';
import {
  quickBooksLiveEnabled,
  resolveQuickBooksCapabilities,
} from '../providers/quickbooks/quickbooks.capabilities.js';
import { QuickBooksReconciliationService } from './reconciliation.service.js';

@Controller('quickbooks')
@UseGuards(OrgGuard)
export class ReconciliationController {
  constructor(
    private readonly reconciliation: QuickBooksReconciliationService,
    private readonly connections: ConnectionsService,
  ) {}

  private async resolveConnection(orgId: string, connectionId?: string) {
    const connection = connectionId
      ? await this.connections.findConnection(orgId, connectionId)
      : await this.connections.findQuickBooksConnection(orgId);
    if (!connection || connection.provider !== 'quickbooks') {
      throw new BadRequestException('QuickBooks connection not found');
    }
    return connection;
  }

  @Get('status')
  async status(@OrgId() orgId: string, @Query('connectionId') connectionId?: string) {
    const connection = await this.resolveConnection(orgId, connectionId);
    const capabilities = resolveQuickBooksCapabilities(connection.capabilities);
    const live = quickBooksLiveEnabled();
    return {
      connected: connection.status === 'active',
      connectionId: connection.id,
      realmId: connection.external_account_id,
      displayName: connection.display_name,
      status: connection.status,
      lastSyncAt: connection.last_synced_at
        ? new Date(connection.last_synced_at).toISOString()
        : null,
      liveEnabled: live,
      mode: live && capabilities.readPurchases ? 'live' : 'seeded',
      capabilities,
    };
  }

  @Get('reconciliation')
  async report(@OrgId() orgId: string, @Query('connectionId') connectionId?: string) {
    return this.reconciliation.report(orgId, connectionId);
  }

  @Post('sync')
  async sync(
    @OrgId() orgId: string,
    @Body()
    body:
      | {
          connectionId?: string;
          mode?: 'backfill' | 'incremental' | 'reconcile' | 'webhook';
        }
      | undefined,
  ) {
    const connection = await this.resolveConnection(orgId, body?.connectionId);
    const mode = body?.mode ?? 'backfill';
    if (!['backfill', 'incremental', 'reconcile', 'webhook'].includes(mode)) {
      throw new BadRequestException('unknown QuickBooks sync mode');
    }
    const result = await this.reconciliation.syncAll(orgId, connection.id, mode);
    return {
      connectionId: connection.id,
      mode,
      result,
      reconciliation: await this.reconciliation.report(orgId, connection.id),
    };
  }
}
