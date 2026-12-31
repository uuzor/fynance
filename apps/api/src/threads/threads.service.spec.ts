import { describe, expect, it, vi } from 'vitest';
import { ThreadsService, type ThreadDto } from './threads.service.js';

const thread: ThreadDto = {
  id: 'thread-1',
  workerId: 'worker-1',
  name: 'Dana Ruiz',
  sub: 'WhatsApp thread',
  channel: 'whatsapp',
  nextChannel: 'sms',
  status: 'waiting',
  lastAt: '2026-12-27T02:43:00.000Z',
  preview: 'Hello',
  amountCents: null,
  jobLabel: null,
  whatsappWindowOpen: false,
  whatsappWindowExpiresAt: null,
  windowNote: 'WhatsApp window closed · SMS until they reply on WhatsApp',
  messages: [],
};

describe('ThreadsService.send', () => {
  it('lets the channel router choose instead of pinning the last message channel', async () => {
    const convex = { query: vi.fn(async () => [thread]) };
    const sendToWorker = vi.fn(async () => ({
      id: 'message-1',
      workerId: 'worker-1',
      channel: 'sms' as const,
      requestedChannel: 'whatsapp' as const,
      fallbackReason: 'whatsapp_window_closed' as const,
      whatsappWindowOpen: false,
      whatsappWindowExpiresAt: null,
      delivery: 'logged' as const,
      body: 'Hello',
      at: '2026-12-27T02:44:00.000Z',
      error: null,
    }));
    const service = new ThreadsService(
      convex as never,
      { sendToWorker } as never,
    );

    const result = await service.send('org-1', 'thread-1', { text: 'Hello' });

    expect(sendToWorker).toHaveBeenCalledWith('org-1', 'worker-1', 'Hello', {
      template: null,
    });
    expect(result.channel).toBe('sms');
    expect(result.fallbackReason).toBe('whatsapp_window_closed');
  });
});
