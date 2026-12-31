import type {
  QboAttachable,
  QboPurchase,
  QboPurchaseLine,
  QboRef,
} from './quickbooks.types.js';

export function toCents(value: number | string | null | undefined): number {
  if (value === null || value === undefined || value === '') return 0;
  const parsed = typeof value === 'string' ? Number(value) : value;
  if (!Number.isFinite(parsed)) return 0;
  return Math.round(parsed * 100);
}

export function toDollars(cents: number): number {
  return Math.round(cents) / 100;
}

export function toDate(value: string | null | undefined): string | null {
  if (!value) return null;
  // QBO entity dates are already calendar dates; timestamps come from MetaData.
  const match = /^(\d{4}-\d{2}-\d{2})/.exec(value.trim());
  if (match) return match[1];
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 10);
}

export function normaliseVendorName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/\b(?:store|#)\s*\d+\b/g, ' ')
    .replace(/\b(?:inc|llc|ltd|corp|co|company)\b\.?/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export type MappedCostType = 'material' | 'labour' | 'other';

export function inferCostType(lines: MappedPurchaseLine[]): MappedCostType {
  const text = lines
    .flatMap((line) => [line.accountName, line.itemName, line.description])
    .filter((value): value is string => Boolean(value))
    .join(' ')
    .toLowerCase();
  if (/(labou?r|crew|subcontract|payroll|wage|hourly|service)/.test(text)) {
    return 'labour';
  }
  if (/(material|part|product|supply|equipment|fixture|inventory)/.test(text)) {
    return 'material';
  }
  return 'other';
}

export interface MappedPurchaseLine {
  lineNo: number;
  description: string | null;
  amountCents: number;
  accountRef: string | null;
  accountName: string | null;
  itemRef: string | null;
  itemName: string | null;
  projectRef: string | null;
  projectName: string | null;
  customerRef: string | null;
  customerName: string | null;
  raw: unknown;
}

export interface MappedPurchase {
  externalId: string;
  syncToken: string | null;
  docNumber: string | null;
  amountCents: number;
  incurredOn: string;
  description: string | null;
  vendorName: string | null;
  vendorExternalId: string | null;
  vendorType: string | null;
  costType: MappedCostType;
  paymentType: string | null;
  accountRef: string | null;
  currency: string | null;
  lines: MappedPurchaseLine[];
  /** Primary job reference chosen from ProjectRef first, then CustomerRef. */
  jobRef: { value: string; name: string | null } | null;
  allJobRefs: { value: string; name: string | null }[];
  raw: QboPurchase;
}

function refInfo(ref: QboRef | null | undefined): {
  value: string | null;
  name: string | null;
} {
  if (!ref?.value) return { value: null, name: null };
  return { value: String(ref.value), name: ref.name?.trim() || null };
}

function lineDescription(line: QboPurchaseLine): string | null {
  const itemDetail = line.ItemBasedExpenseLineDetail ?? null;
  const accountDetail = line.AccountBasedExpenseLineDetail ?? null;
  return (
    line.Description?.trim() ||
    itemDetail?.ItemRef?.name?.trim() ||
    accountDetail?.AccountRef?.name?.trim() ||
    null
  );
}

function lineRefs(line: QboPurchaseLine): {
  account: { value: string | null; name: string | null };
  item: { value: string | null; name: string | null };
  project: { value: string | null; name: string | null };
  customer: { value: string | null; name: string | null };
} {
  const accountDetail = line.AccountBasedExpenseLineDetail ?? null;
  const itemDetail = line.ItemBasedExpenseLineDetail ?? null;
  return {
    account: refInfo(accountDetail?.AccountRef),
    item: refInfo(itemDetail?.ItemRef),
    project: refInfo(itemDetail?.ProjectRef ?? accountDetail?.ProjectRef),
    customer: refInfo(itemDetail?.CustomerRef ?? accountDetail?.CustomerRef),
  };
}

export function mapPurchase(node: QboPurchase): MappedPurchase | null {
  if (!node?.Id) return null;
  const incurredOn =
    toDate(node.TxnDate) ?? toDate(node.MetaData?.CreateTime) ?? null;
  if (!incurredOn) return null;

  const rawLines = Array.isArray(node.Line) ? node.Line : [];
  const lines: MappedPurchaseLine[] = rawLines.map((line, index) => {
    const refs = lineRefs(line);
    return {
      lineNo: line.LineNum ?? index + 1,
      description: lineDescription(line),
      amountCents: toCents(line.Amount),
      accountRef: refs.account.value,
      accountName: refs.account.name,
      itemRef: refs.item.value,
      itemName: refs.item.name,
      projectRef: refs.project.value,
      projectName: refs.project.name,
      customerRef: refs.customer.value,
      customerName: refs.customer.name,
      raw: line,
    };
  });

  const totalFromLines = lines.reduce((sum, line) => sum + line.amountCents, 0);
  const amountCents =
    node.TotalAmt !== undefined && node.TotalAmt !== null
      ? toCents(node.TotalAmt)
      : totalFromLines;

  const entity = refInfo(node.EntityRef);
  const entityType = node.EntityRef?.type
    ? String(node.EntityRef.type).trim().toLowerCase()
    : null;
  const isVendor = !entityType || entityType === 'vendor';
  const vendorName = isVendor ? entity.name : null;
  const lineDescriptions = lines
    .map((line) => line.description)
    .filter((value): value is string => Boolean(value));
  const description =
    node.PrivateNote?.trim() ||
    lineDescriptions.join(' · ') ||
    (node.DocNumber ? `QuickBooks purchase ${node.DocNumber}` : null);

  const allJobRefs: { value: string; name: string | null }[] = [];
  const seen = new Set<string>();
  const addRef = (value: string | null, name: string | null) => {
    if (!value || seen.has(value)) return;
    seen.add(value);
    allJobRefs.push({ value, name });
  };
  for (const line of lines) addRef(line.projectRef, line.projectName);
  for (const line of lines) addRef(line.customerRef, line.customerName);

  return {
    externalId: String(node.Id),
    syncToken: node.SyncToken != null ? String(node.SyncToken) : null,
    docNumber: node.DocNumber != null ? String(node.DocNumber) : null,
    amountCents,
    incurredOn,
    description,
    vendorName,
    vendorExternalId: isVendor ? entity.value : null,
    vendorType: entityType,
    costType: inferCostType(lines),
    paymentType: node.PaymentType ?? null,
    accountRef: refInfo(node.AccountRef).value,
    currency: node.CurrencyRef?.value ? String(node.CurrencyRef.value) : null,
    lines,
    jobRef: allJobRefs[0] ?? null,
    allJobRefs,
    raw: node,
  };
}

export interface MappedAttachable {
  externalId: string;
  fileName: string;
  note: string | null;
  category: string | null;
  contentType: string;
  sizeBytes: number;
  downloadUri: string | null;
  targetPurchaseId: string | null;
  targetRefs: { type: string; value: string }[];
  raw: QboAttachable;
}

export function mapAttachable(node: QboAttachable): MappedAttachable | null {
  if (!node?.Id) return null;
  const refs = Array.isArray(node.AttachableRef) ? node.AttachableRef : [];
  const targetRefs = refs
    .map((ref) => ({
      type: String(ref.EntityRef?.type ?? '').trim(),
      value: String(ref.EntityRef?.value ?? '').trim(),
    }))
    .filter((ref) => ref.type && ref.value);
  const purchaseRef = targetRefs.find(
    (ref) => ref.type.toLowerCase() === 'purchase',
  );
  return {
    externalId: String(node.Id),
    fileName: node.FileName?.trim() || `quickbooks-${node.Id}`,
    note: node.Note?.trim() || null,
    category: node.Category ?? null,
    contentType: node.ContentType?.trim() || 'application/octet-stream',
    sizeBytes: Number(node.Size ?? 0),
    downloadUri: node.TempDownloadUri ?? node.FileAccessUri ?? null,
    targetPurchaseId: purchaseRef?.value ?? null,
    targetRefs,
    raw: node,
  };
}

export interface PurchaseDraftConfig {
  paymentAccountId: string;
  expenseAccountId: string;
  paymentType: 'Cash' | 'Check' | 'CreditCard';
}

export interface PurchaseDraftAllocation {
  jobId: string;
  amountCents: number;
  jobNumber: string | null;
  jobReference: string | null;
  jobSourceExternalId: string | null;
  jobLabel: string | null;
}

export interface PurchaseDraftInput {
  costRecordId: string;
  amountCents: number;
  incurredOn: string;
  description: string | null;
  vendorName: string | null;
  vendorQboId: string | null;
  allocations: PurchaseDraftAllocation[];
}

export interface QuickBooksPurchaseDraft {
  PaymentType: 'Cash' | 'Check' | 'CreditCard';
  AccountRef: { value: string };
  EntityRef?: { value: string; type: 'Vendor' };
  TxnDate: string;
  PrivateNote: string;
  Line: {
    DetailType: 'AccountBasedExpenseLineDetail';
    Amount: number;
    Description?: string;
    AccountBasedExpenseLineDetail: {
      AccountRef: { value: string };
      ProjectRef?: { value: string };
      CustomerRef?: { value: string };
    };
  }[];
}

function trimNote(value: string): string {
  return value.length > 4000 ? `${value.slice(0, 3997)}...` : value;
}

/** Maps one approved local cost (and its job allocations) to a QBO Purchase. */
export function buildPurchaseDraft(
  input: PurchaseDraftInput,
  config: PurchaseDraftConfig,
): QuickBooksPurchaseDraft {
  const noteParts = [
    input.description,
    input.vendorName ? `Vendor: ${input.vendorName}` : null,
    `Fynance cost ${input.costRecordId}`,
  ].filter(Boolean);
  const privateNote = trimNote(noteParts.join(' · '));

  const allocations =
    input.allocations.length > 0
      ? input.allocations
      : [
          {
            jobId: '',
            amountCents: input.amountCents,
            jobNumber: null,
            jobReference: null,
            jobSourceExternalId: null,
            jobLabel: null,
          },
        ];

  const draft: QuickBooksPurchaseDraft = {
    PaymentType: config.paymentType,
    AccountRef: { value: config.paymentAccountId },
    TxnDate: input.incurredOn,
    PrivateNote: privateNote,
    Line: allocations.map((allocation) => {
      const jobRef =
        allocation.jobReference ||
        allocation.jobNumber ||
        allocation.jobSourceExternalId ||
        allocation.jobId ||
        null;
      const detail: {
        AccountRef: { value: string };
        ProjectRef?: { value: string };
      } = {
        AccountRef: { value: config.expenseAccountId },
      };
      if (jobRef) detail.ProjectRef = { value: jobRef };
      const description =
        allocation.jobLabel || allocation.jobReference || allocation.jobNumber
          ? `Job ${allocation.jobReference ?? allocation.jobNumber ?? allocation.jobLabel ?? allocation.jobId}`
          : undefined;
      return {
        DetailType: 'AccountBasedExpenseLineDetail',
        Amount: toDollars(allocation.amountCents),
        ...(description ? { Description: description } : {}),
        AccountBasedExpenseLineDetail: detail,
      };
    }),
  };
  if (input.vendorQboId) {
    draft.EntityRef = { value: input.vendorQboId, type: 'Vendor' };
  }
  return draft;
}

export function buildAttachableMetadata(input: {
  purchaseId: string;
  fileName: string;
  note?: string | null;
  category?: string | null;
}): Record<string, unknown> {
  return {
    FileName: input.fileName,
    Note: input.note ?? undefined,
    Category: input.category ?? 'Receipt',
    AttachableRef: [
      {
        EntityRef: { type: 'Purchase', value: input.purchaseId },
        IncludeOnSend: false,
      },
    ],
  };
}
