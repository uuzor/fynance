import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { DbService } from '../db/db.service.js';
import {
  MonthExportService,
  monthExportToCsv,
  parseMonth,
  type MonthExport,
} from './month-export.service.js';

function fakeDb() {
  const queries: Array<{ sql: string; params: unknown[] }> = [];
  const client = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      queries.push({ sql, params });
      if (sql.includes('from cost_record cr\n               left join cost_allocation')) {
        return {
          rows: [
            {
              id: 'c1',
              incurred_on: '2026-12-04',
              amount_cents: 12500,
              allocated_cents: 12500,
              vendor_name_raw: 'Home Depot, Inc.',
              description: 'Supply "run"',
              status: 'matched',
              source: 'capture',
              source_provider: 'whatsapp',
              source_external_id: null,
              job_id: 'j1',
              job_label: 'Patio',
              job_number: '1042',
              reference: 'REF-1042',
              write_back_status: 'succeeded',
              external_id: 'Q1',
              reason: null,
            },
          ],
        };
      }
      if (sql.includes("match_method like 'write_off:%'")) {
        return {
          rows: [
            {
              id: 'w1',
              incurred_on: '2026-12-09',
              amount_cents: 4200,
              vendor_name_raw: 'Site One',
              description: 'Edging',
              reason: 'duplicate',
            },
          ],
        };
      }
      if (sql.includes('from job j\n               left join job_cost_summary')) {
        return {
          rows: [
            {
              id: 'j1',
              job_number: '1042',
              reference: 'REF-1042',
              label: 'Patio',
              status: 'completed',
              completed_at: '2026-12-20T15:00:00Z',
              budget_cents: 500000,
              known_cents: 420000,
              variance_cents: 80000,
              margin_pct: '16.00',
            },
          ],
        };
      }
      if (sql.includes('from outbox o')) {
        return {
          rows: [
            {
              batch_id: 'QBO-2612-ABCD',
              trigger: 'manual',
              created_at: '2026-12-21T10:00:00Z',
              entries: 2,
              succeeded: 2,
              needs_attention: 0,
              total_cents: 22500,
              succeeded_cents: 22500,
              quickbooks_ids: ['Q1', 'Q2'],
            },
          ],
        };
      }
      return { rows: [] };
    }),
  };
  const db = {
    withOrg: vi.fn(async (_org: string, callback: (c: typeof client) => Promise<unknown>) =>
      callback(client),
    ),
  };
  return { db, client, queries };
}

describe('parseMonth', () => {
  it('computes inclusive/exclusive month boundaries', () => {
    expect(parseMonth('2026-12')).toEqual({
      month: '2026-12',
      start: '2026-12-01',
      end: '2027-01-01',
    });
    expect(parseMonth('2026-02')).toEqual({
      month: '2026-02',
      start: '2026-02-01',
      end: '2026-03-01',
    });
  });

  it('rejects malformed months', () => {
    expect(() => parseMonth('2026-13')).toThrow(BadRequestException);
    expect(() => parseMonth('December')).toThrow(BadRequestException);
  });
});

describe('MonthExportService', () => {
  it('validates the month before hitting the database', async () => {
    const { db } = fakeDb();
    const service = new MonthExportService(db as unknown as DbService);
    await expect(service.build('org-1', '2026-99')).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(db.withOrg).not.toHaveBeenCalled();
  });

  it('builds costs, written-off items, closed jobs and batch receipts', async () => {
    const { db, queries } = fakeDb();
    const service = new MonthExportService(db as unknown as DbService);
    const result = await service.build('org-1', '2026-12');

    expect(result.month).toBe('2026-12');
    expect(result.period).toEqual({ start: '2026-12-01', end: '2027-01-01' });
    expect(queries).toHaveLength(4);
    expect(queries.every((query) => query.params[0] === '2026-12-01')).toBe(true);
    expect(result.summary).toMatchObject({
      costRecords: 1,
      allocatedCents: 12500,
      writtenOff: 1,
      writtenOffCents: 4200,
      closedJobs: 1,
      batches: 1,
      succeededCents: 22500,
      missingBatches: false,
    });
    expect(result.costs[0]).toMatchObject({
      id: 'c1',
      incurredOn: '2026-12-04',
      jobLabel: 'Patio',
      writeBackStatus: 'succeeded',
      quickBooksId: 'Q1',
    });
    expect(result.writtenOff[0].reason).toBe('duplicate');
    expect(result.closedJobs[0]).toMatchObject({
      id: 'j1',
      budgetCents: 500000,
      knownCents: 420000,
      varianceCents: 80000,
      marginPct: 16,
    });
    expect(result.batches[0].quickBooksIds).toEqual(['Q1', 'Q2']);
  });
});

describe('monthExportToCsv', () => {
  it('writes a header and escapes commas and quotes', () => {
    const data: MonthExport = {
      month: '2026-12',
      period: { start: '2026-12-01', end: '2027-01-01' },
      generatedAt: '2026-12-27T00:00:00.000Z',
      summary: {
        costRecords: 1,
        allocatedCents: 12500,
        writtenOff: 1,
        writtenOffCents: 4200,
        closedJobs: 1,
        batches: 1,
        succeededCents: 22500,
        missingBatches: false,
      },
      costs: [
        {
          id: 'c1',
          incurredOn: '2026-12-04',
          amountCents: 12500,
          allocatedCents: 12500,
          vendor: 'Home Depot, Inc.',
          description: 'Supply "run"',
          status: 'matched',
          source: 'capture',
          sourceProvider: 'whatsapp',
          sourceExternalId: null,
          jobId: 'j1',
          jobLabel: 'Patio',
          jobNumber: '1042',
          reference: 'REF-1042',
          writeBackStatus: 'succeeded',
          quickBooksId: 'Q1',
          reason: null,
        },
      ],
      writtenOff: [
        {
          id: 'w1',
          incurredOn: '2026-12-09',
          amountCents: 4200,
          vendor: 'Site One',
          description: 'Edging',
          reason: 'duplicate',
        },
      ],
      closedJobs: [
        {
          id: 'j1',
          jobNumber: '1042',
          reference: 'REF-1042',
          label: 'Patio',
          status: 'completed',
          completedOn: '2026-12-20',
          budgetCents: 500000,
          knownCents: 420000,
          varianceCents: 80000,
          marginPct: 16,
        },
      ],
      batches: [
        {
          batchId: 'QBO-2612-ABCD',
          trigger: 'manual',
          createdAt: '2026-12-21T10:00:00.000Z',
          entries: 2,
          succeeded: 2,
          needsAttention: 0,
          totalCents: 22500,
          succeededCents: 22500,
          quickBooksIds: ['Q1', 'Q2'],
        },
      ],
    };
    const csv = monthExportToCsv(data);
    const lines = csv.trimEnd().split('\r\n');
    expect(lines[0]).toBe(
      'section,date,job_reference,job_label,vendor,amount_cents,amount,status,write_back_status,quickbooks_id,note',
    );
    expect(csv).toContain('"Home Depot, Inc."');
    expect(csv).toContain('"Supply ""run"""');
    expect(lines.map((line) => line.split(',')[0])).toEqual([
      'section',
      'cost',
      'written_off',
      'closed_job',
      'quickbooks_batch',
    ]);
  });
});
