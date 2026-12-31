import { BadRequestException } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ConnectionsService } from '../connections/connections.service.js';
import type { ConvexService } from '../db/convex.service.js';
import { QuickBooksReconciliationService } from './reconciliation.service.js';

function buildService(connection: Record<string, unknown> | null) {
  const connections = {
    findConnection: vi.fn().mockResolvedValue(connection),
    findQuickBooksConnection: vi.fn().mockResolvedValue(connection),
  };
  const quickbooks = { listPurchasesPage: vi.fn(), listAttachablesPage: vi.fn() };
  const attachments = { put: vi.fn() };
  const convex = {
    query: vi.fn(async (path: string) => {
      if (path === 'reconciliation:report') {
        return {
          generatedAt: '2026-12-27T00:00:00.000Z',
          summary: {
            purchases: 2,
            matchedToJob: 1,
            unmatched: 1,
            missingReceipts: 1,
            vendors: 2,
            vendorLinked: 1,
          },
          lastSync: {
            resource: 'purchases',
            status: 'succeeded',
            startedAt: '2026-12-27T00:00:00.000Z',
            finishedAt: '2026-12-27T00:00:01.000Z',
            stats: { fetched: 2, applied: 2 },
            error: null,
          },
          items: [
            {
              id: 'c1',
              externalId: 'QBO-1',
              amountCents: 12500,
              allocatedCents: 12500,
              incurredOn: '2026-12-04',
              status: 'matched',
              vendor: 'Home Depot',
              vendorLinked: true,
              qboVendorId: 'V1',
              description: 'Supply',
              hasReceipt: true,
              jobId: 'j1',
              jobLabel: 'Patio',
              jobNumber: '1042',
              jobReference: 'REF-1042',
              writeBackStatus: null,
              writeBackExternalId: null,
            },
            {
              id: 'c2',
              externalId: 'QBO-2',
              amountCents: 4200,
              allocatedCents: 0,
              incurredOn: '2026-12-05',
              status: 'unmatched',
              vendor: 'Site One',
              vendorLinked: false,
              qboVendorId: null,
              description: null,
              hasReceipt: false,
              jobId: null,
              jobLabel: null,
              jobNumber: null,
              jobReference: null,
              writeBackStatus: null,
              writeBackExternalId: null,
            },
          ],
        };
      }
      if (path === 'reconciliation:seededAttachmentCount') return 0;
      return null;
    }),
    mutation: vi.fn(),
  };
  const service = new QuickBooksReconciliationService(
    convex as unknown as ConvexService,
    connections as unknown as ConnectionsService,
    quickbooks as never,
    attachments as never,
  );
  return { service, convex, connections, quickbooks };
}

const qboConnection = {
  id: 'conn-1',
  provider: 'quickbooks',
  external_account_id: 'realm-9',
  display_name: 'G&M QuickBooks',
  status: 'active',
  scopes: [],
  capabilities: { expenses: true, expenseWrite: true, receiptAttach: true },
  last_synced_at: null,
};

describe('QuickBooksReconciliationService', () => {
  const original = process.env.QBO_LIVE_ENABLED;
  afterEach(() => {
    if (original === undefined) delete process.env.QBO_LIVE_ENABLED;
    else process.env.QBO_LIVE_ENABLED = original;
  });

  it('rejects unknown resources and non-QuickBooks connections', async () => {
    const { service } = buildService(qboConnection);
    await expect(
      service.syncResource('org-1', 'conn-1', 'jobs' as never),
    ).rejects.toBeInstanceOf(BadRequestException);

    const other = buildService({ ...qboConnection, provider: 'jobber' });
    await expect(
      other.service.syncResource('org-1', 'conn-1', 'purchases'),
    ).rejects.toThrow('QuickBooks connection not found');
  });

  it('never calls Intuit while QBO_LIVE_ENABLED is off', async () => {
    delete process.env.QBO_LIVE_ENABLED;
    const { service, quickbooks } = buildService(qboConnection);
    const report = await service.report('org-1', 'conn-1');
    expect(report.mode).toBe('seeded');
    expect(report.liveEnabled).toBe(false);
    expect(quickbooks.listPurchasesPage).not.toHaveBeenCalled();
  });

  it('summarises reconciliation rows with matched counts and receipt gaps', async () => {
    const { service } = buildService(qboConnection);
    const report = await service.report('org-1', 'conn-1');
    expect(report.connectionId).toBe('conn-1');
    expect(report.realmId).toBe('realm-9');
    expect(report.summary).toEqual({
      purchases: 2,
      matchedToJob: 1,
      unmatched: 1,
      missingReceipts: 1,
      vendors: 2,
      vendorLinked: 1,
    });
    expect(report.items[0]).toMatchObject({
      id: 'c1',
      externalId: 'QBO-1',
      jobId: 'j1',
      hasReceipt: true,
      vendorLinked: true,
    });
    expect(report.lastSync).toMatchObject({
      resource: 'purchases',
      status: 'succeeded',
    });
  });

  it('rejects missing QuickBooks connections', async () => {
    const { service } = buildService(null);
    await expect(service.report('org-1')).rejects.toBeInstanceOf(BadRequestException);
  });
});
