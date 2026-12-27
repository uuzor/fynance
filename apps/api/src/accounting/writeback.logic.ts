import { createHash, randomBytes } from 'node:crypto';

export const WRITEBACK_OPERATION = 'purchase.create';

export interface WriteBackEligibilityInput {
  status: string;
  amountCents: number;
  allocatedCents: number;
  superseded: boolean;
  source: string | null;
  sourceProvider: string | null;
  sourceExternalId: string | null;
}

/**
 * A cost is ready to write back only once the office has fully allocated it
 * to jobs and it is not already a QuickBooks purchase we read in.
 */
export function isEligibleForWriteBack(input: WriteBackEligibilityInput): boolean {
  if (input.superseded) return false;
  if (input.status !== 'matched') return false;
  if (input.amountCents <= 0) return false;
  if (input.allocatedCents !== input.amountCents) return false;
  if (
    (input.source === 'qbo' || input.sourceProvider === 'quickbooks') &&
    input.sourceExternalId
  ) {
    return false;
  }
  return true;
}

export function writebackIdempotencyKey(costRecordId: string): string {
  return `qbo:${WRITEBACK_OPERATION}:${costRecordId}`;
}

export function requestIdFor(idempotencyKey: string): string {
  if (idempotencyKey.length <= 50) return idempotencyKey;
  return `fyn-${createHash('sha256').update(idempotencyKey).digest('hex').slice(0, 40)}`;
}

export function newBatchId(now: Date = new Date()): string {
  const yy = String(now.getUTCFullYear()).slice(-2);
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  return `QBO-${yy}${mm}-${randomBytes(2).toString('hex').toUpperCase()}`;
}

export function outboxBackoffSeconds(attempt: number): number {
  return Math.min(3600, Math.max(5, 5 * Math.max(1, attempt) ** 2));
}

export type QuickBooksPaymentType = 'Cash' | 'Check' | 'CreditCard';

export interface PurchaseDraftEnvConfig {
  paymentAccountId: string;
  expenseAccountId: string;
  paymentType: QuickBooksPaymentType;
}

export function purchaseDraftConfigFromEnv(
  env: Record<string, string | undefined> = process.env,
): PurchaseDraftEnvConfig {
  const paymentType = env.QBO_PAYMENT_TYPE;
  return {
    paymentAccountId: env.QBO_PAYMENT_ACCOUNT_ID || '1',
    expenseAccountId: env.QBO_EXPENSE_ACCOUNT_ID || '1',
    paymentType:
      paymentType === 'Cash' || paymentType === 'Check' || paymentType === 'CreditCard'
        ? paymentType
        : 'CreditCard',
  };
}

export function mimeExtension(contentType: string): string {
  const normalized = contentType.toLowerCase().split(';')[0].trim();
  if (normalized === 'image/png') return '.png';
  if (normalized === 'image/jpeg' || normalized === 'image/jpg') return '.jpg';
  if (normalized === 'image/webp') return '.webp';
  if (normalized === 'application/pdf') return '.pdf';
  if (normalized === 'image/heic') return '.heic';
  return '.bin';
}

export interface BatchSummaryItem {
  writeBackId: string;
  costRecordId: string;
  costRecordStatus?: string | null;
  writeBackStatus: string;
  outboxStatus: string;
  externalId: string | null;
  amountCents: number | null;
  vendor: string | null;
  incurredOn: string | null;
  lastError: string | null;
  attempts: number;
}

export interface BatchSummary {
  batchId: string;
  trigger: string | null;
  status: 'empty' | 'queued' | 'in_progress' | 'succeeded' | 'needs_attention';
  entries: number;
  pending: number;
  approved: number;
  sent: number;
  succeeded: number;
  failed: number;
  needsManual: number;
  totalCents: number;
  succeededCents: number;
  quickBooksIds: string[];
  createdAt: string | null;
  items: BatchSummaryItem[];
}

export function summarizeBatch(
  batchId: string,
  items: BatchSummaryItem[],
  trigger: string | null = null,
): BatchSummary {
  const count = (status: string) =>
    items.filter((item) => item.writeBackStatus === status).length;
  const succeeded = count('succeeded');
  const failed = count('failed');
  const needsManual = count('needs_manual');
  const sent = count('sent');
  const approved = count('approved');
  const pending = count('pending');
  let status: BatchSummary['status'];
  if (items.length === 0) status = 'empty';
  else if (needsManual > 0 || failed > 0) status = 'needs_attention';
  else if (succeeded === items.length) status = 'succeeded';
  else if (sent > 0) status = 'in_progress';
  else status = 'queued';

  const succeededCents = items
    .filter((item) => item.writeBackStatus === 'succeeded')
    .reduce((sum, item) => sum + Number(item.amountCents ?? 0), 0);
  return {
    batchId,
    trigger,
    status,
    entries: items.length,
    pending,
    approved,
    sent,
    succeeded,
    failed,
    needsManual,
    totalCents: items.reduce((sum, item) => sum + Number(item.amountCents ?? 0), 0),
    succeededCents,
    quickBooksIds: items
      .map((item) => item.externalId)
      .filter((value): value is string => Boolean(value)),
    createdAt: null,
    items,
  };
}
