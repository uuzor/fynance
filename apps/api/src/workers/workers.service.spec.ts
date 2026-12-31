import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChannelsService } from '../channels/channels.service.js';
import type { ConvexService } from '../db/convex.service.js';
import { WorkersService, type InviteChannel } from './workers.service.js';

const ORG_ID = 'f1a2b3c4-0000-4000-8000-000000000001';
const WORKER_ID = 'f1a2b3c4-0000-4000-8000-000000000501';

interface FakeWorker {
  id: string;
  name: string;
  phone: string;
  channel: InviteChannel;
}

function fakeConvex(
  options: {
    duplicatePhone?: boolean;
    settings?: Partial<{
      org_name: string;
      default_channel: InviteChannel;
      sms_enabled: boolean;
      whatsapp_enabled: boolean;
    }>;
  } = {},
) {
  const workers = new Map<string, FakeWorker>();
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
    default_channel: 'sms' as InviteChannel,
    sms_enabled: true,
    whatsapp_enabled: true,
    ...options.settings,
  };
  let sequence = 0;
  const calls: Array<{ path: string; args: Record<string, unknown> }> = [];

  const query = async (path: string, args: Record<string, unknown>) => {
    calls.push({ path, args });
    if (path === 'workers:resendTarget') {
      const worker = [...workers.values()].find(
        (entry) => entry.id === args.workerId,
      );
      if (!worker) return null;
      return {
        id: worker.id,
        display_name: worker.name,
        phone_e164: worker.phone === 'no-phone' ? null : worker.phone,
        org_name: settings.org_name,
      };
    }
    if (path === 'workers:list') return [];
    throw new Error(`unexpected query: ${path}`);
  };

  const mutation = async (path: string, args: Record<string, unknown>) => {
    calls.push({ path, args });
    if (path !== 'workers:createManual')
      throw new Error(`unexpected mutation: ${path}`);
    const phone = String(args.phone);
    if ([...workers.values()].some((entry) => entry.phone === phone)) {
      throw new Error('A worker with this phone number already exists');
    }
    let channel: InviteChannel =
      (args.requestedChannel as InviteChannel | null) ??
      settings.default_channel;
    if (
      channel === 'sms' &&
      !settings.sms_enabled &&
      settings.whatsapp_enabled
    ) {
      channel = 'whatsapp';
    }
    if (
      channel === 'whatsapp' &&
      !settings.whatsapp_enabled &&
      settings.sms_enabled
    ) {
      channel = 'sms';
    }
    const id = `f1a2b3c4-0000-4000-8000-0000000005${String(++sequence).padStart(2, '0')}`;
    workers.set(phone, { id, name: String(args.name), phone, channel });
    return { id, channel, orgName: settings.org_name };
  };

  return {
    convex: { query, mutation } as unknown as ConvexService,
    workers,
    calls,
  };
}

function fakeChannels(
  overrides: Partial<{
    sendToWorker: (
      orgId: string,
      workerId: string,
      body: string,
      options?: { channel?: InviteChannel },
    ) => Promise<unknown>;
  }> = {},
) {
  const sendToWorker = vi.fn(
    overrides.sendToWorker ??
      (async (
        _orgId: string,
        workerId: string,
        body: string,
        options?: { channel?: InviteChannel },
      ) => ({
        id: 'msg-1',
        workerId,
        channel: options?.channel ?? 'sms',
        delivery: 'sent' as const,
        fallbackReason: null,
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
    const { convex, workers, calls } = fakeConvex();
    const { channels, sendToWorker } = fakeChannels();
    const service = new WorkersService(convex, channels);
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
    expect(calls[0]).toEqual({
      path: 'workers:createManual',
      args: {
        orgId: ORG_ID,
        name: 'Hank Morales',
        phone: '+15125550126',
        requestedChannel: 'whatsapp',
      },
    });
    expect(sendToWorker).toHaveBeenCalledOnce();
    const [orgId, workerId, body, options] = sendToWorker.mock.calls[0];
    expect(orgId).toBe(ORG_ID);
    expect(workerId).toBe(result.worker.id);
    expect(body).toContain('Hi Hank');
    expect(body).toContain('Reply YES to opt in');
    expect(options).toEqual({ channel: 'whatsapp' });
  });

  it('uses the channel Convex resolved from org settings', async () => {
    const { convex } = fakeConvex({
      settings: {
        default_channel: 'sms',
        sms_enabled: false,
        whatsapp_enabled: true,
      },
    });
    const { channels, sendToWorker } = fakeChannels();
    const service = new WorkersService(convex, channels);
    const result = await service.invite(ORG_ID, {
      name: 'Theo Park',
      phone: '5125550134',
    });
    expect(result.worker.channel).toBe('whatsapp');
    expect(sendToWorker.mock.calls[0][3]).toEqual({ channel: 'whatsapp' });
  });

  it('reports when the invite falls back to the other channel', async () => {
    const { convex } = fakeConvex();
    const { channels } = fakeChannels({
      sendToWorker: async (_orgId, workerId, body) => ({
        id: 'msg-2',
        workerId,
        channel: 'sms',
        delivery: 'sent' as const,
        fallbackReason: 'whatsapp_window_closed' as const,
        body,
        at: '2026-01-01T00:00:00.000Z',
        error: null,
      }),
    });
    const service = new WorkersService(convex, channels);
    const result = await service.invite(ORG_ID, {
      name: 'Hank Morales',
      phone: '5125550126',
      channel: 'whatsapp',
    });
    expect(result.invite?.channel).toBe('sms');
    expect(result.invite?.fallbackReason).toBe('whatsapp_window_closed');
  });

  it('validates name, phone and channel', async () => {
    const { convex } = fakeConvex({ duplicatePhone: true });
    const { channels, sendToWorker } = fakeChannels();
    const service = new WorkersService(convex, channels);
    await expect(
      service.invite(ORG_ID, { name: '', phone: '5125550134' }),
    ).rejects.toThrow('name is required');
    await expect(
      service.invite(ORG_ID, { name: 'Hank', phone: '' }),
    ).rejects.toThrow('phone is required');
    await expect(
      service.invite(ORG_ID, { name: 'Hank', phone: '12' }),
    ).rejects.toThrow('phone must be a valid phone number');
    await expect(
      service.invite(ORG_ID, {
        name: 'Hank',
        phone: '5125550134',
        channel: 'fax',
      }),
    ).rejects.toThrow('channel must be sms or whatsapp');
    await expect(
      service.invite(ORG_ID, { name: 'Hank', phone: '+15125550999' }),
    ).rejects.toThrow('A worker with this phone number already exists');
    expect(sendToWorker).not.toHaveBeenCalled();
  });

  it('keeps the worker when invite delivery fails and reports the error', async () => {
    const { convex, workers } = fakeConvex();
    const { channels } = fakeChannels({
      sendToWorker: async () => {
        throw new Error('no enabled channel is available for this worker');
      },
    });
    const service = new WorkersService(convex, channels);
    const result = await service.invite(ORG_ID, {
      name: 'Theo Park',
      phone: '5125550134',
    });
    expect(result.worker.id).toBeTruthy();
    expect(result.invite).toBeNull();
    expect(result.inviteError).toBe(
      'no enabled channel is available for this worker',
    );
    expect(workers.has('+15125550134')).toBe(true);
  });

  it('resends an invite to an existing worker', async () => {
    const { convex } = fakeConvex();
    const { channels, sendToWorker } = fakeChannels();
    const service = new WorkersService(convex, channels);
    const created = await service.invite(ORG_ID, {
      name: 'Hank Morales',
      phone: '5125550126',
    });
    const resent = await service.resendInvite(
      ORG_ID,
      created.worker.id,
      'whatsapp',
    );
    expect(resent.channel).toBe('whatsapp');
    expect(resent.workerId).toBe(created.worker.id);
    expect(sendToWorker).toHaveBeenCalledTimes(2);
  });

  it('rejects resend for unknown workers and workers without a phone', async () => {
    const { convex } = fakeConvex();
    const { channels } = fakeChannels();
    const service = new WorkersService(convex, channels);
    await expect(service.resendInvite(ORG_ID, 'not-a-uuid')).rejects.toThrow(
      'worker not found',
    );
    await expect(
      service.resendInvite(ORG_ID, 'f1a2b3c4-0000-4000-8000-000000000999'),
    ).rejects.toThrow('worker not found');
  });
});
