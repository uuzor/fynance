import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChannelsService } from '../channels/channels.service.js';
import type { DbService } from '../db/db.service.js';
import { WorkersService } from './workers.service.js';

const ORG_ID = 'f1a2b3c4-0000-4000-8000-000000000001';
const WORKER_ID = 'f1a2b3c4-0000-4000-8000-000000000501';

function asString(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

function fakeDb(options: { duplicatePhone?: boolean; settings?: Partial<{ org_name: string; default_channel: 'sms' | 'whatsapp'; sms_enabled: boolean; whatsapp_enabled: boolean }> } = {}) {
  const workers = new Map<string, { id: string; name: string; phone: string; channel: string }>();
  if (options.duplicatePhone) {
    workers.set('+15125550999', {
      id: WORKER_ID,
      name: 'Existing',
      phone: '+15125550999',
      channel: 'sms',
    });
  }
  const settings = {
    org_name: 'G&M Outdoor',
    default_channel: 'sms' as const,
    sms_enabled: true,
    whatsapp_enabled: true,
    ...options.settings,
  };
  let sequence = 0;

  const handler = async (sql: string, params: unknown[] = []) => {
    if (sql.includes('from worker where phone_e164 = $1')) {
      const phone = asString(params[0]);
      const found = [...workers.values()].find((entry) => entry.phone === phone);
      return { rows: found ? [{ id: found.id }] : [], rowCount: found ? 1 : 0 };
    }
    if (sql.includes('select o.name as org_name')) {
      return { rows: [settings], rowCount: 1 };
    }
    if (sql.includes('insert into worker')) {
      const id = `f1a2b3c4-0000-4000-8000-0000000005${String(++sequence).padStart(2, '0')}`;
      const phone = asString(params[3]);
      if ([...workers.values()].some((entry) => entry.phone === phone)) {
        const error = new Error('duplicate phone') as Error & { code?: string };
        error.code = '23505';
        throw error;
      }
      const worker = {
        id,
        name: asString(params[2]),
        phone,
        channel: asString(params[4]) || 'sms',
      };
      workers.set(phone, worker);
      return { rows: [{ id }], rowCount: 1 };
    }
    if (sql.includes('select w.id, w.display_name, w.phone_e164, o.name as org_name')) {
      const worker = [...workers.values()].find((entry) => entry.id === asString(params[0]));
      if (!worker) return { rows: [], rowCount: 0 };
      return {
        rows: [
          {
            id: worker.id,
            display_name: worker.name,
            phone_e164: worker.phone === 'no-phone' ? null : worker.phone,
            org_name: settings.org_name,
          },
        ],
        rowCount: 1,
      };
    }
    if (sql.includes('update org_onboarding') || sql.includes('from org_onboarding')) {
      return { rows: [], rowCount: 0 };
    }
    return { rows: [], rowCount: 0 };
  };

  const client = { query: handler };
  const db = {
    query: handler,
    withOrg: async (_orgId: string, fn: (c: typeof client) => Promise<unknown>) => fn(client),
  };
  return { db: db as unknown as DbService, workers };
}

function fakeChannels(overrides: Partial<{ sendToWorker: (orgId: string, workerId: string, body: string, options?: { channel?: 'sms' | 'whatsapp' }) => Promise<unknown> }> = {}) {
  const sendToWorker = vi.fn(
    overrides.sendToWorker ??
      (async (_orgId: string, workerId: string, body: string, options?: { channel?: 'sms' | 'whatsapp' }) => ({
        id: 'msg-1',
        workerId,
        channel: options?.channel ?? 'sms',
        delivery: 'sent' as const,
        body,
        at: '2026-01-01T00:00:00.000Z',
        error: null,
      })),
  );
  return {
    channels: { sendToWorker } as unknown as ChannelsService,
    sendToWorker,
  };
}

describe('WorkersService invites', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('adds a manual worker with an E.164 phone and sends an invite', async () => {
    const { db, workers } = fakeDb();
    const { channels, sendToWorker } = fakeChannels();
    const service = new WorkersService(db, channels);
    const result = await service.invite(ORG_ID, {
      name: '  Hank Morales ',
      phone: '(512) 555-0126',
      channel: 'whatsapp',
    });
    expect(result.worker).toMatchObject({
      name: 'Hank Morales',
      phone: '+15125550126',
      channel: 'whatsapp',
      status: 'invited',
    });
    expect(result.invite?.delivery).toBe('sent');
    expect(result.inviteError).toBeNull();
    expect(workers.get('+15125550126')?.name).toBe('Hank Morales');
    expect(sendToWorker).toHaveBeenCalledOnce();
    const [orgId, workerId, body, options] = sendToWorker.mock.calls[0];
    expect(orgId).toBe(ORG_ID);
    expect(workerId).toBe(result.worker.id);
    expect(body).toContain('Hi Hank');
    expect(body).toContain('Reply YES to opt in');
    expect(options).toEqual({ channel: 'whatsapp' });
  });

  it('uses the org default channel and falls back when the requested one is disabled', async () => {
    const { db } = fakeDb({
      settings: { default_channel: 'sms', sms_enabled: false, whatsapp_enabled: true },
    });
    const { channels } = fakeChannels();
    const service = new WorkersService(db, channels);
    const result = await service.invite(ORG_ID, {
      name: 'Theo Park',
      phone: '5125550134',
    });
    expect(result.worker.channel).toBe('whatsapp');
  });

  it('validates name, phone and channel', async () => {
    const { db } = fakeDb({ duplicatePhone: true });
    const { channels, sendToWorker } = fakeChannels();
    const service = new WorkersService(db, channels);
    await expect(service.invite(ORG_ID, { name: '', phone: '5125550134' })).rejects.toThrow(
      'name is required',
    );
    await expect(service.invite(ORG_ID, { name: 'Hank', phone: '' })).rejects.toThrow(
      'phone is required',
    );
    await expect(service.invite(ORG_ID, { name: 'Hank', phone: '12' })).rejects.toThrow(
      'phone must be a valid phone number',
    );
    await expect(
      service.invite(ORG_ID, { name: 'Hank', phone: '5125550134', channel: 'fax' }),
    ).rejects.toThrow('channel must be sms or whatsapp');
    await expect(
      service.invite(ORG_ID, { name: 'Hank', phone: '+15125550999' }),
    ).rejects.toThrow('A worker with this phone number already exists');
    expect(sendToWorker).not.toHaveBeenCalled();
  });

  it('keeps the worker when invite delivery fails and reports the error', async () => {
    const { db, workers } = fakeDb();
    const { channels } = fakeChannels({
      sendToWorker: async () => {
        throw new Error('no enabled channel is available for this worker');
      },
    });
    const service = new WorkersService(db, channels);
    const result = await service.invite(ORG_ID, {
      name: 'Theo Park',
      phone: '5125550134',
    });
    expect(result.worker.id).toBeTruthy();
    expect(result.invite).toBeNull();
    expect(result.inviteError).toBe('no enabled channel is available for this worker');
    expect(workers.has('+15125550134')).toBe(true);
  });

  it('resends an invite to an existing worker', async () => {
    const { db } = fakeDb();
    const { channels, sendToWorker } = fakeChannels();
    const service = new WorkersService(db, channels);
    const created = await service.invite(ORG_ID, {
      name: 'Hank Morales',
      phone: '5125550126',
    });
    const resent = await service.resendInvite(ORG_ID, created.worker.id, 'whatsapp');
    expect(resent.channel).toBe('whatsapp');
    expect(resent.workerId).toBe(created.worker.id);
    expect(sendToWorker).toHaveBeenCalledTimes(2);
  });

  it('rejects resend for unknown workers and workers without a phone', async () => {
    const { db } = fakeDb();
    const { channels } = fakeChannels();
    const service = new WorkersService(db, channels);
    await expect(service.resendInvite(ORG_ID, 'not-a-uuid')).rejects.toThrow(
      'worker not found',
    );
    await expect(
      service.resendInvite(ORG_ID, 'f1a2b3c4-0000-4000-8000-000000000999'),
    ).rejects.toThrow('worker not found');
  });
});
