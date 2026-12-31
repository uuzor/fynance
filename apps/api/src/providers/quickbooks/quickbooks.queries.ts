export const PURCHASE_FIELDS = [
  'Id',
  'SyncToken',
  'DocNumber',
  'TxnDate',
  'PaymentType',
  'AccountRef',
  'EntityRef',
  'PrivateNote',
  'TotalAmt',
  'CurrencyRef',
  'Line',
  'MetaData',
].join(', ');

export const ATTACHABLE_FIELDS = [
  'Id',
  'SyncToken',
  'FileName',
  'Note',
  'Category',
  'ContentType',
  'Size',
  'FileAccessUri',
  'TempDownloadUri',
  'AttachableRef',
  'MetaData',
].join(', ');

export function purchaseQuery(): string {
  return `select ${PURCHASE_FIELDS} from Purchase maxresults 100`;
}

export function purchasePageQuery(
  startPosition: number,
  pageSize = 100,
  since: string | null = null,
): string {
  const where = since
    ? ` where MetaData.LastUpdatedTime > '${since.replace(/'/g, "''")}'`
    : '';
  return `select ${PURCHASE_FIELDS} from Purchase${where} startposition ${Math.max(1, startPosition)} maxresults ${Math.max(1, Math.min(1000, pageSize))}`;
}

export function attachablePageQuery(startPosition: number, pageSize = 100): string {
  return `select ${ATTACHABLE_FIELDS} from Attachable startposition ${Math.max(1, startPosition)} maxresults ${Math.max(1, Math.min(1000, pageSize))}`;
}
