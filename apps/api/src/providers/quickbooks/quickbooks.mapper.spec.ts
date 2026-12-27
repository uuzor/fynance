import { afterEach, describe, expect, it } from 'vitest';
import {
  quickBooksLiveEnabled,
  resolveQuickBooksCapabilities,
} from './quickbooks.capabilities.js';
import {
  buildAttachableMetadata,
  buildPurchaseDraft,
  mapAttachable,
  mapPurchase,
  normaliseVendorName,
  toCents,
  toDate,
  toDollars,
} from './quickbooks.mapper.js';

describe('QuickBooks mapper primitives', () => {
  it('converts dollars and strings to integer cents without drift', () => {
    expect(toCents(480.5)).toBe(48050);
    expect(toCents('19.99')).toBe(1999);
    expect(toCents(0.1 + 0.2)).toBe(30);
    expect(toCents(null)).toBe(0);
    expect(toCents('nope')).toBe(0);
    expect(toDollars(48050)).toBe(480.5);
  });

  it('keeps calendar dates in UTC', () => {
    expect(toDate('2026-12-04')).toBe('2026-12-04');
    expect(toDate('2026-12-04T23:30:00-06:00')).toBe('2026-12-04');
    expect(toDate(null)).toBeNull();
    expect(toDate('bad')).toBeNull();
  });

  it('normalises vendor names for matching', () => {
    expect(normaliseVendorName('  Home   Depot ')).toBe('home depot');
  });
});

describe('mapPurchase', () => {
  it('maps vendor, lines, project and customer job references', () => {
    const result = mapPurchase({
      Id: '88150',
      SyncToken: '3',
      DocNumber: 'HD-100',
      TxnDate: '2026-12-04',
      TotalAmt: 760.25,
      PaymentType: 'CreditCard',
      AccountRef: { value: '41', name: 'Card' },
      EntityRef: { value: 'V1', name: 'Home Depot' },
      PrivateNote: 'Wall block delivery',
      CurrencyRef: { value: 'USD' },
      Line: [
        {
          Id: '1',
          LineNum: 1,
          Amount: 760.25,
          DetailType: 'AccountBasedExpenseLineDetail',
          AccountBasedExpenseLineDetail: {
            AccountRef: { value: '66', name: 'Materials' },
            ProjectRef: { value: 'proj-1042', name: 'Patio' },
            CustomerRef: { value: 'cust-7', name: 'G&M' },
            ItemRef: undefined,
          },
        },
      ],
    });

    expect(result).not.toBeNull();
    expect(result?.externalId).toBe('88150');
    expect(result?.syncToken).toBe('3');
    expect(result?.amountCents).toBe(76025);
    expect(result?.incurredOn).toBe('2026-12-04');
    expect(result?.vendorName).toBe('Home Depot');
    expect(result?.vendorExternalId).toBe('V1');
    expect(result?.description).toBe('Wall block delivery');
    expect(result?.lines[0]).toMatchObject({
      lineNo: 1,
      amountCents: 76025,
      accountRef: '66',
      accountName: 'Materials',
      projectRef: 'proj-1042',
      customerRef: 'cust-7',
    });
    expect(result?.jobRef).toEqual({ value: 'proj-1042', name: 'Patio' });
    expect(result?.allJobRefs.map((ref) => ref.value)).toEqual([
      'proj-1042',
      'cust-7',
    ]);
  });

  it('maps item-based lines and falls back across line fields', () => {
    const result = mapPurchase({
      Id: '900',
      TxnDate: '2026-12-05',
      Line: [
        {
          LineNum: 1,
          Amount: 10,
          ItemBasedExpenseLineDetail: {
            ItemRef: { value: 'I1', name: 'Mulch' },
            ProjectRef: { value: 'J-9' },
          },
        },
        {
          LineNum: 2,
          Amount: 5.5,
          Description: 'Delivery',
          ItemBasedExpenseLineDetail: {
            ItemRef: { value: 'I2', name: 'Delivery fee' },
          },
        },
      ],
    });

    expect(result?.amountCents).toBe(1550);
    expect(result?.description).toBe('Mulch · Delivery');
    expect(result?.lines[0].itemRef).toBe('I1');
    expect(result?.lines[0].itemName).toBe('Mulch');
    expect(result?.jobRef?.value).toBe('J-9');
  });

  it('uses metadata create time when TxnDate is missing and rejects undated rows', () => {
    const fromMetadata = mapPurchase({
      Id: '901',
      MetaData: { CreateTime: '2026-12-06T12:00:00Z' },
      TotalAmt: 1,
    });
    expect(fromMetadata?.incurredOn).toBe('2026-12-06');
    expect(mapPurchase({ Id: '902', TotalAmt: 1 })).toBeNull();
    expect(mapPurchase({ Id: '', TxnDate: '2026-12-06' })).toBeNull();
  });
});

describe('mapAttachable', () => {
  it('finds the linked purchase and download URI', () => {
    const result = mapAttachable({
      Id: 'A1',
      FileName: 'receipt.jpg',
      ContentType: 'image/jpeg',
      Size: 1234,
      Category: 'Receipt',
      TempDownloadUri: 'https://example.test/download',
      AttachableRef: [
        {
          EntityRef: { type: 'Purchase', value: '88150' },
        },
      ],
    });
    expect(result).toMatchObject({
      externalId: 'A1',
      fileName: 'receipt.jpg',
      contentType: 'image/jpeg',
      sizeBytes: 1234,
      targetPurchaseId: '88150',
      downloadUri: 'https://example.test/download',
    });
    expect(mapAttachable({ Id: '' })).toBeNull();
  });
});

describe('buildPurchaseDraft', () => {
  const config = {
    paymentAccountId: '55',
    expenseAccountId: '66',
    paymentType: 'CreditCard' as const,
  };

  it('splits one cost across job allocations with project refs', () => {
    const draft = buildPurchaseDraft(
      {
        costRecordId: 'cost-1',
        amountCents: 10000,
        incurredOn: '2026-12-04',
        description: 'Supply run',
        vendorName: 'Home Depot',
        vendorQboId: 'V1',
        allocations: [
          {
            jobId: 'job-1',
            amountCents: 6000,
            jobNumber: '1042',
            jobReference: 'REF-1042',
            jobSourceExternalId: null,
            jobLabel: 'Patio',
          },
          {
            jobId: 'job-2',
            amountCents: 4000,
            jobNumber: '1043',
            jobReference: null,
            jobSourceExternalId: null,
            jobLabel: 'Walkway',
          },
        ],
      },
      config,
    );

    expect(draft.PaymentType).toBe('CreditCard');
    expect(draft.AccountRef.value).toBe('55');
    expect(draft.EntityRef).toEqual({ value: 'V1', type: 'Vendor' });
    expect(draft.TxnDate).toBe('2026-12-04');
    expect(draft.PrivateNote).toContain('Fynance cost cost-1');
    expect(draft.Line).toHaveLength(2);
    expect(draft.Line[0]).toMatchObject({
      Amount: 60,
      DetailType: 'AccountBasedExpenseLineDetail',
      AccountBasedExpenseLineDetail: {
        AccountRef: { value: '66' },
        ProjectRef: { value: 'REF-1042' },
      },
    });
    expect(draft.Line[1].Amount).toBe(40);
    expect(draft.Line[1].AccountBasedExpenseLineDetail.ProjectRef).toEqual({
      value: '1043',
    });
  });

  it('emits a single unassigned line when there are no allocations', () => {
    const draft = buildPurchaseDraft(
      {
        costRecordId: 'cost-2',
        amountCents: 12345,
        incurredOn: '2026-12-07',
        description: null,
        vendorName: 'Site One',
        vendorQboId: null,
        allocations: [],
      },
      config,
    );
    expect(draft.EntityRef).toBeUndefined();
    expect(draft.Line).toHaveLength(1);
    expect(draft.Line[0].Amount).toBe(123.45);
    expect(draft.Line[0].AccountBasedExpenseLineDetail.ProjectRef).toBeUndefined();
  });

  it('builds attachable metadata linked to the purchase', () => {
    expect(
      buildAttachableMetadata({
        purchaseId: 'P1',
        fileName: 'receipt.png',
        note: 'Fynance receipt',
      }),
    ).toEqual({
      FileName: 'receipt.png',
      Note: 'Fynance receipt',
      Category: 'Receipt',
      AttachableRef: [
        {
          EntityRef: { type: 'Purchase', value: 'P1' },
          IncludeOnSend: false,
        },
      ],
    });
  });
});

describe('QuickBooks capability flag', () => {
  const previous = process.env.QBO_LIVE_ENABLED;
  afterEach(() => {
    if (previous === undefined) delete process.env.QBO_LIVE_ENABLED;
    else process.env.QBO_LIVE_ENABLED = previous;
  });

  it('defaults live calls off and requires QBO_LIVE_ENABLED=true', () => {
    delete process.env.QBO_LIVE_ENABLED;
    expect(quickBooksLiveEnabled()).toBe(false);
    process.env.QBO_LIVE_ENABLED = 'true';
    expect(quickBooksLiveEnabled()).toBe(true);
    process.env.QBO_LIVE_ENABLED = '1';
    expect(quickBooksLiveEnabled()).toBe(false);
  });

  it('reads camelCase, snake_case and explicit false capability flags', () => {
    expect(resolveQuickBooksCapabilities(null)).toEqual({
      readPurchases: true,
      writeExpenses: true,
      attachReceipts: true,
    });
    expect(
      resolveQuickBooksCapabilities({
        expenses: true,
        expenseWrite: false,
        receiptAttach: false,
      }),
    ).toEqual({
      readPurchases: true,
      writeExpenses: false,
      attachReceipts: false,
    });
    expect(
      resolveQuickBooksCapabilities({
        read_purchases: false,
        write_expense: false,
        attach_receipt: false,
      }),
    ).toEqual({
      readPurchases: false,
      writeExpenses: false,
      attachReceipts: false,
    });
  });
});
