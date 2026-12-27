/** Raw QuickBooks Online REST payload shapes used by this adapter. */

export interface QboRef {
  value?: string | null;
  name?: string | null;
  type?: string | null;
}

export interface QboAccountBasedExpenseLineDetail {
  AccountRef?: QboRef | null;
  CustomerRef?: QboRef | null;
  ProjectRef?: QboRef | null;
  BillableStatus?: string | null;
  TaxCodeRef?: QboRef | null;
}

export interface QboItemBasedExpenseLineDetail {
  ItemRef?: QboRef | null;
  CustomerRef?: QboRef | null;
  ProjectRef?: QboRef | null;
  Qty?: number | null;
  UnitPrice?: number | null;
  BillableStatus?: string | null;
  TaxCodeRef?: QboRef | null;
}

export interface QboPurchaseLine {
  Id?: string | null;
  LineNum?: number | null;
  Description?: string | null;
  Amount?: number | null;
  DetailType?: string | null;
  AccountBasedExpenseLineDetail?: QboAccountBasedExpenseLineDetail | null;
  ItemBasedExpenseLineDetail?: QboItemBasedExpenseLineDetail | null;
}

export interface QboPurchase {
  Id: string;
  SyncToken?: string | null;
  DocNumber?: string | null;
  TxnDate?: string | null;
  PaymentType?: string | null;
  AccountRef?: QboRef | null;
  EntityRef?: QboRef | null;
  PrivateNote?: string | null;
  TotalAmt?: number | null;
  CurrencyRef?: QboRef | null;
  Line?: QboPurchaseLine[] | null;
  MetaData?: {
    CreateTime?: string | null;
    LastUpdatedTime?: string | null;
  } | null;
  [key: string]: unknown;
}

export interface QboAttachableRef {
  EntityRef?: QboRef | null;
  IncludeOnSend?: boolean | null;
  Inactive?: boolean | null;
  NoRefOnly?: boolean | null;
}

export interface QboAttachable {
  Id: string;
  SyncToken?: string | null;
  FileName?: string | null;
  Note?: string | null;
  Category?: string | null;
  ContentType?: string | null;
  Size?: number | null;
  FileAccessUri?: string | null;
  TempDownloadUri?: string | null;
  ThumbnailTempDownloadUri?: string | null;
  AttachableRef?: QboAttachableRef[] | null;
  MetaData?: {
    CreateTime?: string | null;
    LastUpdatedTime?: string | null;
  } | null;
  [key: string]: unknown;
}

export interface QboQueryResponse<T> {
  QueryResponse?: {
    [key: string]: T[] | number | undefined;
    startPosition?: number;
    maxResults?: number;
  };
  time?: string;
}

export interface QboFault {
  Error?: { Message?: string; Detail?: string; code?: string }[];
  type?: string;
}

export interface QboErrorResponse {
  Fault?: QboFault;
  [key: string]: unknown;
}
