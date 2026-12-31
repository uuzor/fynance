import { Injectable, Logger } from '@nestjs/common';
import { optionalEnv } from '../../config/env.js';
import { ConnectionsService } from '../../connections/connections.service.js';
import type {
  QboAttachable,
  QboErrorResponse,
  QboPurchase,
  QboQueryResponse,
} from './quickbooks.types.js';
import {
  attachablePageQuery,
  purchasePageQuery,
} from './quickbooks.queries.js';
import { buildAttachableMetadata } from './quickbooks.mapper.js';

const MAX_ATTEMPTS = 3;
const DEFAULT_MINOR_VERSION = '75';

export class QuickBooksApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string | null = null,
    readonly detail: string | null = null,
  ) {
    super(message);
    this.name = 'QuickBooksApiError';
  }
}

function parseFault(
  payload: QboErrorResponse | null,
  status: number,
): { message: string; code: string | null; detail: string | null } {
  const fault = payload?.Fault?.Error?.[0];
  if (fault) {
    return {
      message: fault.Message ?? fault.Detail ?? `QuickBooks request failed (${status})`,
      code: fault.code ?? null,
      detail: fault.Detail ?? null,
    };
  }
  return {
    message: `QuickBooks request failed (${status})`,
    code: null,
    detail: typeof payload === 'object' && payload ? JSON.stringify(payload).slice(0, 300) : null,
  };
}

@Injectable()
export class QuickBooksClient {
  private readonly logger = new Logger(QuickBooksClient.name);

  constructor(private readonly connections: ConnectionsService) {}

  private get baseUrl(): string {
    const explicit = optionalEnv('QBO_BASE_URL');
    if (explicit) return explicit.replace(/\/$/, '');
    return optionalEnv('QBO_ENVIRONMENT') === 'production'
      ? 'https://quickbooks.api.intuit.com'
      : 'https://sandbox-quickbooks.api.intuit.com';
  }

  private get minorVersion(): string {
    return optionalEnv('QBO_MINOR_VERSION') ?? DEFAULT_MINOR_VERSION;
  }

  private companyUrl(realmId: string, path: string): string {
    return `${this.baseUrl}/v3/company/${encodeURIComponent(realmId)}/${path}`;
  }

  private async request<T>(
    orgId: string,
    connectionId: string,
    realmId: string,
    path: string,
    init: RequestInit = {},
    extraHeaders: Record<string, string> = {},
  ): Promise<T> {
    const token = await this.connections.quickbooksAccessToken(orgId, connectionId);
    const url = `${this.companyUrl(realmId, path)}${
      path.includes('?') ? '&' : '?'
    }minorversion=${encodeURIComponent(this.minorVersion)}`;

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      const headers = new Headers(init.headers);
      headers.set('authorization', `Bearer ${token}`);
      headers.set('accept', 'application/json');
      if (init.body && !(init.body instanceof FormData)) {
        headers.set('content-type', 'application/json');
      }
      for (const [name, value] of Object.entries(extraHeaders)) {
        headers.set(name, value);
      }
      const response = await fetch(url, {
        ...init,
        headers,
      });

      const payload = (await response.json().catch(() => null)) as
        | T
        | QboErrorResponse
        | null;

      if (
        (response.status === 429 || response.status >= 500) &&
        attempt < MAX_ATTEMPTS
      ) {
        const retryAfter = response.headers.get('retry-after');
        const retryMs = retryAfter
          ? Math.max(0, Number(retryAfter) * 1000)
          : 500 * attempt;
        this.logger.warn(
          `quickbooks ${response.status} for ${path}, retrying in ${retryMs}ms`,
        );
        await new Promise((resolve) => setTimeout(resolve, Math.min(retryMs, 10_000)));
        continue;
      }

      if (!response.ok) {
        const fault = parseFault(payload as QboErrorResponse | null, response.status);
        throw new QuickBooksApiError(
          `QuickBooks ${fault.message}`,
          response.status,
          fault.code,
          fault.detail,
        );
      }
      if (!payload) {
        throw new QuickBooksApiError('QuickBooks returned an empty response', response.status);
      }
      return payload as T;
    }
    throw new QuickBooksApiError('QuickBooks request failed after retries', 0);
  }

  async query<T>(
    orgId: string,
    connectionId: string,
    realmId: string,
    query: string,
  ): Promise<QboQueryResponse<T>> {
    const params = new URLSearchParams({ query });
    return this.request<QboQueryResponse<T>>(
      orgId,
      connectionId,
      realmId,
      `query?${params.toString()}`,
      { method: 'GET' },
    );
  }

  async listPurchasesPage(
    orgId: string,
    connectionId: string,
    realmId: string,
    startPosition = 1,
    pageSize = 100,
    since: string | null = null,
  ): Promise<QboPurchase[]> {
    const result = await this.query<QboPurchase>(
      orgId,
      connectionId,
      realmId,
      purchasePageQuery(startPosition, pageSize, since),
    );
    const purchases = result.QueryResponse?.Purchase;
    return Array.isArray(purchases) ? purchases : [];
  }

  async listAttachablesPage(
    orgId: string,
    connectionId: string,
    realmId: string,
    startPosition = 1,
    pageSize = 100,
  ): Promise<QboAttachable[]> {
    const result = await this.query<QboAttachable>(
      orgId,
      connectionId,
      realmId,
      attachablePageQuery(startPosition, pageSize),
    );
    const attachables = result.QueryResponse?.Attachable;
    return Array.isArray(attachables) ? attachables : [];
  }

  async createPurchase(
    orgId: string,
    connectionId: string,
    realmId: string,
    draft: Record<string, unknown>,
    requestId?: string,
  ): Promise<QboPurchase> {
    const payload = await this.request<{
      Purchase?: QboPurchase;
      Fault?: unknown;
    }>(orgId, connectionId, realmId, 'purchase', {
      method: 'POST',
      body: JSON.stringify(draft),
    }, requestId ? { 'Request-Id': requestId } : {});
    if (!payload.Purchase?.Id) {
      throw new QuickBooksApiError(
        'QuickBooks did not return a created Purchase',
        200,
      );
    }
    return payload.Purchase;
  }

  async uploadAttachable(
    orgId: string,
    connectionId: string,
    realmId: string,
    input: {
      purchaseId: string;
      fileName: string;
      contentType: string;
      bytes: Buffer;
      note?: string | null;
      category?: string | null;
      requestId?: string;
    },
  ): Promise<QboAttachable> {
    const form = new FormData();
    const metadata = buildAttachableMetadata({
      purchaseId: input.purchaseId,
      fileName: input.fileName,
      note: input.note,
      category: input.category,
    });
    form.append('file_metadata_0', JSON.stringify(metadata));
    form.append(
      'file_0',
      new Blob([new Uint8Array(input.bytes)], { type: input.contentType }),
      input.fileName,
    );

    const payload = await this.request<{
      AttachableResponse?: { Attachable?: QboAttachable }[];
      Attachable?: QboAttachable;
    }>(
      orgId,
      connectionId,
      realmId,
      'upload',
      { method: 'POST', body: form },
      input.requestId ? { 'Request-Id': input.requestId } : {},
    );
    const attachable =
      payload.Attachable ??
      payload.AttachableResponse?.find((entry) => entry.Attachable)?.Attachable;
    if (!attachable?.Id) {
      throw new QuickBooksApiError(
        'QuickBooks did not return an uploaded Attachable',
        200,
      );
    }
    return attachable;
  }

  /** Fetches a receipt file from the temporary Intuit download URL. */
  async downloadAttachable(
    orgId: string,
    connectionId: string,
    downloadUri: string,
  ): Promise<Buffer> {
    const token = await this.connections.quickbooksAccessToken(orgId, connectionId);
    const response = await fetch(downloadUri, {
      headers: { authorization: `Bearer ${token}` },
    });
    if (!response.ok) {
      throw new QuickBooksApiError(
        `QuickBooks attachable download failed (${response.status})`,
        response.status,
      );
    }
    return Buffer.from(await response.arrayBuffer());
  }
}
