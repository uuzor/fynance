import { Injectable, Logger } from '@nestjs/common';
import { ConvexService } from '../db/convex.service.js';
import type { DuplicateResult } from './duplicates.service.js';
import type { ProposedJob } from './matching.service.js';

export interface CostIngestResult {
  skipped: boolean;
  duplicate: DuplicateResult | null;
  candidates: ProposedJob[];
}

export interface CostIngestSweep {
  processed: number;
  skipped: number;
  failed: number;
  duplicates: number;
  proposed: number;
}

/**
 * One entry point for every cost ingest. Convex runs duplicate detection before
 * scoring so a record that is already the weaker half of a pair never asks.
 */
@Injectable()
export class CostIngestService {
  private readonly logger = new Logger(CostIngestService.name);

  constructor(private readonly convex: ConvexService) {}

  async process(
    orgId: string,
    costRecordId: string,
    workerId: string | null = null,
  ): Promise<CostIngestResult> {
    return await this.convex.mutation<CostIngestResult>('matching:process', {
      orgId,
      costRecordId,
      workerId,
    });
  }

  /** Re-score every open cost. Used after a provider sync brings new rows in. */
  async sweep(orgId: string, limit = 200): Promise<CostIngestSweep> {
    try {
      return await this.convex.mutation<CostIngestSweep>('matching:runSweep', {
        orgId,
        limit: Math.max(1, Math.min(1000, Math.trunc(limit))),
      });
    } catch (error) {
      this.logger.warn(`cost sweep failed: ${(error as Error).message}`);
      return { processed: 0, skipped: 0, failed: 1, duplicates: 0, proposed: 0 };
    }
  }
}

