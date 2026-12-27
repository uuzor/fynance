import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ConnectionsService } from '../../connections/connections.service.js';
import {
  QuickBooksApiError,
  QuickBooksClient,
} from './quickbooks.client.js';

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function client() {
  const connections = {
    quickbooksAccessToken: vi.fn().mockResolvedValue('access-token'),
  };
  return {
    connections,
    quickbooks: new QuickBooksClient(connections as unknown as ConnectionsService),
  };
}

describe('QuickBooksClient', () => {
  const originalEnv = { ...process.env };
  beforeEach(() => {
    delete process.env.QBO_BASE_URL;
    delete process.env.QBO_ENVIRONMENT;
    delete process.env.QBO_MINOR_VERSION;
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    process.env = { ...originalEnv };
  });

  it('queries Purchase pages with bearer auth and minorversion', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({ QueryResponse: { Purchase: [{ Id: '1', TotalAmt: 5 }] } }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const { quickbooks, connections } = client();
    const rows = await quickbooks.listPurchasesPage('org-1', 'conn-1', 'realm-9', 1, 50);

    expect(rows).toEqual([{ Id: '1', TotalAmt: 5 }]);
    expect(connections.quickbooksAccessToken).toHaveBeenCalledWith('org-1', 'conn-1');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain('/v3/company/realm-9/query?');
    expect(url).toContain('minorversion=75');
    expect(decodeURIComponent(url.replace(/\+/g, ' '))).toContain('startposition 1');
    expect(init.method).toBe('GET');
    const headers = init.headers as Headers;
    expect(headers.get('authorization')).toBe('Bearer access-token');
    expect(headers.get('accept')).toBe('application/json');
  });

  it('retries throttled responses and then succeeds', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({}, 429, { 'retry-after': '0' }))
      .mockResolvedValueOnce(jsonResponse({ QueryResponse: { Attachable: [] } }));
    vi.stubGlobal('fetch', fetchMock);
    const { quickbooks } = client();
    await expect(
      quickbooks.listAttachablesPage('org-1', 'conn-1', 'realm-9'),
    ).resolves.toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('maps QuickBooks faults to QuickBooksApiError', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        jsonResponse(
          {
            Fault: {
              Error: [
                { Message: 'Invalid Request', Detail: 'Bad account', code: '2090' },
              ],
            },
          },
          400,
        ),
      ),
    );
    const { quickbooks } = client();
    const failure = await quickbooks
      .createPurchase('org-1', 'conn-1', 'realm-9', { PaymentType: 'Cash' })
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(QuickBooksApiError);
    expect(failure).toMatchObject({
      status: 400,
      code: '2090',
      detail: 'Bad account',
    });
  });

  it('creates a Purchase with a Request-Id header', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({ Purchase: { Id: '88', SyncToken: '0' } }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const { quickbooks } = client();
    const purchase = await quickbooks.createPurchase(
      'org-1',
      'conn-1',
      'realm-9',
      { PaymentType: 'CreditCard' },
      'fyn-request-1',
    );
    expect(purchase.Id).toBe('88');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain('/v3/company/realm-9/purchase?minorversion=75');
    expect(init.method).toBe('POST');
    expect((init.headers as Headers).get('request-id')).toBe('fyn-request-1');
    expect((init.headers as Headers).get('content-type')).toBe('application/json');
    expect(typeof init.body).toBe('string');
    expect(JSON.parse(init.body as string)).toEqual({ PaymentType: 'CreditCard' });
  });

  it('uploads an Attachable as multipart form data', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse({
        AttachableResponse: [{ Attachable: { Id: 'A9', FileName: 'r.png' } }],
      }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const { quickbooks } = client();
    const attachable = await quickbooks.uploadAttachable('org-1', 'conn-1', 'realm-9', {
      purchaseId: '88',
      fileName: 'receipt.png',
      contentType: 'image/png',
      bytes: Buffer.from('image-bytes'),
      note: 'Fynance receipt',
      requestId: 'fyn-attach-1',
    });
    expect(attachable.Id).toBe('A9');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain('/v3/company/realm-9/upload?minorversion=75');
    expect(init.method).toBe('POST');
    expect(init.body).toBeInstanceOf(FormData);
    const headers = init.headers as Headers;
    expect(headers.get('request-id')).toBe('fyn-attach-1');
    expect(headers.get('content-type')).toBeNull();
  });
});
