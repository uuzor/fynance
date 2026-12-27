import { describe, expect, it } from 'vitest';
import {
  WRITEBACK_OPERATION,
  isEligibleForWriteBack,
  mimeExtension,
  newBatchId,
  outboxBackoffSeconds,
  purchaseDraftConfigFromEnv,
  requestIdFor,
  summarizeBatch,
  writebackIdempotencyKey,
  type BatchSummaryItem,
} from './writeback.logic.js';

const eligible = {
  status: 'matched',
  amountCents: 12500,
  allocatedCents: 12500,
  superseded: false,
  source: 'capture',
  sourceProvider: null,
  sourceExternalId: null,
};

describe('isEligibleForWriteBack', () => {
  it('accepts fully allocated matched costs', () => {
    expect(isEligibleForWriteBack(eligible)).toBe(true);
  });

  it('rejects unallocated, partial, superseded, zero and QuickBooks-sourced rows', () => {
    expect(isEligibleForWriteBack({ ...eligible, status: 'proposed' })).toBe(false);
    expect(isEligibleForWriteBack({ ...eligible, allocatedCents: 12000 })).toBe(false);
    expect(isEligibleForWriteBack({ ...eligible, superseded: true })).toBe(false);
    expect(isEligibleForWriteBack({ ...eligible, amountCents: 0, allocatedCents: 0 })).toBe(false);
    expect(
      isEligibleForWriteBack({
        ...eligible,
        source: 'qbo',
        sourceProvider: 'quickbooks',
        sourceExternalId: 'QBO-1',
      }),
    ).toBe(false);
  });
});

describe('write-back identifiers', () => {
  it('builds a stable idempotency key and bounded request id', () => {
    const key = writebackIdempotencyKey('cost-1');
    expect(key).toBe(`qbo:${WRITEBACK_OPERATION}:cost-1`);
    expect(requestIdFor('short')).toBe('short');
    const long = requestIdFor('x'.repeat(120));
    expect(long.length).toBeLessThanOrEqual(50);
    expect(long).toBe(requestIdFor('x'.repeat(120)));
  });

  it('formats batch ids with year/month and hex suffix', () => {
    expect(newBatchId(new Date('2026-12-27T10:00:00Z'))).toMatch(
      /^QBO-2612-[0-9A-F]{4}$/,
    );
  });

  it('backs off exponentially up to an hour', () => {
    expect(outboxBackoffSeconds(1)).toBe(5);
    expect(outboxBackoffSeconds(2)).toBe(20);
    expect(outboxBackoffSeconds(50)).toBe(3600);
  });

  it('maps mime types to receipt extensions', () => {
    expect(mimeExtension('image/png')).toBe('.png');
    expect(mimeExtension('image/jpeg; charset=binary')).toBe('.jpg');
    expect(mimeExtension('application/pdf')).toBe('.pdf');
    expect(mimeExtension('application/zip')).toBe('.bin');
  });

  it('loads purchase draft defaults from env', () => {
    expect(purchaseDraftConfigFromEnv({})).toEqual({
      paymentAccountId: '1',
      expenseAccountId: '1',
      paymentType: 'CreditCard',
    });
    expect(
      purchaseDraftConfigFromEnv({
        QBO_PAYMENT_ACCOUNT_ID: '12',
        QBO_EXPENSE_ACCOUNT_ID: '34',
        QBO_PAYMENT_TYPE: 'Check',
      }),
    ).toEqual({
      paymentAccountId: '12',
      expenseAccountId: '34',
      paymentType: 'Check',
    });
    expect(
      purchaseDraftConfigFromEnv({ QBO_PAYMENT_TYPE: 'Cash' }).paymentType,
    ).toBe('Cash');
    expect(
      purchaseDraftConfigFromEnv({ QBO_PAYMENT_TYPE: 'Wire' }).paymentType,
    ).toBe('CreditCard');
  });
});

describe('summarizeBatch', () => {
  const item = (overrides: Partial<BatchSummaryItem>): BatchSummaryItem => ({
    writeBackId: 'wb-1',
    costRecordId: 'cr-1',
    costRecordStatus: 'matched',
    writeBackStatus: 'pending',
    outboxStatus: 'pending',
    externalId: null,
    amountCents: 1000,
    vendor: 'Home Depot',
    incurredOn: '2026-12-04',
    lastError: null,
    attempts: 0,
    ...overrides,
  });

  it('reports empty batches', () => {
    expect(summarizeBatch('B1', []).status).toBe('empty');
  });

  it('reports queued and in-progress batches', () => {
    expect(summarizeBatch('B1', [item({})])).toMatchObject({
      status: 'queued',
      pending: 1,
      entries: 1,
      totalCents: 1000,
    });
    expect(
      summarizeBatch('B1', [
        item({ writeBackStatus: 'approved' }),
        item({ writeBackId: 'wb-2', writeBackStatus: 'sent', externalId: 'Q1' }),
      ]),
    ).toMatchObject({ status: 'in_progress', approved: 1, sent: 1 });
  });

  it('reports success totals and QuickBooks ids', () => {
    const summary = summarizeBatch('B1', [
      item({ writeBackStatus: 'succeeded', externalId: 'Q1', amountCents: 500 }),
      item({
        writeBackId: 'wb-2',
        writeBackStatus: 'succeeded',
        externalId: 'Q2',
        amountCents: 700,
      }),
    ]);
    expect(summary).toMatchObject({
      status: 'succeeded',
      succeeded: 2,
      totalCents: 1200,
      succeededCents: 1200,
      quickBooksIds: ['Q1', 'Q2'],
    });
  });

  it('flags failed or manually handled entries for attention', () => {
    const summary = summarizeBatch('B1', [
      item({ writeBackStatus: 'succeeded', externalId: 'Q1' }),
      item({ writeBackId: 'wb-2', writeBackStatus: 'needs_manual' }),
      item({ writeBackId: 'wb-3', writeBackStatus: 'failed' }),
    ]);
    expect(summary).toMatchObject({
      status: 'needs_attention',
      succeeded: 1,
      needsManual: 1,
      failed: 1,
    });
  });
});
