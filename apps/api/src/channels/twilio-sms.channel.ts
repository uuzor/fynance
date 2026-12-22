import { createHmac, timingSafeEqual } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import type {
  FetchedMedia,
  InboundMessage,
  MessageChannel,
  OutboundMessage,
  VerifyInput,
} from './message-channel.js';

const TWILIO_API = 'https://api.twilio.com/2010-04-01';

export interface TwilioConfig {
  accountSid: string;
  authToken: string;
  fromNumber: string;
}

/**
 * Twilio SMS/MMS. Inbound media arrives as a URL that requires the account
 * credentials, so the file is pulled into our storage before extraction.
 */
@Injectable()
export class TwilioSmsChannel implements MessageChannel {
  readonly kind = 'sms' as const;
  private readonly logger = new Logger(TwilioSmsChannel.name);
  private readonly config: TwilioConfig | null;

  constructor() {
    const accountSid = process.env.TWILIO_ACCOUNT_SID;
    const authToken = process.env.TWILIO_AUTH_TOKEN;
    const fromNumber = process.env.TWILIO_FROM_NUMBER;
    this.config =
      accountSid && authToken && fromNumber ? { accountSid, authToken, fromNumber } : null;
    if (!this.config) {
      this.logger.warn('Twilio is not configured; SMS capture is disabled');
    }
  }

  get configured(): boolean {
    return this.config !== null;
  }

  /**
   * Twilio signs the full URL followed by every POST parameter, sorted by key:
   * https://www.twilio.com/docs/usage/webhooks/webhooks-security
   */
  static signature(authToken: string, url: string, params: Record<string, string>): string {
    const payload = Object.keys(params)
      .sort()
      .reduce((acc, key) => `${acc}${key}${params[key]}`, url);
    return createHmac('sha1', authToken).update(Buffer.from(payload, 'utf8')).digest('base64');
  }

  verifyWebhook(input: VerifyInput): boolean {
    if (!this.config) return false;
    const header = input.headers['x-twilio-signature'];
    if (!header) return false;

    const expected = TwilioSmsChannel.signature(this.config.authToken, input.url, input.params);
    const given = Buffer.from(header);
    const ours = Buffer.from(expected);
    return given.length === ours.length && timingSafeEqual(given, ours);
  }

  parseWebhook(input: { rawBody: string; params: Record<string, string> }): InboundMessage[] {
    const params = input.params;
    const messageSid = params.MessageSid;
    const from = params.From;
    // Delivery status callbacks carry MessageSid but no sender.
    if (!messageSid || !from) return [];

    const mediaCount = Number(params.NumMedia ?? 0);
    const media = Array.from({ length: Number.isFinite(mediaCount) ? mediaCount : 0 }, (_, index) => ({
      ref: params[`MediaUrl${index}`],
      contentType: params[`MediaContentType${index}`],
    })).filter((item) => Boolean(item.ref));

    return [
      {
        channel: this.kind,
        externalId: messageSid,
        from,
        to: params.To ?? this.config?.fromNumber ?? '',
        body: params.Body ?? '',
        media,
        raw: params,
      },
    ];
  }

  async fetchMedia(ref: string): Promise<FetchedMedia> {
    if (!this.config) throw new Error('Twilio is not configured');
    const auth = Buffer.from(`${this.config.accountSid}:${this.config.authToken}`).toString('base64');
    const response = await fetch(ref, { headers: { authorization: `Basic ${auth}` } });
    if (!response.ok) {
      throw new Error(`Twilio media fetch failed with ${response.status}`);
    }
    return {
      bytes: Buffer.from(await response.arrayBuffer()),
      contentType: response.headers.get('content-type') ?? 'application/octet-stream',
    };
  }

  async reply(message: OutboundMessage): Promise<void> {
    if (!this.config) throw new Error('Twilio is not configured');
    const auth = Buffer.from(`${this.config.accountSid}:${this.config.authToken}`).toString('base64');
    const body = new URLSearchParams({
      From: this.config.fromNumber,
      To: message.to,
      Body: message.body,
    });

    const response = await fetch(
      `${TWILIO_API}/Accounts/${this.config.accountSid}/Messages.json`,
      {
        method: 'POST',
        headers: {
          authorization: `Basic ${auth}`,
          'content-type': 'application/x-www-form-urlencoded',
        },
        body,
      },
    );

    if (!response.ok) {
      const detail = await response.text();
      throw new Error(`Twilio send failed with ${response.status}: ${detail.slice(0, 200)}`);
    }
  }
}
