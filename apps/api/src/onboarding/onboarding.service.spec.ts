import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ConvexService } from '../db/convex.service.js';
import { OnboardingService, type OnboardingState } from './onboarding.service.js';
import { ONBOARDING_STEPS, type StepStatus } from './step-state.js';

const ORG_ID = 'f1a2b3c4-0000-4000-8000-000000000001';

interface FakeState {
  orgName: string;
  employeeCount: number | null;
  statuses: Record<(typeof ONBOARDING_STEPS)[number], StepStatus>;
  whatsappNumber: string | null;
  completedAt: string | null;
  connections: Array<{ id: string; provider: 'jobber' | 'quickbooks'; display_name: string | null; last_synced_at: string | null }>;
  workerCount: number;
  legacy: boolean;
}

function freshState(options: { legacy?: boolean } = {}): FakeState {
  return {
    orgName: 'New Co',
    employeeCount: null,
    statuses: {
      company: 'pending',
      jobber: 'pending',
      quickbooks: 'pending',
      whatsapp: 'pending',
      team: 'pending',
    },
    whatsappNumber: null,
    completedAt: null,
    connections: [],
    workerCount: 0,
    legacy: options.legacy ?? false,
  };
}

function rollUp(state: FakeState) {
  const all = ONBOARDING_STEPS.every(
    (step) => state.statuses[step] === 'completed' || state.statuses[step] === 'skipped',
  );
  if (all && !state.completedAt) state.completedAt = new Date().toISOString();
}

function build(state: FakeState, config: { jobberConfigured: boolean; quickbooksConfigured: boolean; whatsappConfigured: boolean }): OnboardingState {
  const active = state.connections.filter((row) =>
    ['jobber', 'quickbooks'].includes(row.provider),
  );
  const jobber = active.find((row) => row.provider === 'jobber');
  const quickbooks = active.find((row) => row.provider === 'quickbooks');
  const steps = state.legacy
    ? {
        company: 'completed' as const,
        jobber: 'completed' as const,
        quickbooks: 'completed' as const,
        whatsapp: 'completed' as const,
        team: 'completed' as const,
      }
    : {
        company: state.statuses.company,
        jobber: jobber ? ('completed' as const) : state.statuses.jobber,
        quickbooks: quickbooks ? ('completed' as const) : state.statuses.quickbooks,
        whatsapp: state.statuses.whatsapp,
        team: state.workerCount > 0 ? ('completed' as const) : state.statuses.team,
      };
  const allResolved = ONBOARDING_STEPS.every(
    (step) => steps[step] === 'completed' || steps[step] === 'skipped',
  );
  return {
    orgId: ORG_ID,
    companyName: state.orgName,
    employeeCount: state.employeeCount,
    steps,
    providers: {
      jobber: {
        configured: config.jobberConfigured,
        connected: Boolean(jobber),
        connectionId: jobber?.id ?? null,
        displayName: jobber?.display_name ?? null,
        lastSyncedAt: jobber?.last_synced_at ?? null,
      },
      quickbooks: {
        configured: config.quickbooksConfigured,
        connected: Boolean(quickbooks),
        connectionId: quickbooks?.id ?? null,
        displayName: quickbooks?.display_name ?? null,
        lastSyncedAt: quickbooks?.last_synced_at ?? null,
      },
      whatsapp: { configured: config.whatsappConfigured, phoneNumber: state.whatsappNumber },
    },
    workerCount: state.workerCount,
    completed: state.legacy || state.completedAt !== null || allResolved,
    completedAt: state.completedAt,
  };
}

function fakeConvex(options: { legacy?: boolean } = {}) {
  const state = freshState(options);
  const calls: string[] = [];
  const configFrom = (args: Record<string, unknown>) => ({
    jobberConfigured: Boolean(args.jobberConfigured),
    quickbooksConfigured: Boolean(args.quickbooksConfigured),
    whatsappConfigured: Boolean(args.whatsappConfigured),
  });

  const query = async (path: string, args: Record<string, unknown>) => {
    calls.push(path);
    if (path === 'onboarding:getState') return build(state, configFrom(args));
    throw new Error(`unexpected query: ${path}`);
  };
  const mutation = async (path: string, args: Record<string, unknown>) => {
    calls.push(path);
    if (path === 'onboarding:saveCompany') {
      if (typeof args.companyName === 'string') state.orgName = args.companyName;
      if (args.employeeCount !== undefined) state.employeeCount = args.employeeCount as number | null;
      state.statuses.company = 'completed';
      rollUp(state);
      return build(state, configFrom(args));
    }
    if (path === 'onboarding:skipStep') {
      const step = args.step as (typeof ONBOARDING_STEPS)[number];
      if (state.statuses[step] === 'pending') state.statuses[step] = 'skipped';
      rollUp(state);
      return build(state, configFrom(args));
    }
    if (path === 'onboarding:connectWhatsApp') {
      state.statuses.whatsapp = 'completed';
      if (typeof args.phoneNumber === 'string') state.whatsappNumber = args.phoneNumber;
      rollUp(state);
      return build(state, configFrom(args));
    }
    if (path === 'onboarding:complete') {
      for (const step of ONBOARDING_STEPS) {
        if (state.statuses[step] === 'pending') state.statuses[step] = 'skipped';
      }
      rollUp(state);
      return build(state, configFrom(args));
    }
    throw new Error(`unexpected mutation: ${path}`);
  };

  return { convex: { query, mutation } as unknown as ConvexService, state, calls };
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
    const { convex } = fakeConvex();
    const service = new OnboardingService(convex);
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
    const { convex } = fakeConvex();
    const service = new OnboardingService(convex);
    const state = await service.get(ORG_ID);
    expect(state.providers.jobber.configured).toBe(false);
    expect(state.providers.quickbooks.configured).toBe(false);
    expect(state.providers.whatsapp.configured).toBe(false);
  });

  it('treats orgs without an onboarding row as already complete', async () => {
    const { convex } = fakeConvex({ legacy: true });
    const service = new OnboardingService(convex);
    const state = await service.get(ORG_ID);
    expect(state.completed).toBe(true);
    expect(Object.values(state.steps).every((status) => status === 'completed')).toBe(true);
  });

  it('reflects active connections and workers in step progress', async () => {
    const { convex, state } = fakeConvex();
    state.connections.push({
      id: 'conn-jobber',
      provider: 'jobber',
      display_name: 'Acme Jobber',
      last_synced_at: '2026-01-01T00:00:00.000Z',
    });
    state.workerCount = 2;
    const service = new OnboardingService(convex);
    const next = await service.get(ORG_ID);
    expect(next.providers.jobber.connected).toBe(true);
    expect(next.steps.jobber).toBe('completed');
    expect(next.steps.team).toBe('completed');
    expect(next.workerCount).toBe(2);
    expect(next.completed).toBe(false);
  });

  it('saves company name and employee count, then marks the company step complete', async () => {
    const { convex, state } = fakeConvex();
    const service = new OnboardingService(convex);
    const saved = await service.saveCompany(ORG_ID, {
      companyName: '  Summit Landscape ',
      employeeCount: 12,
    });
    expect(state.orgName).toBe('Summit Landscape');
    expect(saved.companyName).toBe('Summit Landscape');
    expect(saved.employeeCount).toBe(12);
    expect(saved.steps.company).toBe('completed');
    expect(saved.completed).toBe(false);
  });

  it('validates company profile input', async () => {
    const { convex } = fakeConvex();
    const service = new OnboardingService(convex);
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
    const { convex } = fakeConvex();
    const service = new OnboardingService(convex);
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
    const { convex, state } = fakeConvex();
    const service = new OnboardingService(convex);
    await expect(service.connectWhatsApp(ORG_ID, {})).rejects.toThrow(
      'WhatsApp Business is not configured on this server',
    );

    configureProviders();
    const connected = await service.connectWhatsApp(ORG_ID, { phoneNumber: '(512) 555-0123' });
    expect(connected.steps.whatsapp).toBe('completed');
    expect(connected.providers.whatsapp.phoneNumber).toBe('+15125550123');
    expect(state.statuses.whatsapp).toBe('completed');
  });

  it('rolls up completion only when every step is resolved', async () => {
    const { convex, state } = fakeConvex();
    const service = new OnboardingService(convex);
    for (const step of ['company', 'jobber', 'quickbooks', 'whatsapp'] as const) {
      await service.skipStep(ORG_ID, step);
    }
    expect(state.completedAt).toBeNull();
    const done = await service.skipStep(ORG_ID, 'team');
    expect(done.completed).toBe(true);
    expect(done.completedAt).not.toBeNull();
  });

  it('complete skips whatever remains and finishes onboarding', async () => {
    const { convex } = fakeConvex();
    const service = new OnboardingService(convex);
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
