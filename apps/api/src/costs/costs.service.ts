import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConvexService } from '../db/convex.service.js';
import { requestActorId } from '../tenancy/actor.js';
import { buildReviewItems } from './review.js';

export interface AllocationInput {
  jobId: string;
  amountCents?: number;
}

function bounded(
  value: number | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (value === undefined || !Number.isFinite(value)) return fallback;
  return Math.min(Math.max(Math.trunc(value), min), max);
}

@Injectable()
export class CostsService {
  constructor(private readonly convex: ConvexService) {}

  async review(
    orgId: string,
    options: { kind?: string; limit?: number; offset?: number },
  ) {
    const limit = bounded(options.limit, 50, 1, 200);
    const offset = bounded(options.offset, 0, 0, Number.MAX_SAFE_INTEGER);
    const data = await this.convex.query<{
      bases: Parameters<typeof buildReviewItems>[0];
      candidates: Parameters<typeof buildReviewItems>[1];
      attachments: Parameters<typeof buildReviewItems>[2];
      links: Parameters<typeof buildReviewItems>[3];
      pending: Parameters<typeof buildReviewItems>[4];
      messages: Parameters<typeof buildReviewItems>[5];
      thresholds: Parameters<typeof buildReviewItems>[6];
    }>('costs:reviewData', {
      orgId,
      kind: options.kind ?? null,
      limit,
      offset,
    });

    return {
      items: buildReviewItems(
        data.bases,
        data.candidates,
        data.attachments,
        data.links,
        data.pending,
        data.messages,
        data.thresholds,
      ),
      limit,
      offset,
    };
  }

  async matched(orgId: string, limit = 50) {
    const safeLimit = bounded(limit, 50, 1, 200);
    const items = await this.convex.query<unknown[]>('costs:matched', {
      orgId,
      limit: safeLimit,
    });
    return { items };
  }

  async allocate(
    orgId: string,
    costRecordId: string,
    allocations: AllocationInput[],
    note?: string,
  ) {
    if (!Array.isArray(allocations) || allocations.length === 0) {
      throw new BadRequestException('allocations: must be a non-empty array');
    }
    for (const allocation of allocations) {
      if (
        !allocation ||
        typeof allocation.jobId !== 'string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
          allocation.jobId,
        )
      ) {
        throw new BadRequestException(
          'allocations: each entry needs a valid jobId',
        );
      }
      if (
        allocation.amountCents !== undefined &&
        (!Number.isInteger(allocation.amountCents) ||
          allocation.amountCents <= 0)
      ) {
        throw new BadRequestException(
          'allocations: amountCents must be a positive integer',
        );
      }
    }
    if (
      new Set(allocations.map((allocation) => allocation.jobId)).size !==
      allocations.length
    ) {
      throw new BadRequestException('allocations: each job may appear once');
    }

    const record = await this.convex.query<{
      id: string;
      status: string;
      amount_cents: number;
      allocated_cents: number;
      superseded_by_id: string | null;
      allocations: Array<{ jobId: string; amountCents: number }>;
    } | null>('costs:recordSummary', { orgId, costRecordId });
    if (!record) throw new NotFoundException('cost record not found');
    if (record.superseded_by_id) {
      throw new BadRequestException(
        'cost record is superseded by another record',
      );
    }

    const amount = Number(record.amount_cents);
    const requested = allocations.map((allocation) => ({
      jobId: allocation.jobId,
      amountCents:
        allocation.amountCents ?? Math.floor(amount / allocations.length),
    }));
    const total = requested.reduce(
      (sum, allocation) => sum + allocation.amountCents,
      0,
    );
    if (total > amount) {
      throw new BadRequestException(
        `allocations total ${total} exceeds record amount ${amount}`,
      );
    }
    if (requested.some((allocation) => allocation.amountCents <= 0)) {
      throw new BadRequestException('each allocation must be positive');
    }

    return await this.convex.mutation<{
      costRecord: unknown;
      allocations: typeof requested;
    }>('costs:allocate', {
      orgId,
      costRecordId,
      allocations: requested,
      note: note ?? null,
      actorId: requestActorId(orgId),
    });
  }

  async dismiss(orgId: string, costRecordId: string, reason?: string) {
    const result = await this.convex.mutation<{
      id: string;
      status: string;
    }>('costs:dismiss', {
      orgId,
      costRecordId,
      reason: reason ?? null,
      actorId: requestActorId(orgId),
    });
    return { id: result.id, status: result.status };
  }

  async dispute(orgId: string, costRecordId: string, reason?: string) {
    const result = await this.convex.mutation<{
      id: string;
      status: string;
    }>('costs:dispute', {
      orgId,
      costRecordId,
      reason: reason ?? null,
      actorId: requestActorId(orgId),
    });
    return { id: result.id, status: result.status };
  }

  async alerts(orgId: string, state?: string) {
    return await this.convex.query<unknown[]>('costs:alerts', {
      orgId,
      state: state ?? 'open',
    });
  }

  async acknowledgeAlert(orgId: string, alertId: string) {
    const result = await this.convex.mutation<{
      id: string;
      state: string;
    }>('costs:acknowledgeAlert', {
      orgId,
      alertId,
      actorId: requestActorId(orgId),
    });
    return { id: result.id, status: result.state };
  }
}
