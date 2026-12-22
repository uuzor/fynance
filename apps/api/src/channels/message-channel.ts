export type ChannelKind = 'sms' | 'whatsapp';

export interface InboundMedia {
  /** Provider handle: a Twilio media URL or a WhatsApp media id. */
  ref: string;
  contentType?: string;
}

export interface InboundMessage {
  channel: ChannelKind;
  /** Provider message id, used for idempotent intake. */
  externalId: string;
  from: string;
  to: string;
  body: string;
  media: InboundMedia[];
  raw: unknown;
}

export interface OutboundMessage {
  to: string;
  body: string;
}

export interface FetchedMedia {
  bytes: Buffer;
  contentType: string;
}

export interface VerifyInput {
  headers: Record<string, string | undefined>;
  /** Public URL of the webhook as the provider signed it. */
  url: string;
  /** Raw request body, required for body-signature providers. */
  rawBody: string;
  /** Parsed form fields, required for Twilio. */
  params: Record<string, string>;
}

/**
 * One interface for SMS and WhatsApp. Everything downstream (attachment,
 * extraction, matching, confirmation) is channel agnostic.
 */
export interface MessageChannel {
  readonly kind: ChannelKind;
  verifyWebhook(input: VerifyInput): boolean;
  parseWebhook(input: { rawBody: string; params: Record<string, string> }): InboundMessage[];
  fetchMedia(ref: string): Promise<FetchedMedia>;
  reply(message: OutboundMessage): Promise<void>;
}

export const MESSAGE_CHANNELS = Symbol('MESSAGE_CHANNELS');
