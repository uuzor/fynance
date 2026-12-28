import { describe, expect, it } from 'vitest';
import {
  isWhatsappWindowOpen,
  resolveOutboundChannel,
  whatsappWindowExpiresAt,
  WHATSAPP_WINDOW_MS,
} from './routing.js';

const now = new Date('2026-12-27T12:00:00.000Z');

function route(
  overrides: Partial<Parameters<typeof resolveOutboundChannel>[0]> = {},
) {
  return resolveOutboundChannel({
    requested: null,
    pending: null,
    preferred: 'whatsapp',
    defaultChannel: 'whatsapp',
    smsEnabled: true,
    whatsappEnabled: true,
    whatsappWindowExpiresAt: new Date(now.getTime() + 60_000).toISOString(),
    now,
    ...overrides,
  });
}

describe('WhatsApp service window', () => {
  it('expires 24 hours after the last inbound WhatsApp message', () => {
    const last = '2026-12-26T12:00:00.000Z';
    expect(whatsappWindowExpiresAt(last)).toBe(
      new Date(new Date(last).getTime() + WHATSAPP_WINDOW_MS).toISOString(),
    );
  });

  it('treats a missing or invalid inbound timestamp as closed', () => {
    expect(isWhatsappWindowOpen(null, now)).toBe(false);
    expect(isWhatsappWindowOpen('not-a-date', now)).toBe(false);
  });
});

describe('resolveOutboundChannel', () => {
  it('uses WhatsApp while the window is open', () => {
    expect(route()).toMatchObject({
      channel: 'whatsapp',
      fallbackReason: null,
      error: null,
      whatsappWindowOpen: true,
    });
  });

  it('falls back to SMS when the WhatsApp window has expired', () => {
    expect(
      route({
        requested: 'whatsapp',
        whatsappWindowExpiresAt: new Date(now.getTime() - 1).toISOString(),
      }),
    ).toMatchObject({
      requestedChannel: 'whatsapp',
      channel: 'sms',
      fallbackReason: 'whatsapp_window_closed',
      error: null,
      whatsappWindowOpen: false,
    });
  });

  it('reopens the WhatsApp route after a fresh inbound message', () => {
    expect(
      route({
        requested: 'whatsapp',
        whatsappWindowExpiresAt: new Date(
          now.getTime() + WHATSAPP_WINDOW_MS,
        ).toISOString(),
      }),
    ).toMatchObject({ channel: 'whatsapp', error: null });
  });

  it('keeps SMS when SMS is explicitly requested', () => {
    expect(route({ requested: 'sms' })).toMatchObject({
      channel: 'sms',
      fallbackReason: null,
      error: null,
    });
  });

  it('uses WhatsApp when SMS is disabled and the window is open', () => {
    expect(route({ requested: 'sms', smsEnabled: false })).toMatchObject({
      channel: 'whatsapp',
      fallbackReason: 'sms_disabled',
    });
  });

  it('refuses a free-form send when the window is closed and SMS is disabled', () => {
    expect(
      route({
        requested: 'whatsapp',
        smsEnabled: false,
        whatsappWindowExpiresAt: new Date(now.getTime() - 1).toISOString(),
      }),
    ).toMatchObject({
      channel: 'whatsapp',
      fallbackReason: null,
      error: 'whatsapp_window_closed',
    });
  });
});
