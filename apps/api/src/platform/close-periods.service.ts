import { BadRequestException, Injectable } from '@nestjs/common';
import { ConvexService } from '../db/convex.service.js';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-\d{2}$/;

function period(periodType: unknown, periodKey: unknown) {
  if (periodType !== 'day' && periodType !== 'month') {
    throw new BadRequestException('periodType must be day or month');
  }
  if (typeof periodKey !== 'string') throw new BadRequestException('periodKey is required');
  const key = periodKey.trim();
  if (periodType === 'day' && !DAY.test(key)) {
    throw new BadRequestException('periodKey must be YYYY-MM-DD for a day');
  }
  if (periodType === 'month' && !MONTH.test(key)) {
    throw new BadRequestException('periodKey must be YYYY-MM for a month');
  }
  return { periodType, periodKey: key };
}

function stringArray(value: unknown, field: string): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new BadRequestException(`${field} must be an array of strings`);
  }
  return value as string[];
}

@Injectable()
export class ClosePeriodsService {
  constructor(private readonly convex: ConvexService) {}

  get(orgId: string, periodType: string, periodKey: string) {
    const valid = period(periodType, periodKey);
    return this.convex.query('closePeriods:get', { orgId, ...valid });
  }

  list(orgId: string, periodType?: string) {
    if (periodType !== undefined && periodType !== 'day' && periodType !== 'month') {
      throw new BadRequestException('periodType must be day or month');
    }
    return this.convex.query('closePeriods:list', {
      orgId,
      periodType: periodType ?? null,
      limit: 60,
    });
  }

  close(
    orgId: string,
    actorId: string | null,
    body:
      | {
          periodType?: unknown;
          periodKey?: unknown;
          totals?: unknown;
          jobIds?: unknown;
          batchId?: unknown;
          changeOrderIds?: unknown;
          notes?: unknown;
        }
      | undefined,
  ) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new BadRequestException('body must be an object');
    }
    const valid = period(body.periodType, body.periodKey);
    return this.convex.mutation('closePeriods:close', {
      orgId,
      ...valid,
      totals: body.totals ?? null,
      jobIds: stringArray(body.jobIds, 'jobIds') ?? [],
      batchId: typeof body.batchId === 'string' ? body.batchId : null,
      changeOrderIds: stringArray(body.changeOrderIds, 'changeOrderIds') ?? [],
      notes: typeof body.notes === 'string' ? body.notes.trim().slice(0, 2000) : null,
      actorId,
    });
  }

  reopen(
    orgId: string,
    actorId: string | null,
    body: { periodType?: unknown; periodKey?: unknown; notes?: unknown } | undefined,
  ) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new BadRequestException('body must be an object');
    }
    const valid = period(body.periodType, body.periodKey);
    return this.convex.mutation('closePeriods:reopen', {
      orgId,
      ...valid,
      notes: typeof body.notes === 'string' ? body.notes.trim().slice(0, 2000) : null,
      actorId,
    });
  }
}
