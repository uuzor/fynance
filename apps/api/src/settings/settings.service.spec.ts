import { BadRequestException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { DbService } from '../db/db.service.js';
import {
  SETTINGS_DEFAULTS,
  SettingsService,
  normaliseSettingsPatch,
  type OrgSettings,
} from './settings.service.js';

const ORG = 'f1a2b3c4-0000-4000-8000-000000000001';
const ACTOR = 'f1a2b3c4-0000-4000-8000-000000000101';

type QueryCall = { sql: string; params: unknown[] };

function rowFromParams(params: unknown[]) {
  return {
    duplicate_mode: params[1],
    duplicate_window_days: params[2],
    auto_propose_enabled: params[3],
    auto_propose_threshold: String(params[4]),
    ask_threshold: String(params[5]),
    unmatched_after_hours: params[6],
    receipt_required_above_cents: params[7],
    margin_deterioration_pct: String(params[8]),
    quiet_hours_start: params[9],
    quiet_hours_end: params[10],
    reminders_per_day: params[11],
    notification_kinds: JSON.parse(String(params[12])),
    write_off_mode: params[13],
    write_off_requires_reason: params[14],
    batch_mode: params[15],
    default_channel: params[16],
    sms_enabled: params[17],
    whatsapp_enabled: params[18],
    updated_by: params[19],
    updated_at: new Date('2026-12-26T10:00:00.000Z'),
  };
}

function seededRow() {
  return {
    ...rowFromParams([
      ORG,
      'confirm',
      3,
      true,
      0.9,
      0.55,
      24,
      5000,
      80,
      '19:00:00',
      '07:00:00',
      1,
      '{}',
      'write_off',
      true,
      'manual',
      'sms',
      true,
      true,
      ACTOR,
    ]),
  };
}

function fakeDb(handler: (sql: string, params: unknown[]) => unknown): DbService {
  const client = {
    query: async (sql: string, params: unknown[] = []) => handler(sql, params),
  } as unknown as PoolClient;
  return {
    withOrg: async <T>(_org: string, fn: (c: PoolClient) => Promise<T>): Promise<T> => fn(client),
  } as unknown as DbService;
}

describe('normaliseSettingsPatch', () => {
  const current: OrgSettings = { ...SETTINGS_DEFAULTS, notificationKinds: {} };

  it('rejects unknown keys', () => {
    expect(() => normaliseSettingsPatch({ nope: 1 }, current)).toThrow(BadRequestException);
  });

  it('rejects an ask threshold above the auto-propose threshold', () => {
    expect(() =>
      normaliseSettingsPatch({ autoProposeThreshold: 0.5, askThreshold: 0.8 }, current),
    ).toThrow('askThreshold must not exceed autoProposeThreshold');
  });

  it('rejects a disabled default channel', () => {
    expect(() => normaliseSettingsPatch({ smsEnabled: false }, current)).toThrow(
      'defaultChannel is sms but smsEnabled is false',
    );
  });

  it('rejects unknown notification kinds', () => {
    expect(() =>
      normaliseSettingsPatch({ notificationKinds: { surprise: true } }, current),
    ).toThrow('unknown alert type surprise');
  });

  it('returns only the fields that changed', () => {
    const { settings, changed } = normaliseSettingsPatch(
      { duplicateMode: 'auto', remindersPerDay: 2 },
      current,
    );
    expect(settings.duplicateMode).toBe('auto');
    expect(settings.remindersPerDay).toBe(2);
    expect(changed).toEqual({ duplicateMode: 'auto', remindersPerDay: 2 });
  });

  it('normalises HH:MM:SS times and coalesces nothing else', () => {
    const { settings } = normaliseSettingsPatch({ quietHoursStart: '21:30' }, current);
    expect(settings.quietHoursStart).toBe('21:30');
  });
});

describe('SettingsService', () => {
  it('returns defaults when the org has no settings row', async () => {
    const db = fakeDb(() => ({ rows: [], rowCount: 0 }));
    const service = new SettingsService(db);

    await expect(service.get(ORG)).resolves.toMatchObject({
      duplicateMode: 'confirm',
      writeOffMode: 'write_off',
      receiptRequiredAboveCents: 5000,
      updatedAt: null,
    });
  });

  it('maps a settings row into camelCase with numbers and HH:MM times', async () => {
    const db = fakeDb(() => ({ rows: [seededRow()], rowCount: 1 }));
    const service = new SettingsService(db);

    await expect(service.get(ORG)).resolves.toMatchObject({
      duplicateMode: 'confirm',
      autoProposeThreshold: 0.9,
      askThreshold: 0.55,
      quietHoursStart: '19:00',
      quietHoursEnd: '07:00',
      updatedAt: '2026-12-26T10:00:00.000Z',
    });
  });

  it('upserts and audits only the changed fields', async () => {
    const calls: QueryCall[] = [];
    const db = fakeDb((sql, params) => {
      calls.push({ sql, params });
      if (sql.includes('from org_settings')) return { rows: [seededRow()], rowCount: 1 };
      if (sql.includes('from membership')) return { rows: [{ user_id: ACTOR }], rowCount: 1 };
      if (sql.includes('insert into org_settings')) return { rows: [rowFromParams(params)], rowCount: 1 };
      if (sql.includes('insert into audit_log')) return { rows: [], rowCount: 1 };
      throw new Error(`unexpected query: ${sql}`);
    });
    const service = new SettingsService(db);

    const result = await service.update(ORG, { duplicateMode: 'auto', remindersPerDay: 2 });

    expect(result.duplicateMode).toBe('auto');
    expect(result.remindersPerDay).toBe(2);

    const audit = calls.find((call) => call.sql.includes('insert into audit_log'));
    expect(audit).toBeDefined();
    expect(audit?.params[0]).toBe(ORG);
    expect(audit?.params[1]).toBe(ACTOR);
    expect(JSON.parse(String(audit?.params[2]))).toEqual({
      duplicateMode: 'confirm',
      remindersPerDay: 1,
    });
    expect(JSON.parse(String(audit?.params[3]))).toEqual({
      duplicateMode: 'auto',
      remindersPerDay: 2,
    });
  });

  it('does not write or audit when nothing changed', async () => {
    const calls: QueryCall[] = [];
    const db = fakeDb((sql, params) => {
      calls.push({ sql, params });
      if (sql.includes('from org_settings')) return { rows: [seededRow()], rowCount: 1 };
      throw new Error(`unexpected query: ${sql}`);
    });
    const service = new SettingsService(db);

    const result = await service.update(ORG, { duplicateMode: 'confirm' });

    expect(result.duplicateMode).toBe('confirm');
    expect(calls).toHaveLength(1);
  });
});
