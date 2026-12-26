import { Injectable, Logger } from '@nestjs/common';
import { DbService } from '../db/db.service.js';
import {
  DuplicatesService,
  type DuplicateResult,
} from './duplicates.service.js';
import { MatchingService, type ProposedJob } from './matching.service.js';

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

interface CostState {
  status: string;
  allocated_cents: number;
  superseded_by_id: string | null;
}

const OPEN_COST_SQL = `
  select id
    from cost_record
   where org_id = $1
     and status in ('unmatched', 'proposed')
     and allocated_cents = 0
     and superseded_by_id is null
   order by updated_at desc, id
   limit $2
`;

/**
 * One entry point for every cost ingest. Duplicate detection always runs before
 * scoring so a record that is already the weaker half of a pair never produces
 * a second question.
 */
@Injectable()
export class CostIngestService {
  private readonly logger = new Logger(CostIngestService.name);

  constructor(
    private readonly db: DbService,
    private readonly duplicates: DuplicatesService,
    private readonly matching: MatchingService,
  ) {}

  async process(
    orgId: string,
    costRecordId: string,
    workerId: string | null = null,
  ): Promise<CostIngestResult> {
    const state = await this.db.withOrg(orgId, async (client) => {
      const result = await client.query<CostState>(
        `select status::text, allocated_cents, superseded_by_id
           from cost_record where id = $1`,
        [costRecordId],
      );
      return result.rows[0] ?? null;
    });

    if (
      !state ||
      state.superseded_by_id ||
      Number(state.allocated_cents) > 0 ||
      !['unmatched', 'proposed'].includes(state.status)
    ) {
      return { skipped: true, duplicate: null, candidates: [] };
    }

    const duplicate = await this.duplicates.detect(orgId, costRecordId);
    if (duplicate.linked && duplicate.state === 'confirmed') {
      return { skipped: true, duplicate, candidates: [] };
    }

    const candidates = await this.matching.propose(
      orgId,
      costRecordId,
      workerId,
    );
    return { skipped: false, duplicate, candidates };
  }

  /** Re-score every open cost. Used after a provider sync brings new rows in. */
  async sweep(orgId: string, limit = 200): Promise<CostIngestSweep> {
    const rows = await this.db.withOrg(orgId, async (client) => {
      const result = await client.query<{ id: string }>(OPEN_COST_SQL, [
        orgId,
        Math.max(1, Math.min(1000, Math.trunc(limit))),
      ]);
      return result.rows;
    });

    const stats: CostIngestSweep = {
      processed: 0,
      skipped: 0,
      failed: 0,
      duplicates: 0,
      proposed: 0,
    };

    for (const row of rows) {
      try {
        const result = await this.process(orgId, row.id);
        if (result.skipped) stats.skipped += 1;
        else stats.processed += 1;
        if (result.duplicate?.linked) stats.duplicates += 1;
        if (result.candidates.length > 0) stats.proposed += 1;
      } catch (error) {
        stats.failed += 1;
        this.logger.warn(
          `cost ingest failed for ${row.id}: ${(error as Error).message}`,
        );
      }
    }

    return stats;
  }
}
