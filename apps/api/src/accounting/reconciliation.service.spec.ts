import { BadRequestException } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ConnectionsService } from '../connections/connections.service.js';
import type { DbService } from '../db/db.service.js';
import { QuickBooksReconciliationService } from './reconciliation.service.js';

function buildService(connection: Record<string, unknown> | null) {
  const connections = {
    findConnection: vi.fn().mockResolvedValue(connection),
    findQuickBooksConnection: vi.fn().mockResolvedValue(connection),
  };
  const quickbooks = { listPurchasesPage: vi.fn(), listAttachablesPage: vi.fn() };
  const attachments = { put: vi.fn() };
  const client = {
    query: vi.fn(async (sql: string) => {
      if (sql.includes('select cr.id, cr.source_external_id')) {
        return {
          rows: [
            {
              id: 'c1',
              source_external_id: 'QBO-1',
              amount_cents: 12500,
              allocated_cents: 12500,
              incurred_on: '2026-12-04',
              status: 'matched',
              vendor_name_raw: 'Home Depot',
              vendor_id: 'v1',
              qbo_vendor_id: 'V1',
              description: 'Supply',
              has_receipt: true,
              job_id: 'j1',
              job_label: 'Patio',
              job_number: '1042',
              job_reference: 'REF-1042',
              write_back_status: null,
              write_back_external_id: null,
            },
            {
              id: 'c2',
              source_external_id: 'QBO-2',
              amount_cents: 4200,
              allocated_cents: 0,
              incurred_on: '2026-12-05',
              status: 'unmatched',
              vendor_name_raw: 'Site One',
              vendor_id: null,
              qbo_vendor_id: null,
              description: null,
              has_receipt: false,
              job_id: null,
              job_label: null,
              job_number: null,
              job_reference: null,
              write_back_status: null,
              write_back_external_id: null,
            },
          ],
        };
      }
      if (sql.includes('from sync_run')) {
        return {
          rows: [
            {
              resource: 'purchases',
              status: 'succeeded',
              started_at: '2026-12-27T00:00:00Z',
              finished_at: '2026-12-27T00:00:01Z',
              stats: { fetched: 2, applied: 2 },
              error: null,
            },
          ],
        };
      }
      if (sql.includes('count(*) as count from vendor')) {
        return { rows: [{ count: '2' }] };
      }
      return { rows: [] };
    }),
  };
  const db = {
    withOrg: vi.fn(async (_org: string, callback: (c: typeof client) => Promise<unknown>) =>
      callback(client),
    ),
  };
  const service = new QuickBooksReconciliationService(
    db as unknown as DbService,
    connections as unknown as ConnectionsService,
    quickbooks as never,
    attachments as never,
  );
  return { service, db, connections, quickbooks, client };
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
    const { service } = buildService(qboConnection);
    const report = await service.report('org-1', 'conn-1');
    expect(report.mode).toBe('seeded');
    expect(report.liveEnabled).toBe(false);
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
