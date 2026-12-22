import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  dedupeKey,
  parseJobberWebhook,
  resourceForTopic,
  verifyJobberSignature,
} from './jobber-webhook.verifier.js';

const SECRET = 'jobber-client-secret';

function sign(body: string): string {
  return createHmac('sha256', SECRET).update(body).digest('base64');
}

describe('verifyJobberSignature', () => {
  const body = JSON.stringify({ data: { webHookEvent: { topic: 'JOB_CREATE' } } });

  it('accepts a signature over the raw body', () => {
    expect(verifyJobberSignature(body, sign(body), SECRET)).toBe(true);
  });

  it('rejects a body that changed after signing', () => {
    expect(verifyJobberSignature(`${body} `, sign(body), SECRET)).toBe(false);
  });

  it('rejects a signature made with another secret', () => {
    const wrong = createHmac('sha256', 'other').update(body).digest('base64');
    expect(verifyJobberSignature(body, wrong, SECRET)).toBe(false);
  });

  it('rejects a missing or malformed header', () => {
    expect(verifyJobberSignature(body, undefined, SECRET)).toBe(false);
    expect(verifyJobberSignature(body, 'not-base64-hmac', SECRET)).toBe(false);
  });
});

describe('parseJobberWebhook', () => {
  it('reads the documented envelope', () => {
    const event = parseJobberWebhook({
      data: {
        webHookEvent: {
          topic: 'EXPENSE_CREATE',
          itemId: 'MQ==',
          accountId: 'Mg==',
          occurredAt: '2026-07-16T16:31:31-06:00',
        },
      },
    });
    expect(event).toEqual({
      topic: 'EXPENSE_CREATE',
      itemId: 'MQ==',
      accountId: 'Mg==',
      occurredAt: '2026-07-16T16:31:31-06:00',
    });
  });

  it('accepts the legacy occuredAt spelling and a flat payload', () => {
    const event = parseJobberWebhook({
      topic: 'JOB_UPDATE',
      itemId: 'Mw==',
      occuredAt: '2026-07-16T16:31:31-06:00',
    });
    expect(event?.occurredAt).toBe('2026-07-16T16:31:31-06:00');
  });

  it('returns null without a topic', () => {
    expect(parseJobberWebhook({ data: { webHookEvent: {} } })).toBeNull();
    expect(parseJobberWebhook(null)).toBeNull();
  });
});

describe('resourceForTopic', () => {
  it('maps topic families to a sync resource', () => {
    expect(resourceForTopic('JOB_CREATE')).toBe('jobs');
    expect(resourceForTopic('EXPENSE_UPDATE')).toBe('expenses');
    expect(resourceForTopic('TIMESHEET_CREATE')).toBe('timesheets');
    expect(resourceForTopic('APP_DISCONNECT')).toBe('disconnect');
    expect(resourceForTopic('CLIENT_UPDATE')).toBe('ignored');
  });
});

describe('dedupeKey', () => {
  it('collapses a repeat of the same event and keeps a later one', () => {
    const base = {
      topic: 'INVOICE_UPDATE',
      itemId: 'MQ==',
      accountId: 'Mg==',
      occurredAt: '2026-07-16T16:31:31-06:00',
    };
    const later = { ...base, occurredAt: '2026-07-16T16:31:33-06:00' };
    expect(dedupeKey(base)).toBe(dedupeKey({ ...base }));
    expect(dedupeKey(base)).not.toBe(dedupeKey(later));
  });
});
