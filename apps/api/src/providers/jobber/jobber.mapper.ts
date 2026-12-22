import type {
  JobberClientNode,
  JobberExpense,
  JobberJob,
  JobberProperty,
  JobberTimesheet,
} from './jobber.types.js';

export type CanonicalJobStatus =
  | 'unscheduled'
  | 'scheduled'
  | 'in_progress'
  | 'completed'
  | 'cancelled'
  | 'archived';

const STATUS_MAP: Record<string, CanonicalJobStatus> = {
  UNSCHEDULED: 'unscheduled',
  SCHEDULED: 'scheduled',
  UPCOMING: 'scheduled',
  IN_PROGRESS: 'in_progress',
  ACTIVE: 'in_progress',
  REQUIRES_INVOICING: 'in_progress',
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
  CANCELED: 'cancelled',
  ARCHIVED: 'archived',
};

export function mapJobStatus(raw: string | null | undefined): CanonicalJobStatus {
  if (!raw) return 'scheduled';
  return STATUS_MAP[raw.toUpperCase()] ?? 'scheduled';
}

/** Provider floats become integer cents once, here, and never again. */
export function toCents(value: number | string | null | undefined): number {
  if (value === null || value === undefined || value === '') return 0;
  const parsed = typeof value === 'string' ? Number(value) : value;
  if (!Number.isFinite(parsed)) return 0;
  return Math.round(parsed * 100);
}

export function toDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 10);
}

export function clientDisplayName(client: JobberClientNode | null | undefined): string {
  if (!client) return 'Unknown client';
  const person = [client.firstName, client.lastName].filter(Boolean).join(' ').trim();
  if (client.companyName && person) return `${client.companyName} (${person})`;
  return client.companyName || person || `Client ${client.id}`;
}

export function propertyFields(property: JobberProperty | null | undefined) {
  const address = property?.address;
  return {
    externalId: property?.id ?? null,
    line1: address?.street1 ?? null,
    line2: address?.street2 ?? null,
    city: address?.city ?? null,
    region: address?.province ?? null,
    postalCode: address?.postalCode ?? null,
    country: address?.country ? address.country.slice(0, 2).toUpperCase() : null,
  };
}

export interface MappedJob {
  externalId: string;
  jobNumber: string | null;
  title: string | null;
  status: CanonicalJobStatus;
  rawStatus: string | null;
  jobType: string | null;
  startAt: string | null;
  endAt: string | null;
  completedAt: string | null;
  quotedTotalCents: number | null;
  invoicedTotalCents: number;
  sourceUpdatedAt: string | null;
  client: { externalId: string; displayName: string } | null;
  property: ReturnType<typeof propertyFields>;
  visits: { externalId: string; startAt: string | null; endAt: string | null; status: string | null }[];
  raw: unknown;
}

export function mapJob(node: JobberJob): MappedJob {
  return {
    externalId: node.id,
    jobNumber: node.jobNumber != null ? String(node.jobNumber) : null,
    title: node.title ?? null,
    status: mapJobStatus(node.jobStatus),
    rawStatus: node.jobStatus ?? null,
    jobType: node.jobType ?? null,
    startAt: node.startAt ?? null,
    endAt: node.endAt ?? null,
    completedAt: node.completedAt ?? null,
    quotedTotalCents: node.total != null ? toCents(node.total) : null,
    invoicedTotalCents: toCents(node.invoicedTotal),
    sourceUpdatedAt: node.updatedAt ?? null,
    client: node.client
      ? { externalId: node.client.id, displayName: clientDisplayName(node.client) }
      : null,
    property: propertyFields(node.property),
    visits: (node.visits?.edges ?? []).map((edge) => ({
      externalId: edge.node.id,
      startAt: edge.node.startAt ?? null,
      endAt: edge.node.endAt ?? null,
      status: edge.node.visitStatus ?? null,
    })),
    raw: node,
  };
}

export interface MappedExpense {
  externalId: string;
  amountCents: number;
  incurredOn: string;
  description: string | null;
  linkedJobExternalId: string | null;
  raw: unknown;
}

export function mapExpense(node: JobberExpense): MappedExpense | null {
  const incurredOn = toDate(node.date ?? node.createdAt ?? null);
  if (!incurredOn) return null;

  const title = node.title ?? null;
  const description = node.description ?? null;
  const text = [title, description].filter(Boolean).join(' — ');

  return {
    externalId: node.id,
    amountCents: toCents(node.total),
    incurredOn,
    description: text.length > 0 ? text : null,
    linkedJobExternalId: node.linkedJob?.id ?? null,
    raw: node,
  };
}

export interface MappedTimesheet {
  externalId: string;
  minutes: number;
  workDate: string;
  startedAt: string | null;
  endedAt: string | null;
  billRateCents: number | null;
  jobExternalId: string | null;
  worker: { externalId: string; displayName: string } | null;
  raw: unknown;
}

export function mapTimesheet(node: JobberTimesheet): MappedTimesheet | null {
  const startedAt = node.startAt ?? null;
  const workDate = toDate(startedAt);
  if (!workDate) return null;

  const seconds = node.finalDuration ?? 0;
  const minutes = Math.max(0, Math.round(seconds / 60));

  return {
    externalId: node.id,
    minutes,
    workDate,
    startedAt,
    endedAt: node.endAt ?? null,
    billRateCents: node.labourRate != null ? toCents(node.labourRate) : null,
    jobExternalId: node.job?.id ?? null,
    worker: node.user
      ? {
          externalId: node.user.id,
          displayName: node.user.name?.full?.trim() || `Crew ${node.user.id.slice(-6)}`,
        }
      : null,
    raw: node,
  };
}
