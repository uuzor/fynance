import { BadRequestException, Injectable } from '@nestjs/common';
import { ConvexService } from '../db/convex.service.js';

export interface UsageInput {
  feature?: unknown;
  quantity?: unknown;
  unit?: unknown;
  source?: unknown;
  metadata?: unknown;
}

@Injectable()
export class BillingService {
  constructor(private readonly convex: ConvexService) {}

  snapshot(orgId: string) {
    return this.convex.query('billing:snapshot', { orgId });
  }

  recordUsage(orgId: string, input: UsageInput | undefined) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new BadRequestException('body must be an object');
    }
    if (typeof input.feature !== 'string' || !input.feature.trim()) {
      throw new BadRequestException('feature is required');
    }
    const quantity = Number(input.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 1_000_000) {
      throw new BadRequestException('quantity must be a positive number');
    }
    if (typeof input.unit !== 'string' || !input.unit.trim()) {
      throw new BadRequestException('unit is required');
    }
    if (typeof input.source !== 'string' || !input.source.trim()) {
      throw new BadRequestException('source is required');
    }
    return this.convex.mutation('billing:recordUsage', {
      orgId,
      feature: input.feature.trim().slice(0, 80),
      quantity,
      unit: input.unit.trim().slice(0, 40),
      source: input.source.trim().slice(0, 80),
      metadata: input.metadata ?? null,
    });
  }
}
