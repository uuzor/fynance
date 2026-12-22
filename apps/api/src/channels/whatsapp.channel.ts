import { createHmac, timingSafeEqual } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import type {
  FetchedMedia,
  InboundMessage,
  MessageChannel,
  OutboundMessage,
  VerifyInput,
} from './message-channel.js';

const GRAPH = 'https://graph.facebook.com/v21.0';

interface WhatsAppMessage {
  id: string;
  from: string;
  type: string;
  text?: { body?: string };
  image?: { id: string; mime_type?: string };
  audio?: { id: string; mime_type?: string };
  document?: { id: string; mime_type?: string };
}

interface WhatsAppPayload {
  entry?: {
    changes?: {
      value?: { messages?: WhatsAppMessage[] };
    }[];
  }[];
}

/**
 * WhatsApp Business Platform (Cloud API). Free-form replies are only allowed
 * inside the 24 hour service window that starts with the worker's message, so
 * everything here is a direct reply to an inbound message.
 */
@Injectable()
export class WhatsAppChannel implements MessageChannel {
  readonly kind = 'whatsapp' as const;
  private readonly logger = new Logger(WhatsAppChannel.name);
  private readonly token: string | undefined;
  private readonly phoneNumberId: string | undefined;
  private readonly appSecret: string | undefined;
  private readonly verifyToken: string | undefined;

  constructor() {
    this.token = process.env.WHATSAPP_TOKEN;
    this.phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
    this.appSecret = process.env.WHATSAPP_APP_SECRET;
    this.verifyToken = process.env.WHATSAPP_VERIFY_TOKEN;
    if (!this.configured) {
      this.logger.warn('WhatsApp is not configured; WhatsApp capture is disabled');
    }
  }

  get configured(): boolean {
    return Boolean(this.token && this.phoneNumberId && this.appSecret);
  }

  /** Meta verification handshake: echo hub.challenge when the token matches. */
  verifyChallenge(mode: string | undefined, token: string | undefined, challenge: string | undefined) {
    if (mode !== 'subscribe' || !this.verifyToken || token !== this.verifyToken) return null;
    return challenge ?? '';
  }

  /** X-Hub-Signature-256 is a hex HMAC-SHA256 of the raw body. */
  verifyWebhook(input: VerifyInput): boolean {
    if (!this.appSecret) return false;
    const header = input.headers['x-hub-signature-256'];
    if (!header?.startsWith('sha256=')) return false;

    const expected = createHmac('sha256', this.appSecret).update(input.rawBody, 'utf8').digest('hex');
    const given = Buffer.from(header.slice('sha256='.length));
    const ours = Buffer.from(expected);
    return given.length === ours.length && timingSafeEqual(given, ours);
  }

  parseWebhook(input: { rawBody: string; params: Record<string, string> }): InboundMessage[] {
    let payload: WhatsAppPayload;
    try {
      payload = JSON.parse(input.rawBody) as WhatsAppPayload;
    } catch {
      this.logger.warn('WhatsApp webhook body was not JSON');
      return [];
    }

    const messages: InboundMessage[] = [];
    for (const entry of payload.entry ?? []) {
      for (const change of entry.changes ?? []) {
        for (const message of change.value?.messages ?? []) {
          const media = message.image
            ? [{ ref: message.image.id, contentType: message.image.mime_type }]
            : message.audio
              ? [{ ref: message.audio.id, contentType: message.audio.mime_type }]
              : message.document
                ? [{ ref: message.document.id, contentType: message.document.mime_type }]
                : [];

          messages.push({
            channel: this.kind,
            externalId: message.id,
            from: message.from,
            to: this.phoneNumberId ?? '',
            body: message.text?.body ?? '',
            media,
            raw: message,
          });
        }
      }
    }
    return messages;
  }

  async fetchMedia(ref: string): Promise<FetchedMedia> {
    if (!this.token) throw new Error('WhatsApp is not configured');

    const lookup = await fetch(`${GRAPH}/${ref}`, {
      headers: { authorization: `Bearer ${this.token}` },
    });
    if (!lookup.ok) {
      throw new Error(`WhatsApp media lookup failed with ${lookup.status}`);
    }
    const meta = (await lookup.json()) as { url?: string; mime_type?: string };
    if (!meta.url) throw new Error('WhatsApp media lookup returned no url');

    const file = await fetch(meta.url, { headers: { authorization: `Bearer ${this.token}` } });
    if (!file.ok) {
      throw new Error(`WhatsApp media download failed with ${file.status}`);
    }

    return {
      bytes: Buffer.from(await file.arrayBuffer()),
      contentType: meta.mime_type ?? file.headers.get('content-type') ?? 'application/octet-stream',
    };
  }

  async reply(message: OutboundMessage): Promise<void> {
    if (!this.token || !this.phoneNumberId) throw new Error('WhatsApp is not configured');

    const response = await fetch(`${GRAPH}/${this.phoneNumberId}/messages`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${this.token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: message.to,
        type: 'text',
        text: { body: message.body },
      }),
    });

    if (!response.ok) {
      const detail = await response.text();
      throw new Error(`WhatsApp send failed with ${response.status}: ${detail.slice(0, 200)}`);
    }
  }
}
