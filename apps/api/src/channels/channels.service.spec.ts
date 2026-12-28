import { BadRequestException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ChannelsService } from './channels.service.js';

const openWindow = new Date(Date.now() + 60 * 60 * 1000).toISOString();
const closedWindow = new Date(Date.now() - 60 * 1000).toISOString();

function context(overrides: Record<string, unknown> = {}) {
  return {
    phone_e164: '+15125550100',
    default_channel: 'whatsapp',
    sms_enabled: true,
    whatsapp_enabled: true,
    pending_channel: null,
    preferred_channel: 'whatsapp',
    whatsapp_window_expires_at: openWindow,
    ...overrides,
  };
}

function setup(workerContext: Record<string, unknown>) {
  const send = vi.fn(async () => undefined);
  const convex = {
    query: vi.fn(async (path: string) =>
      path === 'channels:workerContext' ? workerContext : null,
    ),
    mutation: vi.fn(async (path: string) => {
      if (path === 'channels:insertOutbound') {
        return { id: 'message-1', received_at: new Date().toISOString() };
      }
      return undefined;
    }),
  };
  const service = new ChannelsService(
    convex as never,
    { configured: true, reply: send } as never,
    { configured: true, reply: send } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { service, convex, send };
}

describe('ChannelsService.sendToWorker', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('stays on WhatsApp inside the 24-hour window', async () => {
    const { service, send, convex } = setup(context());
    const result = await service.sendToWorker('org-1', 'worker-1', 'Hello', {
      channel: 'whatsapp',
    });

    expect(result).toMatchObject({
      channel: 'whatsapp',
      fallbackReason: null,
      whatsappWindowOpen: true,
    });
    expect(send).toHaveBeenCalledOnce();
    expect(convex.mutation).toHaveBeenCalledWith(
      'channels:insertOutbound',
      expect.objectContaining({ channel: 'whatsapp' }),
    );
  });

  it('falls back to SMS when the WhatsApp window has expired', async () => {
    const { service, send, convex } = setup(
      context({ whatsapp_window_expires_at: closedWindow }),
    );
    const result = await service.sendToWorker('org-1', 'worker-1', 'Hello', {
      channel: 'whatsapp',
    });

    expect(result).toMatchObject({
      channel: 'sms',
      requestedChannel: 'whatsapp',
      fallbackReason: 'whatsapp_window_closed',
      whatsappWindowOpen: false,
    });
    expect(send).toHaveBeenCalledOnce();
    expect(convex.mutation).toHaveBeenCalledWith(
      'channels:insertOutbound',
      expect.objectContaining({ channel: 'sms' }),
    );
  });

  it('uses WhatsApp again after a fresh inbound WhatsApp message', async () => {
    const { service, send } = setup(
      context({ whatsapp_window_expires_at: openWindow }),
    );
    const result = await service.sendToWorker('org-1', 'worker-1', 'Hello', {
      channel: 'whatsapp',
    });

    expect(result.channel).toBe('whatsapp');
    expect(send).toHaveBeenCalledOnce();
  });

  it('refuses to send free-form WhatsApp when the window is closed and SMS is off', async () => {
    const { service } = setup(
      context({ whatsapp_window_expires_at: closedWindow, sms_enabled: false }),
    );

    await expect(
      service.sendToWorker('org-1', 'worker-1', 'Hello', {
        channel: 'whatsapp',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('ChannelsService.handleInbound media', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('stores an inbound voice note and links it to the chat message', async () => {
    const fetchMedia = vi.fn(async () => ({
      bytes: Buffer.from('voice'),
      contentType: 'audio/ogg',
    }));
    const reply = vi.fn(async () => undefined);
    const put = vi.fn(async () => ({
      storageKey: 'local:audio-hash',
      sha256: 'audio-hash',
      sizeBytes: 5,
      contentType: 'audio/ogg',
    }));
    const query = vi.fn(async (path: string) => {
      if (path === 'channels:resolveWorkerByPhone') {
        return { id: 'worker-1', org_id: 'org-1', display_name: 'Dana Ruiz' };
      }
      if (path === 'channels:pendingFor') return null;
      return null;
    });
    const mutation = vi.fn(async (path: string) => {
      if (path === 'channels:recordInbound') return true;
      if (path === 'channels:insertMessageAttachment')
        return 'attachment-audio-1';
      return undefined;
    });
    const service = new ChannelsService(
      { query, mutation } as never,
      { configured: true, fetchMedia, reply } as never,
      {} as never,
      {} as never,
      {} as never,
      { put } as never,
      {} as never,
    );

    await service.handleInbound({
      channel: 'sms',
      externalId: 'SM-audio-1',
      from: '+15125550100',
      to: '+15125550000',
      body: '',
      media: [{ ref: 'https://media.example/audio', contentType: 'audio/ogg' }],
      raw: {},
    });

    expect(fetchMedia).toHaveBeenCalledOnce();
    expect(put).toHaveBeenCalledOnce();
    expect(mutation).toHaveBeenCalledWith(
      'channels:insertMessageAttachment',
      expect.objectContaining({
        contentType: 'audio/ogg',
        sha256: 'audio-hash',
      }),
    );
    expect(mutation).toHaveBeenCalledWith('channels:attachStoredMedia', {
      orgId: 'org-1',
      channel: 'sms',
      externalId: 'SM-audio-1',
      mediaRefs: [{ url: 'attachment-audio-1', contentType: 'audio/ogg' }],
    });
    expect(mutation).not.toHaveBeenCalledWith(
      'channels:insertAttachment',
      expect.anything(),
    );
    expect(reply).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.stringContaining('Voice note saved for the office'),
      }),
    );
  });
});
