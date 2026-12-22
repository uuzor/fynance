import { createHmac, timingSafeEqual } from 'node:crypto';

export interface JobberWebhookEvent {
  topic: string;
  itemId: string | null;
  accountId: string | null;
  occurredAt: string | null;
}

/** Base64 HMAC-SHA256 of the raw body, compared in constant time. */
export function verifyJobberSignature(
  rawBody: Buffer | string,
  header: string | undefined,
  secret: string,
): boolean {
  if (!header) return false;
  const body = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody, 'utf8');
  const expected = createHmac('sha256', secret).update(body).digest();
  const provided = Buffer.from(header, 'base64');
  if (provided.length !== expected.length) return false;
  return timingSafeEqual(provided, expected);
}

/**
 * Jobber sends `{ data: { webHookEvent: { topic, itemId, accountId, occurredAt } } }`.
 * Older apps used `occuredAt` (their typo), so both are accepted.
 */
export function parseJobberWebhook(payload: unknown): JobberWebhookEvent | null {
  if (!payload || typeof payload !== 'object') return null;
  const record = payload as Record<string, unknown>;
  const data = record.data as Record<string, unknown> | undefined;
  const event = (data?.webHookEvent ?? record) as Record<string, unknown>;

  const topic = typeof event.topic === 'string' ? event.topic : null;
  if (!topic) return null;

  const occurredAt =
    typeof event.occurredAt === 'string'
      ? event.occurredAt
      : typeof event.occuredAt === 'string'
        ? event.occuredAt
        : null;

  return {
    topic,
    itemId: typeof event.itemId === 'string' ? event.itemId : null,
    accountId: typeof event.accountId === 'string' ? event.accountId : null,
    occurredAt,
  };
}

export type WebhookResource = 'jobs' | 'expenses' | 'timesheets' | 'disconnect' | 'ignored';

export function resourceForTopic(topic: string): WebhookResource {
  if (topic === 'APP_DISCONNECT') return 'disconnect';
  if (topic.startsWith('JOB')) return 'jobs';
  if (topic.startsWith('EXPENSE')) return 'expenses';
  if (topic.startsWith('TIME')) return 'timesheets';
  return 'ignored';
}

/** Same topic and item a second apart is normal, so the window is part of the key. */
export function dedupeKey(event: JobberWebhookEvent): string {
  const seconds = event.occurredAt ? Math.floor(Date.parse(event.occurredAt) / 1000) : 0;
  return `${event.topic}:${event.itemId ?? 'none'}:${seconds}`;
}
