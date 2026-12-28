import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import type { ConvexService } from '../db/convex.service.js';
import {
  SETTINGS_DEFAULTS,
  SettingsService,
  normaliseSettingsPatch,
  type OrgSettings,
} from './settings.service.js';

const ORG = 'f1a2b3c4-0000-4000-8000-000000000001';

const SEEDED: OrgSettings = {
  ...SETTINGS_DEFAULTS,
  notificationKinds: {},
  updatedBy: 'f1a2b3c4-0000-4000-8000-000000000101',
  updatedAt: '2026-12-26T10:00:00.000Z',
};

type Call = { path: string; args: Record<string, unknown> };

function fakeConvex(settings: OrgSettings | null = SEEDED) {
  const calls: Call[] = [];
  const query = async (path: string, args: Record<string, unknown>) => {
    calls.push({ path, args });
    if (path === 'settings:get') return settings ?? { ...SETTINGS_DEFAULTS, notificationKinds: {} };
    throw new Error(`unexpected query: ${path}`);
  };
  const mutation = async (path: string, args: Record<string, unknown>) => {
    calls.push({ path, args });
    if (path === 'settings:update') {
      return {
        ...(args.settings as OrgSettings),
        updatedBy: null,
        updatedAt: '2026-12-26T10:00:00.000Z',
      };
    }
    throw new Error(`unexpected mutation: ${path}`);
  };
  return { convex: { query, mutation } as unknown as ConvexService, calls };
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
    expect(() => normaliseSettingsPatch({ whatsappEnabled: false }, current)).toThrow(
      'defaultChannel is whatsapp but whatsappEnabled is false',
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

  it('accepts the batch, receipt and change-order behavior choices', () => {
    const { settings, changed } = normaliseSettingsPatch(
      {
        batchExecution: 'dry_run',
        receiptFollowUp: 'alert_only',
        changeOrderMode: 'auto_draft',
      },
      current,
    );
    expect(settings.batchExecution).toBe('dry_run');
    expect(settings.receiptFollowUp).toBe('alert_only');
    expect(settings.changeOrderMode).toBe('auto_draft');
    expect(changed).toEqual({
      batchExecution: 'dry_run',
      receiptFollowUp: 'alert_only',
      changeOrderMode: 'auto_draft',
    });
  });

  it('rejects unknown batch, receipt and change-order choices', () => {
    expect(() => normaliseSettingsPatch({ batchExecution: 'pretend' }, current)).toThrow(
      'batchExecution: must be one of auto, live, dry_run',
    );
    expect(() => normaliseSettingsPatch({ receiptFollowUp: 'ignore' }, current)).toThrow(
      'receiptFollowUp: must be one of nudge_sender, alert_only',
    );
    expect(() => normaliseSettingsPatch({ changeOrderMode: 'auto' }, current)).toThrow(
      'changeOrderMode: must be one of manual, auto_draft, off',
    );
  });
});

describe('SettingsService', () => {
  it('returns defaults when the org has no settings row', async () => {
    const { convex } = fakeConvex(null);
    const service = new SettingsService(convex);

    await expect(service.get(ORG)).resolves.toMatchObject({
      duplicateMode: 'confirm',
      writeOffMode: 'write_off',
      receiptRequiredAboveCents: 5000,
      updatedAt: null,
    });
  });

  it('maps Convex settings into the service DTO', async () => {
    const { convex } = fakeConvex();
    const service = new SettingsService(convex);

    await expect(service.get(ORG)).resolves.toMatchObject({
      duplicateMode: 'confirm',
      autoProposeThreshold: 0.9,
      askThreshold: 0.55,
      quietHoursStart: '19:00',
      quietHoursEnd: '07:00',
      updatedAt: '2026-12-26T10:00:00.000Z',
    });
  });

  it('updates through Convex and sends only the changed fields', async () => {
    const { convex, calls } = fakeConvex();
    const service = new SettingsService(convex);

    const result = await service.update(ORG, { duplicateMode: 'auto', remindersPerDay: 2 });

    expect(result.duplicateMode).toBe('auto');
    expect(result.remindersPerDay).toBe(2);

    const update = calls.find((call) => call.path === 'settings:update');
    expect(update?.args).toMatchObject({
      orgId: ORG,
      changed: { duplicateMode: 'auto', remindersPerDay: 2 },
      actorId: null,
    });
    expect((update?.args.settings as OrgSettings).duplicateMode).toBe('auto');
    expect((update?.args.settings as OrgSettings).remindersPerDay).toBe(2);
  });

  it('does not write when nothing changed', async () => {
    const { convex, calls } = fakeConvex();
    const service = new SettingsService(convex);

    const result = await service.update(ORG, { duplicateMode: 'confirm' });

    expect(result.duplicateMode).toBe('confirm');
    expect(calls).toEqual([{ path: 'settings:get', args: { orgId: ORG } }]);
  });
});
