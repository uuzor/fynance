import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DbService } from '../db/db.service.js';
import { OnboardingService } from './onboarding.service.js';

const ORG_ID = 'f1a2b3c4-0000-4000-8000-000000000001';

function asString(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

interface OnboardingRow {
  employee_count: number | null;
  company_status: 'pending' | 'completed' | 'skipped';
  jobber_status: 'pending' | 'completed' | 'skipped';
  quickbooks_status: 'pending' | 'completed' | 'skipped';
  whatsapp_status: 'pending' | 'completed' | 'skipped';
  whatsapp_number: string | null;
  team_status: 'pending' | 'completed' | 'skipped';
  completed_at: Date | null;
}

function freshOnboarding(): OnboardingRow {
  return {
    employee_count: null,
    company_status: 'pending',
    jobber_status: 'pending',
    quickbooks_status: 'pending',
    whatsapp_status: 'pending',
    whatsapp_number: null,
    team_status: 'pending',
    completed_at: null,
  };
}

function fakeDb(options: { legacy?: boolean } = {}) {
  const org = { id: ORG_ID, name: 'New Co' };
  let onboarding: OnboardingRow | null = options.legacy ? null : freshOnboarding();
  const connections: Array<{
    id: string;
    provider: 'jobber' | 'quickbooks';
    display_name: string | null;
    last_synced_at: Date | null;
  }> = [];
  let workerCount = 0;

  const ensure = (): OnboardingRow => {
    onboarding ??= freshOnboarding();
    return onboarding;
  };
  const rollUp = () => {
    const row = onboarding;
    if (!row) return;
    const all = [
      row.company_status,
      row.jobber_status,
      row.quickbooks_status,
      row.whatsapp_status,
      row.team_status,
    ].every((status) => status === 'completed' || status === 'skipped');
    if (all && !row.completed_at) row.completed_at = new Date();
  };

  const handler = async (sql: string, params: unknown[] = []) => {
    if (sql.includes('select o.id, o.name, ob.employee_count')) {
      if (!onboarding) {
        return {
          rows: [
            {
              id: org.id,
              name: org.name,
              employee_count: null,
              company_status: null,
              jobber_status: null,
              quickbooks_status: null,
              whatsapp_status: null,
              whatsapp_number: null,
              team_status: null,
              completed_at: null,
            },
          ],
          rowCount: 1,
        };
      }
      return {
        rows: [{ id: org.id, name: org.name, ...onboarding }],
        rowCount: 1,
      };
    }
    if (sql.includes('select distinct on (provider)')) {
      return { rows: connections, rowCount: connections.length };
    }
    if (sql.includes('select count(*)::int as count from worker')) {
      return { rows: [{ count: workerCount }], rowCount: 1 };
    }
    if (sql.includes('insert into org_onboarding (org_id) values ($1) on conflict')) {
      onboarding ??= freshOnboarding();
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('update org set name = $2')) {
      org.name = asString(params[1]);
      return { rows: [], rowCount: 1 };
    }
    if (/update org_onboarding set employee_count = \$2/.test(sql)) {
      ensure().employee_count = params[1] === null ? null : Number(params[1]);
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes("set whatsapp_status = 'completed'")) {
      const row = ensure();
      row.whatsapp_status = 'completed';
      if (params[1] !== null && params[1] !== undefined) {
        row.whatsapp_number = asString(params[1]);
      }
      return { rows: [], rowCount: 1 };
    }
    const completion = /set (\w+_status) = 'completed'/.exec(sql);
    if (completion) {
      const column = completion[1] as keyof OnboardingRow;
      const row = ensure();
      (row as unknown as Record<string, unknown>)[column] = 'completed';
      if (column === 'company_status') row.completed_at = row.completed_at ?? null;
      return { rows: [], rowCount: 1 };
    }
    const skip = /set (\w+_status) = 'skipped'/.exec(sql);
    if (skip) {
      const column = skip[1] as keyof OnboardingRow;
      const row = ensure();
      if ((row as unknown as Record<string, unknown>)[column] === 'pending') {
        (row as unknown as Record<string, unknown>)[column] = 'skipped';
      }
      return { rows: [], rowCount: 1 };
    }
    if (sql.includes('set completed_at = coalesce(completed_at, now())')) {
      rollUp();
      return { rows: [], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  };

  const client = { query: handler };
  const db = {
    query: handler,
    withOrg: async (_orgId: string, fn: (c: typeof client) => Promise<unknown>) =>
      fn(client),
  };
  return {
    db: db as unknown as DbService,
    org,
    get onboarding() {
      return onboarding;
    },
    connections,
    setWorkers(count: number) {
      workerCount = count;
    },
  };
}

function configureProviders() {
  vi.stubEnv('JOBBER_CLIENT_ID', 'jobber-id');
  vi.stubEnv('JOBBER_CLIENT_SECRET', 'jobber-secret');
  vi.stubEnv('QBO_CLIENT_ID', 'qbo-id');
  vi.stubEnv('QBO_CLIENT_SECRET', 'qbo-secret');
  vi.stubEnv('WHATSAPP_TOKEN', 'wa-token');
  vi.stubEnv('WHATSAPP_PHONE_NUMBER_ID', '123456');
  vi.stubEnv('WHATSAPP_APP_SECRET', 'wa-secret');
}

describe('OnboardingService', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('returns a pending checklist for a new org with provider readiness', async () => {
    configureProviders();
    const fake = fakeDb();
    const service = new OnboardingService(fake.db);
    const state = await service.get(ORG_ID);
    expect(state).toMatchObject({
      orgId: ORG_ID,
      companyName: 'New Co',
      employeeCount: null,
      completed: false,
      workerCount: 0,
    });
    expect(state.steps).toEqual({
      company: 'pending',
      jobber: 'pending',
      quickbooks: 'pending',
      whatsapp: 'pending',
      team: 'pending',
    });
    expect(state.providers.jobber.configured).toBe(true);
    expect(state.providers.quickbooks.configured).toBe(true);
    expect(state.providers.whatsapp.configured).toBe(true);
  });

  it('reports provider configuration flags as false when env is missing', async () => {
    vi.stubEnv('JOBBER_CLIENT_ID', '');
    vi.stubEnv('QBO_CLIENT_ID', '');
    vi.stubEnv('QUICKBOOKS_CLIENT_ID', '');
    vi.stubEnv('WHATSAPP_TOKEN', '');
    const fake = fakeDb();
    const service = new OnboardingService(fake.db);
    const state = await service.get(ORG_ID);
    expect(state.providers.jobber.configured).toBe(false);
    expect(state.providers.quickbooks.configured).toBe(false);
    expect(state.providers.whatsapp.configured).toBe(false);
  });

  it('treats orgs without an onboarding row as already complete', async () => {
    const fake = fakeDb({ legacy: true });
    const service = new OnboardingService(fake.db);
    const state = await service.get(ORG_ID);
    expect(state.completed).toBe(true);
    expect(Object.values(state.steps).every((status) => status === 'completed')).toBe(true);
  });

  it('reflects active connections and workers in step progress', async () => {
    const fake = fakeDb();
    fake.connections.push({
      id: 'conn-jobber',
      provider: 'jobber',
      display_name: 'Acme Jobber',
      last_synced_at: new Date('2026-01-01T00:00:00.000Z'),
    });
    fake.setWorkers(2);
    const service = new OnboardingService(fake.db);
    const state = await service.get(ORG_ID);
    expect(state.providers.jobber.connected).toBe(true);
    expect(state.steps.jobber).toBe('completed');
    expect(state.steps.team).toBe('completed');
    expect(state.workerCount).toBe(2);
    expect(state.completed).toBe(false);
  });

  it('saves company name and employee count, then marks the company step complete', async () => {
    const fake = fakeDb();
    const service = new OnboardingService(fake.db);
    const saved = await service.saveCompany(ORG_ID, {
      companyName: '  Summit Landscape ',
      employeeCount: 12,
    });
    expect(fake.org.name).toBe('Summit Landscape');
    expect(saved.companyName).toBe('Summit Landscape');
    expect(saved.employeeCount).toBe(12);
    expect(saved.steps.company).toBe('completed');
    expect(saved.completed).toBe(false);
  });

  it('validates company profile input', async () => {
    const fake = fakeDb();
    const service = new OnboardingService(fake.db);
    await expect(service.saveCompany(ORG_ID, {})).rejects.toThrow(
      'companyName or employeeCount is required',
    );
    await expect(service.saveCompany(ORG_ID, { companyName: '   ' })).rejects.toThrow(
      'companyName is required',
    );
    await expect(service.saveCompany(ORG_ID, { employeeCount: 0 })).rejects.toThrow(
      'employeeCount must be between 1 and 100000',
    );
    await expect(service.saveCompany(ORG_ID, { employeeCount: 1.5 })).rejects.toThrow(
      'employeeCount must be between 1 and 100000',
    );
  });

  it('skips pending steps without overriding completed ones', async () => {
    const fake = fakeDb();
    const service = new OnboardingService(fake.db);
    const skipped = await service.skipStep(ORG_ID, 'jobber');
    expect(skipped.steps.jobber).toBe('skipped');
    await service.saveCompany(ORG_ID, { companyName: 'Still New Co' });
    const after = await service.skipStep(ORG_ID, 'company');
    expect(after.steps.company).toBe('completed');
    await expect(service.skipStep(ORG_ID, 'bogus')).rejects.toThrow(
      'step must be one of company, jobber, quickbooks, whatsapp, team',
    );
  });

  it('connects WhatsApp only when the server is configured', async () => {
    vi.stubEnv('WHATSAPP_TOKEN', '');
    const fake = fakeDb();
    const service = new OnboardingService(fake.db);
    await expect(service.connectWhatsApp(ORG_ID, {})).rejects.toThrow(
      'WhatsApp Business is not configured on this server',
    );

    configureProviders();
    const connected = await service.connectWhatsApp(ORG_ID, { phoneNumber: '(512) 555-0123' });
    expect(connected.steps.whatsapp).toBe('completed');
    expect(connected.providers.whatsapp.phoneNumber).toBe('+15125550123');
    expect(fake.onboarding?.whatsapp_status).toBe('completed');
  });

  it('rolls up completion only when every step is resolved', async () => {
    const fake = fakeDb();
    const service = new OnboardingService(fake.db);
    for (const step of ['company', 'jobber', 'quickbooks', 'whatsapp']) {
      await service.skipStep(ORG_ID, step);
    }
    expect(fake.onboarding?.completed_at).toBeNull();
    const done = await service.skipStep(ORG_ID, 'team');
    expect(done.completed).toBe(true);
    expect(done.completedAt).not.toBeNull();
  });

  it('complete skips whatever remains and finishes onboarding', async () => {
    const fake = fakeDb();
    const service = new OnboardingService(fake.db);
    await service.saveCompany(ORG_ID, { companyName: 'New Co', employeeCount: 4 });
    const done = await service.complete(ORG_ID);
    expect(done.completed).toBe(true);
    expect(done.steps).toEqual({
      company: 'completed',
      jobber: 'skipped',
      quickbooks: 'skipped',
      whatsapp: 'skipped',
      team: 'skipped',
    });
  });
});
