import type { ChannelKind } from './message-channel.js';

export const WHATSAPP_WINDOW_MS = 24 * 60 * 60 * 1000;

export type ChannelFallbackReason =
  'whatsapp_window_closed' | 'whatsapp_disabled' | 'sms_disabled';
export type ChannelRouteError =
  'no_channel_available' | 'whatsapp_window_closed';

export interface OutboundRoutingInput {
  requested: ChannelKind | null;
  pending: ChannelKind | null;
  preferred: ChannelKind | null;
  defaultChannel: ChannelKind;
  smsEnabled: boolean;
  whatsappEnabled: boolean;
  whatsappWindowExpiresAt: string | null;
  now?: Date;
}

export interface OutboundRouting {
  channel: ChannelKind;
  requestedChannel: ChannelKind;
  fallbackReason: ChannelFallbackReason | null;
  whatsappWindowOpen: boolean;
  error: ChannelRouteError | null;
}

export function whatsappWindowExpiresAt(
  lastInboundAt: string | null,
): string | null {
  if (!lastInboundAt) return null;
  const received = new Date(lastInboundAt).getTime();
  if (!Number.isFinite(received)) return null;
  return new Date(received + WHATSAPP_WINDOW_MS).toISOString();
}

export function isWhatsappWindowOpen(
  expiresAt: string | null,
  now = new Date(),
): boolean {
  if (!expiresAt) return false;
  const expiry = new Date(expiresAt).getTime();
  return Number.isFinite(expiry) && expiry > now.getTime();
}

/**
 * Free-form WhatsApp replies are only legal inside the 24 hour service window
 * that starts with an inbound WhatsApp message. Outside it, use SMS until the
 * worker messages on WhatsApp again.
 */
export function resolveOutboundChannel(
  input: OutboundRoutingInput,
): OutboundRouting {
  const requestedChannel =
    input.requested ?? input.pending ?? input.preferred ?? input.defaultChannel;
  const whatsappWindowOpen = isWhatsappWindowOpen(
    input.whatsappWindowExpiresAt,
    input.now,
  );
  const base = {
    requestedChannel,
    whatsappWindowOpen,
  };

  if (requestedChannel === 'whatsapp') {
    if (!input.whatsappEnabled) {
      if (!input.smsEnabled) {
        return {
          ...base,
          channel: 'whatsapp',
          fallbackReason: null,
          error: 'no_channel_available',
        };
      }
      return {
        ...base,
        channel: 'sms',
        fallbackReason: 'whatsapp_disabled',
        error: null,
      };
    }
    if (!whatsappWindowOpen) {
      if (!input.smsEnabled) {
        return {
          ...base,
          channel: 'whatsapp',
          fallbackReason: null,
          error: 'whatsapp_window_closed',
        };
      }
      return {
        ...base,
        channel: 'sms',
        fallbackReason: 'whatsapp_window_closed',
        error: null,
      };
    }
    return {
      ...base,
      channel: 'whatsapp',
      fallbackReason: null,
      error: null,
    };
  }

  if (!input.smsEnabled) {
    if (input.whatsappEnabled && whatsappWindowOpen) {
      return {
        ...base,
        channel: 'whatsapp',
        fallbackReason: 'sms_disabled',
        error: null,
      };
    }
    return {
      ...base,
      channel: 'sms',
      fallbackReason: null,
      error: whatsappWindowOpen
        ? 'no_channel_available'
        : 'whatsapp_window_closed',
    };
  }

  return { ...base, channel: 'sms', fallbackReason: null, error: null };
}
