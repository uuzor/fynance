import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ConnectionsService } from '../connections/connections.service.js';
import type { ConvexService } from '../db/convex.service.js';
import type { QuickBooksClient } from '../providers/quickbooks/quickbooks.client.js';
import { WritebackService } from './writeback.service.js';

const ORG = 'f1a2b3c4-0000-4000-8000-000000000001';
const CONNECTION = {
  id: 'f1a2b3c4-0000-4000-8000-000000000701',
  provider: 'quickbooks',
  external_account_id: 'realm-9',
  display_name: 'G&M QuickBooks',
  status: 'active',
  scopes: [],
  capabilities: { expenses: true, expenseWrite: true, receiptAttach: true },
  last_synced_at: null,
};

function outboxContext(overrides: Record<string, unknown> = {}) {
  return {
    outbox_id: 'outbox-1',
    outbox_aggregate_id: 'wb-1',
    outbox_event_type: 'writeback.execute',
    outbox_payload: { batchId: 'QBO-2612-ABCD', writeBackId: 'wb-1', trigger: 'manual' },
    outbox_status: 'pending',
    outbox_attempts: 0,
    write_back_id: 'wb-1',
    cost_record_id: 'cost-1',
    write_back_status: 'approved',
    idempotency_key: 'qbo:purchase.create:cost-1',
    request: {
      PaymentType: 'CreditCard',
      AccountRef: { value: '1' },
      TxnDate: '2026-12-04',
      PrivateNote: 'Fynance cost cost-1',
      Line: [
        {
          DetailType: 'AccountBasedExpenseLineDetail',
          Amount: 125,
          AccountBasedExpenseLineDetail: { AccountRef: { value: '1' } },
        },
      ],
    },
    external_id: null,
    external_sync_token: null,
    attempts: 0,
    last_error: null,
    amount_cents: 12500,
    ...overrides,
  };
}

function setup(options: {
  connection?: unknown;
  context?: Record<string, unknown> | null;
  live?: boolean;
  batchExecution?: 'live' | 'dry_run';
  candidates?: unknown[];
  closeResult?: unknown;
}) {
  const original = process.env.QBO_LIVE_ENABLED;
  if (options.live) process.env.QBO_LIVE_ENABLED = 'true';
  else delete process.env.QBO_LIVE_ENABLED;

  const queries: Array<{ path: string; args: Record<string, unknown> }> = [];
  const mutations: Array<{ path: string; args: Record<string, unknown> }> = [];
  const convex = {
    query: vi.fn(async (path: string, args: Record<string, unknown> = {}) => {
      queries.push({ path, args });
      if (path === 'settings:get') {
        return { batchExecution: options.batchExecution ?? 'live' };
      }
      if (path === 'writeback:liveCandidates') return options.candidates ?? [];
      if (path === 'writeback:outboxPending') {
        return options.context ? ['outbox-1'] : [];
      }
      if (path === 'writeback:outboxContext') return options.context ?? null;
      if (path === 'writeback:outboxAttachments') return [];
      if (path === 'writeback:batchData') return [];
      throw new Error(`unexpected query ${path}`);
    }),
    mutation: vi.fn(async (path: string, args: Record<string, unknown> = {}) => {
      mutations.push({ path, args });
      if (path === 'writeback:createDryRunBatch') {
        return {
          batchId: 'QBO-2612-DRY1',
          approved: 1,
          skipped: 0,
          items: [
            {
              writeBackId: 'wb-1',
              costRecordId: 'cost-1',
              status: 'succeeded',
              externalId: 'DRY-QBO-2612-DRY1-1',
            },
          ],
        };
      }
      if (path === 'writeback:approveLiveBatch') {
        return {
          batchId: args.batchId,
          approved: (args.items as unknown[]).length,
          skipped: 0,
          items: [],
        };
      }
      if (path === 'writeback:closeJob') {
        return (
          options.closeResult ?? {
            job: {
              id: 'f1a2b3c4-0000-4000-8000-000000009999',
              status: 'completed',
              completedAt: '2026-12-27T10:00:00.000Z',
            },
            batchMode: 'manual',
          }
        );
      }
      if (path === 'writeback:retry') {
        return { id: args.writeBackId, status: 'approved' };
      }
      return true;
    }),
  };
  const connections = {
    findQuickBooksConnection: vi.fn().mockResolvedValue(options.connection ?? null),
  };
  const quickbooks = {
    createPurchase: vi.fn().mockResolvedValue({ Id: 'Q-100', SyncToken: '0' }),
    uploadAttachable: vi.fn(),
  };
  const service = new WritebackService(
    convex as unknown as ConvexService,
    connections as unknown as ConnectionsService,
    quickbooks as unknown as QuickBooksClient,
    undefined,
  );
  const restore = () => {
    if (original === undefined) delete process.env.QBO_LIVE_ENABLED;
    else process.env.QBO_LIVE_ENABLED = original;
  };
  return { service, convex, queries, mutations, connections, quickbooks, restore };
}

afterEach(() => {
  delete process.env.QBO_LIVE_ENABLED;
});

describe('WritebackService capability gate', () => {
  it('refuses live batches while QBO_LIVE_ENABLED is off', async () => {
    const { service, restore } = setup({
      connection: CONNECTION,
      live: false,
      batchExecution: 'live',
    });
    try {
      await expect(service.createBatch(ORG)).rejects.toThrow('QBO_LIVE_ENABLED');
    } finally {
      restore();
    }
  });

  it('refuses batches when the connection lacks write capability', async () => {
    const { service, restore } = setup({
      connection: {
        ...CONNECTION,
        capabilities: { expenses: true, expenseWrite: false, receiptAttach: true },
      },
      live: true,
      batchExecution: 'live',
    });
    try {
      await expect(service.createBatch(ORG)).rejects.toThrow(
        'expense write capability',
      );
    } finally {
      restore();
    }
  });

  it('refuses batches when there is no active QuickBooks connection', async () => {
    const { service, restore } = setup({
      connection: null,
      live: true,
      batchExecution: 'live',
    });
    try {
      await expect(service.createBatch(ORG)).rejects.toThrow(
        'QuickBooks connection is not active',
      );
    } finally {
      restore();
    }
  });

  it('creates a dry-run batch without a QuickBooks write capability', async () => {
    const { service, queries, mutations, restore } = setup({
      connection: null,
      live: false,
      batchExecution: 'dry_run',
    });
    try {
      const result = await service.createBatch(ORG);
      expect(result).toMatchObject({
        batchId: 'QBO-2612-DRY1',
        mode: 'dry_run',
        approved: 1,
        capability: { live: false },
      });
      expect(queries.some((query) => query.path === 'settings:get')).toBe(true);
      expect(mutations).toContainEqual(
        expect.objectContaining({
          path: 'writeback:createDryRunBatch',
          args: expect.objectContaining({ orgId: ORG, trigger: 'manual' }),
        }),
      );
    } finally {
      restore();
    }
  });
});

describe('WritebackService.processOutbox', () => {
  it('marks queued work needs_manual instead of faking success when live is off', async () => {
    const { service, quickbooks, mutations, restore } = setup({
      connection: CONNECTION,
      context: outboxContext(),
      live: false,
    });
    try {
      const summary = await service.processOutbox(ORG, 10);
      expect(summary).toMatchObject({
        claimed: 1,
        succeeded: 0,
        needsManual: 1,
        results: [
          {
            status: 'needs_manual',
            error: expect.stringContaining('QBO_LIVE_ENABLED'),
          },
        ],
      });
      expect(quickbooks.createPurchase).not.toHaveBeenCalled();
      expect(mutations).toContainEqual(
        expect.objectContaining({
          path: 'writeback:markTerminal',
          args: expect.objectContaining({
            writeBackId: 'wb-1',
            status: 'needs_manual',
          }),
        }),
      );
    } finally {
      restore();
    }
  });

  it('creates the purchase, marks the outbox dispatched and succeeds', async () => {
    const { service, quickbooks, mutations, restore } = setup({
      connection: CONNECTION,
      context: outboxContext(),
      live: true,
    });
    try {
      const summary = await service.processOutbox(ORG, 10);
      expect(summary).toMatchObject({
        claimed: 1,
        succeeded: 1,
        needsManual: 0,
        results: [
          {
            status: 'succeeded',
            externalId: 'Q-100',
            writeBackId: 'wb-1',
          },
        ],
      });
      expect(quickbooks.createPurchase).toHaveBeenCalledTimes(1);
      const [orgId, connectionId, realmId, draft, requestId] =
        quickbooks.createPurchase.mock.calls[0];
      expect(orgId).toBe(ORG);
      expect(connectionId).toBe(CONNECTION.id);
      expect(realmId).toBe('realm-9');
      expect(draft.Line).toHaveLength(1);
      expect(requestId).toBe('qbo:purchase.create:cost-1');
      expect(mutations.map((call) => call.path)).toEqual(
        expect.arrayContaining(['writeback:markSent', 'writeback:markSucceeded']),
      );
    } finally {
      restore();
    }
  });

  it('reuses an existing external id instead of creating a second purchase', async () => {
    const { service, quickbooks, restore } = setup({
      connection: CONNECTION,
      context: outboxContext({
        write_back_status: 'sent',
        external_id: 'Q-EXISTING',
        external_sync_token: '3',
      }),
      live: true,
    });
    try {
      const summary = await service.processOutbox(ORG, 10);
      expect(summary.succeeded).toBe(1);
      expect(quickbooks.createPurchase).not.toHaveBeenCalled();
    } finally {
      restore();
    }
  });
});

describe('WritebackService.closeJob', () => {
  const JOB = 'f1a2b3c4-0000-4000-8000-000000009999';

  it('closes a job without queuing a batch in manual mode', async () => {
    const { service, mutations, connections, restore } = setup({
      live: false,
      closeResult: {
        job: { id: JOB, status: 'completed', completedAt: '2026-12-27T10:00:00.000Z' },
        batchMode: 'manual',
      },
    });
    try {
      const result = await service.closeJob(ORG, JOB);
      expect(result).toMatchObject({
        job: { id: JOB, status: 'completed' },
        batchMode: 'manual',
        batchId: null,
        batch: null,
        batchError: null,
      });
      expect(connections.findQuickBooksConnection).not.toHaveBeenCalled();
      expect(mutations.some((call) => call.path === 'writeback:approveLiveBatch')).toBe(
        false,
      );
    } finally {
      restore();
    }
  });

  it('closes the job and reports a batch error when auto-on-close cannot write', async () => {
    const { service, connections, quickbooks, restore } = setup({
      connection: CONNECTION,
      live: false,
      batchExecution: 'live',
      closeResult: {
        job: { id: JOB, status: 'completed', completedAt: '2026-12-27T10:00:00.000Z' },
        batchMode: 'auto_on_close',
      },
    });
    try {
      const result = await service.closeJob(ORG, JOB);
      expect(result.batchMode).toBe('auto_on_close');
      expect(result.job.status).toBe('completed');
      expect(result.batchId).toBeNull();
      expect(result.batchError).toContain('QBO_LIVE_ENABLED');
      expect(connections.findQuickBooksConnection).toHaveBeenCalled();
      expect(quickbooks.createPurchase).not.toHaveBeenCalled();
    } finally {
      restore();
    }
  });
});
