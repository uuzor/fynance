import { AlertsService } from './alerts.service.js';
import type { DbService } from '../db/db.service.js';

const ORG = '11111111-1111-1111-1111-111111111111';
const JOB = '22222222-2222-2222-2222-222222222222';
const UNMATCHED = '33333333-3333-3333-3333-333333333333';
const RECEIPT = '44444444-4444-4444-4444-444444444444';
const PRIMARY = '55555555-5555-5555-5555-555555555555';
const DUPLICATE = '66666666-6666-6666-6666-666666666666';

const settings = {
  unmatched_after_hours: 24,
  receipt_required_above_cents: 5000,
  margin_deterioration_pct: '80',
  notification_kinds: {} as Record<string, boolean>,
};

const unmatched = {
  id: UNMATCHED,
  amount_cents: 21240,
  vendor_name_raw: 'Ace Hardware',
  source: 'fsm',
  source_provider: 'jobber',
  source_external_id: 'exp-9001',
  incurred_on: '2026-12-20',
  created_at: '2026-12-20T12:00:00Z',
  age_hours: 72,
};

const receipt = {
  id: RECEIPT,
  amount_cents: 76000,
  vendor_name_raw: 'Home Depot',
  source: 'qbo',
  source_provider: 'quickbooks',
  source_external_id: 'QBO-88150',
  incurred_on: '2026-12-17',
  job_id: JOB,
  job_label: '1050 Maple St',
};

const summary = {
  job_id: JOB,
  estimated_material_cents: 1120000,
  estimated_labour_cents: 720000,
  known_material_cents: 1030000,
  known_labour_cents: 100000,
  approved_change_order_cents: 0,
  margin_pct: '39.67',
  status: 'in_progress',
  job_label: '1042 Johnson',
  invoiced_total_cents: 0,
  pending_change_order_cents: 34000,
};

const duplicate = {
  primary_cost_record_id: PRIMARY,
  duplicate_cost_record_id: DUPLICATE,
  amount_cents: 4175,
  vendor_name_raw: 'Site One',
  primary_source: 'qbo',
  primary_provider: 'quickbooks',
  primary_external_id: 'QBO-88190',
  primary_incurred_on: '2026-12-19',
  duplicate_source: 'qbo',
  duplicate_provider: 'quickbooks',
  duplicate_external_id: 'QBO-88207',
  duplicate_incurred_on: '2026-12-20',
  job_id: JOB,
  job_label: '1058 Willow Creek',
};

function result(rows: unknown[], rowCount = rows.length) {
  return { rows, rowCount } as never;
}

function fakeDb(rows: {
  settings?: unknown;
  unmatched?: unknown[];
  receipt?: unknown[];
  margin?: unknown[];
  unbilled?: unknown[];
  duplicate?: unknown[];
  inserted?: boolean;
}) {
  const calls: { sql: string; params: unknown[] }[] = [];
  const client = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params });
      if (sql.includes('from org_settings'))
        return result([rows.settings ?? settings]);
      if (sql.includes("cr.status = 'unmatched'"))
        return result(rows.unmatched ?? []);
      if (sql.includes('not exists') && sql.includes('from attachment'))
        return result(rows.receipt ?? []);
      if (sql.includes('pending_change_order_cents'))
        return result(rows.unbilled ?? []);
      if (sql.includes('known_material_cents::numeric * 100'))
        return result(rows.margin ?? []);
      if (sql.includes('join cost_record p'))
        return result(rows.duplicate ?? []);
      if (sql.includes('insert into alert'))
        return result([{ inserted: rows.inserted ?? true }]);
      if (sql.includes('update alert')) return result([], 0);
      return result([]);
    }),
  };
  const db = {
    withOrg: vi.fn(async (_org: string, fn: (c: unknown) => Promise<unknown>) =>
      fn(client),
    ),
  };
  return { db, client, calls };
}

describe('AlertsService', () => {
  it('evaluates all five rules with evidence and stable dedupe keys', async () => {
    const { db, client, calls } = fakeDb({
      unmatched: [unmatched],
      receipt: [receipt],
      margin: [summary],
      unbilled: [summary],
      duplicate: [duplicate],
    });
    const service = new AlertsService(db as unknown as DbService);

    const evaluation = await service.evaluate(ORG);

    expect(evaluation.created).toBe(5);
    expect(evaluation.active).toBe(5);
    expect(evaluation.resolved).toBe(0);

    const inserted = calls.filter((call) =>
      call.sql.includes('insert into alert'),
    );
    expect(inserted).toHaveLength(5);
    const types = inserted.map((call) => call.params[1]);
    expect(types).toEqual(
      expect.arrayContaining([
        'unmatched_expense',
        'missing_receipt',
        'margin_deterioration',
        'unbilled_extra',
        'duplicate',
      ]),
    );
    for (const call of inserted) {
      const detail = JSON.parse(String(call.params[8]));
      expect(detail.evidence.length).toBeGreaterThan(0);
      expect(detail.action).toEqual(expect.any(String));
    }
    expect(inserted.map((call) => call.params[6])).toEqual(
      expect.arrayContaining([
        `unmatched:cost:${UNMATCHED}`,
        `receipt:cost:${RECEIPT}`,
        `margin:job:${JOB}`,
        `extra:job:${JOB}`,
        `duplicate:link:${PRIMARY}:${DUPLICATE}`,
      ]),
    );
    expect(client.query).toHaveBeenCalledWith(
      expect.stringContaining('update alert'),
      [ORG, 'unmatched_expense', [`unmatched:cost:${UNMATCHED}`]],
    );
  });

  it('resolves stale alerts when a rule stops matching', async () => {
    const { db, client, calls } = fakeDb({});
    const service = new AlertsService(db as unknown as DbService);

    const evaluation = await service.evaluate(ORG);

    expect(evaluation.active).toBe(0);
    expect(evaluation.created).toBe(0);
    const inserts = calls.filter((call) =>
      call.sql.includes('insert into alert'),
    );
    expect(inserts).toHaveLength(0);
    const resolves = calls.filter((call) => call.sql.includes('update alert'));
    expect(resolves).toHaveLength(5);
    expect(client.query).toHaveBeenCalledWith(
      expect.stringContaining('update alert'),
      [ORG, 'missing_receipt', []],
    );
  });

  it('honours muted notification kinds', async () => {
    const { db, calls } = fakeDb({
      settings: { ...settings, notification_kinds: { duplicate: false } },
      duplicate: [duplicate],
    });
    const service = new AlertsService(db as unknown as DbService);

    const evaluation = await service.evaluate(ORG);

    expect(evaluation.byType.duplicate.muted).toBe(true);
    expect(evaluation.active).toBe(0);
    const duplicateInserts = calls.filter(
      (call) =>
        call.sql.includes('insert into alert') &&
        call.params[1] === 'duplicate',
    );
    expect(duplicateInserts).toHaveLength(0);
  });
});
