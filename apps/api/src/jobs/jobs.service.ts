import { BadRequestException, Injectable } from '@nestjs/common';
import { ConvexService } from '../db/convex.service.js';
import { requestActorId } from '../tenancy/actor.js';

export interface JobListQuery {
  status?: string;
  review?: string;
  q?: string;
  limit?: number;
  offset?: number;
}

export interface OwnerFlag {
  id: string;
  jobId: string;
  text: string;
  at: string;
  author: string | null;
}

export interface JobLabels {
  id: string;
  jobNumber: string | null;
  title: string | null;
  displayName: string | null;
  reference: string | null;
  label: string;
}

interface JobLabelRow {
  id: string;
  job_number: string | null;
  title: string | null;
  display_name: string | null;
  reference: string | null;
  label?: string;
}

const EDITABLE_KEYS = ['displayName', 'reference'] as const;
type EditableKey = (typeof EDITABLE_KEYS)[number];

function toJobLabels(row: JobLabelRow): JobLabels {
  return {
    id: row.id,
    jobNumber: row.job_number,
    title: row.title,
    displayName: row.display_name,
    reference: row.reference,
    label:
      row.label ??
      row.display_name ??
      row.title ??
      row.job_number ??
      row.id.slice(0, 8),
  };
}

function asLabel(key: string, value: unknown, max: number): string | null {
  if (value === null) return null;
  if (typeof value !== 'string') throw new BadRequestException(`${key}: must be text or null`);
  const text = value.trim();
  if (text.length === 0) return null;
  if (text.length > max) throw new BadRequestException(`${key}: must be ${max} characters or fewer`);
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 32 || code === 127) {
      throw new BadRequestException(`${key}: must not contain control characters`);
    }
  }
  return text;
}

export function normaliseJobLabelPatch(
  body: unknown,
  current: JobLabels,
): { labels: JobLabels; changed: Partial<JobLabels> } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new BadRequestException('body must be an object');
  }
  const input = body as Record<string, unknown>;
  for (const key of Object.keys(input)) {
    if (!EDITABLE_KEYS.includes(key as EditableKey)) {
      throw new BadRequestException(`unknown field: ${key}`);
    }
  }
  if (!('displayName' in input) && !('reference' in input)) {
    throw new BadRequestException('body needs displayName or reference');
  }

  const displayName = 'displayName' in input ? asLabel('displayName', input.displayName, 120) : current.displayName;
  const reference = 'reference' in input ? asLabel('reference', input.reference, 40) : current.reference;
  const labels: JobLabels = {
    ...current,
    displayName,
    reference,
    label: displayName ?? current.title ?? current.jobNumber ?? current.id.slice(0, 8),
  };

  const changed: Partial<JobLabels> = {};
  if (displayName !== current.displayName) changed.displayName = displayName;
  if (reference !== current.reference) changed.reference = reference;
  return { labels, changed };
}

function boundedInteger(value: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = value === undefined || value.trim() === '' ? fallback : Number(value);
  if (!Number.isFinite(parsed) || !Number.isInteger(parsed)) return fallback;
  return Math.min(Math.max(parsed, min), max);
}


function fromLabelRow(row: {
  id: string;
  job_number: string | null;
  title: string | null;
  display_name: string | null;
  reference: string | null;
}): JobLabels {
  return toJobLabels(row);
}

const CREATE_JOB_KEYS = new Set([
  'name',
  'customerName',
  'reference',
  'status',
  'startAt',
  'endAt',
  'completedAt',
  'quotedTotalCents',
  'materialBudgetCents',
  'labourBudgetCents',
  'address',
]);
const CREATE_ADDRESS_KEYS = new Set([
  'line1',
  'line2',
  'city',
  'region',
  'postalCode',
  'country',
]);
const CREATE_STATUSES = new Set(['unscheduled', 'scheduled', 'in_progress', 'completed']);

function createText(
  value: unknown,
  field: string,
  max: number,
  required: boolean,
): string | null {
  if (value === undefined || value === null) {
    if (required) throw new BadRequestException(`${field} is required`);
    return null;
  }
  if (typeof value !== 'string') throw new BadRequestException(`${field} must be text`);
  const text = value.trim();
  if (!text) {
    if (required) throw new BadRequestException(`${field} is required`);
    return null;
  }
  if (text.length > max) {
    throw new BadRequestException(`${field} must be ${max} characters or fewer`);
  }
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 32 || code === 127) {
      throw new BadRequestException(`${field} contains invalid characters`);
    }
  }
  return text;
}

function createCents(value: unknown, field: string): number {
  if (value === undefined || value === null) return 0;
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value)) {
    throw new BadRequestException(`${field} must be an integer in cents`);
  }
  if (value < 0) throw new BadRequestException(`${field} must not be negative`);
  if (value > 1_000_000_000_000) throw new BadRequestException(`${field} is too large`);
  return value;
}

function createOptionalCents(value: unknown, field: string): number | null {
  if (value === undefined || value === null || value === '') return null;
  return createCents(value, field);
}

function createDate(value: unknown, field: string): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') throw new BadRequestException(`${field} must be a date`);
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new BadRequestException(`${field} must be a valid date`);
  }
  return parsed.toISOString();
}

export interface CreateJobInput {
  name: string;
  customerName: string;
  reference: string | null;
  status: string;
  startAt: string | null;
  endAt: string | null;
  completedAt: string | null;
  quotedTotalCents: number;
  materialBudgetCents: number | null;
  labourBudgetCents: number | null;
  address: {
    line1: string | null;
    line2: string | null;
    city: string | null;
    region: string | null;
    postalCode: string | null;
    country: string | null;
  } | null;
}

export function normaliseCreateJob(body: unknown): CreateJobInput {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new BadRequestException('body must be an object');
  }
  const input = body as Record<string, unknown>;
  for (const key of Object.keys(input)) {
    if (!CREATE_JOB_KEYS.has(key)) {
      throw new BadRequestException(`unknown field: ${key}`);
    }
  }

  const name = createText(input.name, 'name', 200, true) as string;
  const customerName = createText(input.customerName, 'customerName', 200, true) as string;
  const reference = createText(input.reference, 'reference', 40, false);
  const status =
    input.status === undefined || input.status === null || input.status === ''
      ? 'scheduled'
      : typeof input.status === 'string'
        ? input.status.trim()
        : '';
  if (!CREATE_STATUSES.has(status)) throw new BadRequestException('status is invalid');

  const startAt = createDate(input.startAt, 'startAt');
  const endAt = createDate(input.endAt, 'endAt');
  if (startAt && endAt && endAt < startAt) {
    throw new BadRequestException('endAt must be after startAt');
  }

  let address: CreateJobInput['address'] = null;
  if (input.address !== undefined && input.address !== null) {
    if (typeof input.address !== 'object' || Array.isArray(input.address)) {
      throw new BadRequestException('address must be an object');
    }
    const rawAddress = input.address as Record<string, unknown>;
    for (const key of Object.keys(rawAddress)) {
      if (!CREATE_ADDRESS_KEYS.has(key)) {
        throw new BadRequestException(`unknown address field: ${key}`);
      }
    }
    address = {
      line1: createText(rawAddress.line1, 'address.line1', 200, false),
      line2: createText(rawAddress.line2, 'address.line2', 200, false),
      city: createText(rawAddress.city, 'address.city', 120, false),
      region: createText(rawAddress.region, 'address.region', 120, false),
      postalCode: createText(rawAddress.postalCode, 'address.postalCode', 30, false),
      country: createText(rawAddress.country, 'address.country', 2, false),
    };
    if (
      !address.line1 &&
      !address.line2 &&
      !address.city &&
      !address.region &&
      !address.postalCode &&
      !address.country
    ) {
      address = null;
    }
  }

  return {
    name,
    customerName,
    reference,
    status,
    startAt,
    endAt,
    completedAt: createDate(input.completedAt, 'completedAt'),
    quotedTotalCents: createCents(input.quotedTotalCents, 'quotedTotalCents'),
    materialBudgetCents: createOptionalCents(
      input.materialBudgetCents,
      'materialBudgetCents',
    ),
    labourBudgetCents: createOptionalCents(input.labourBudgetCents, 'labourBudgetCents'),
    address,
  };
}

@Injectable()
export class JobsService {
  constructor(private readonly convex: ConvexService) {}

  async create(orgId: string, body: unknown): Promise<unknown> {
    const input = normaliseCreateJob(body);
    const jobId = await this.convex.mutation<string>('jobs:createManual', {
      orgId,
      ...input,
      actorId: requestActorId(orgId),
    });
    return await this.detail(orgId, jobId);
  }

  async list(orgId: string, query: JobListQuery) {
    const limit = boundedInteger(String(query.limit ?? ''), 50, 1, 200);
    const offset = boundedInteger(String(query.offset ?? ''), 0, 0, Number.MAX_SAFE_INTEGER);
    const q = query.q?.trim() || null;
    return await this.convex.query('jobs:list', {
      orgId,
      status: query.status ?? null,
      review: query.review ?? null,
      q,
      limit,
      offset,
    });
  }

  async detail(orgId: string, jobId: string) {
    return await this.convex.query('jobs:detail', { orgId, jobId });
  }

  async listOwnerFlags(orgId: string): Promise<OwnerFlag[]> {
    return await this.convex.query<OwnerFlag[]>('jobs:listOwnerFlags', { orgId });
  }

  async addOwnerFlag(orgId: string, jobId: string, body: unknown): Promise<OwnerFlag> {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new BadRequestException('body must be an object');
    }
    const input = body as { text?: unknown; body?: unknown };
    const raw = input.text ?? input.body;
    if (typeof raw !== 'string') throw new BadRequestException('text: must be text');
    const text = raw.trim();
    if (!text) throw new BadRequestException('text: is required');
    if (text.length > 500) throw new BadRequestException('text: must be 500 characters or fewer');

    return await this.convex.mutation<OwnerFlag>('jobs:addOwnerFlag', {
      orgId,
      jobId,
      text,
      actorId: requestActorId(orgId),
    });
  }

  async updateLabels(orgId: string, jobId: string, body: unknown): Promise<JobLabels> {
    const currentRow = await this.convex.query<{
      id: string;
      job_number: string | null;
      title: string | null;
      display_name: string | null;
      reference: string | null;
    }>('jobs:getLabels', { orgId, jobId });
    const before = fromLabelRow(currentRow);
    const { labels, changed } = normaliseJobLabelPatch(body, before);
    if (Object.keys(changed).length === 0) return before;

    const saved = await this.convex.mutation<{
      id: string;
      job_number: string | null;
      title: string | null;
      display_name: string | null;
      reference: string | null;
    }>('jobs:updateLabels', {
      orgId,
      jobId,
      displayName: labels.displayName,
      reference: labels.reference,
      changed,
      actorId: requestActorId(orgId),
    });
    return fromLabelRow(saved);
  }
}
