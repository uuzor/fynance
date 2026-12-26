import type { DbService } from '../db/db.service.js';
import { DuplicatesService } from './duplicates.service.js';

const ORG = '11111111-1111-1111-1111-111111111111';
const COST = '22222222-2222-2222-2222-222222222222';
const OTHER = '33333333-3333-3333-3333-333333333333';

const current = {
  id: COST,
  source: 'fsm',
  amount_cents: '4175',
  incurred_on: '2026-12-20',
  vendor_name_raw: 'Site One',
  created_at: '2026-12-20T12:00:00Z',
  has_attachment: false,
  superseded_by_id: null,
};

const match = {
  id: OTHER,
  source: 'qbo',
  amount_cents: '4175',
  incurred_on: '2026-12-19',
  vendor_name_raw: 'Site One',
  created_at: '2026-12-19T12:00:00Z',
  has_attachment: true,
  superseded_by_id: null,
};

function result(rows: unknown[], rowCount = rows.length) {
  return { rows, rowCount } as never;
}

function fakeDb(mode: 'confirm' | 'auto') {
  const calls: { sql: string; params: unknown[] }[] = [];
  const client = {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      calls.push({ sql, params });
      if (
        sql.includes('cr.superseded_by_id') &&
        sql.includes('where cr.id = $1')
      )
        return result([current]);
      if (sql.includes('from org_settings'))
        return result([{ duplicate_mode: mode, duplicate_window_days: 7 }]);
      if (
        sql.includes('select 1 from cost_record_link') &&
        sql.includes('primary_cost_record_id = $1')
      )
        return result([], 0);
      if (sql.includes('cr.id <> $1')) return result([match]);
      if (sql.includes('insert into cost_record_link'))
        return result([{ id: 'link-1' }]);
      if (sql.includes('insert into alert')) return result([], 1);
      return result([]);
    }),
  };
  const db = {
    withOrg: vi.fn(async (_org: string, fn: (c: unknown) => Promise<unknown>) =>
      fn(client),
    ),
  };
  return { db, calls };
}

describe('DuplicatesService', () => {
  it('uses the configured window and stages a proposed link in confirm mode', async () => {
    const { db, calls } = fakeDb('confirm');
    const service = new DuplicatesService(db as unknown as DbService);

    const detected = await service.detect(ORG, COST);

    expect(detected).toMatchObject({
      linked: true,
      state: 'proposed',
      primaryCostRecordId: OTHER,
      duplicateCostRecordId: COST,
    });
    const matchQuery = calls.find((call) => call.sql.includes('cr.id <> $1'));
    expect(matchQuery?.params[3]).toBe(7);
    const linkQuery = calls.find((call) =>
      call.sql.includes('insert into cost_record_link'),
    );
    expect(linkQuery?.params[3]).toBe('proposed');
    expect(calls.some((call) => call.sql.includes('insert into alert'))).toBe(
      true,
    );
  });

  it('confirms immediately in auto mode and raises no proposed alert', async () => {
    const { db, calls } = fakeDb('auto');
    const service = new DuplicatesService(db as unknown as DbService);

    const detected = await service.detect(ORG, COST);

    expect(detected.state).toBe('confirmed');
    const linkQuery = calls.find((call) =>
      call.sql.includes('insert into cost_record_link'),
    );
    expect(linkQuery?.params[3]).toBe('confirmed');
    expect(calls.some((call) => call.sql.includes('insert into alert'))).toBe(
      false,
    );
  });
});
