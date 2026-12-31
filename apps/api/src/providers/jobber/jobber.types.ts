export interface JobberMoney {
  total?: number | null;
  invoicedTotal?: number | null;
}

export interface JobberClientNode {
  id: string;
  firstName?: string | null;
  lastName?: string | null;
  companyName?: string | null;
}

export interface JobberAddress {
  street1?: string | null;
  street2?: string | null;
  city?: string | null;
  province?: string | null;
  postalCode?: string | null;
  country?: string | null;
}

export interface JobberProperty {
  id: string;
  address?: JobberAddress | null;
}

export interface JobberVisit {
  id: string;
  startAt?: string | null;
  endAt?: string | null;
  visitStatus?: string | null;
  assignedUsers?: { edges?: { node: JobberUser }[] } | null;
}

export interface JobberLineItemNode {
  id: string;
  name?: string | null;
  description?: string | null;
  quantity?: number | null;
  unitCost?: number | null;
  totalCost?: number | null;
  unitPrice?: number | null;
  totalPrice?: number | null;
  category?: string | null;
}

export interface JobberJob extends JobberMoney {
  id: string;
  jobNumber?: number | null;
  title?: string | null;
  jobStatus?: string | null;
  jobType?: string | null;
  startAt?: string | null;
  endAt?: string | null;
  completedAt?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  client?: JobberClientNode | null;
  property?: JobberProperty | null;
  visits?: { edges?: { node: JobberVisit }[] } | null;
  lineItems?: { nodes?: JobberLineItemNode[] | null } | null;
}

export interface JobberExpense {
  id: string;
  title?: string | null;
  description?: string | null;
  date?: string | null;
  total?: number | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  linkedJob?: { id: string } | null;
}

export interface JobberUser {
  id: string;
  name?: { full?: string | null } | null;
}

export interface JobberTimesheet {
  id: string;
  startAt?: string | null;
  endAt?: string | null;
  finalDuration?: number | null;
  labourRate?: number | null;
  approved?: boolean | null;
  payable?: boolean | null;
  job?: { id: string } | null;
  user?: JobberUser | null;
}

export interface JobberConnection<T> {
  edges?: { node: T }[];
  pageInfo?: { hasNextPage: boolean; endCursor: string | null };
}

export interface JobberGraphqlErrorShape {
  message: string;
  path?: (string | number)[];
  extensions?: { code?: string; [key: string]: unknown };
}

export interface JobberGraphqlResponse<T> {
  data?: T;
  errors?: JobberGraphqlErrorShape[];
  extensions?: { cost?: { requestedQueryCost?: number; actualQueryCost?: number; throttleStatus?: Record<string, number> } };
}
