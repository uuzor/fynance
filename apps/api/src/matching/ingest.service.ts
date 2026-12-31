import { Injectable, Logger, Optional } from '@nestjs/common';
import type { AiJobCandidate, CaptureFacts } from '../ai/ai.types.js';
import { JobClassifier } from '../ai/job-classifier.js';
import { ConvexService } from '../db/convex.service.js';
import type { DuplicateResult } from './duplicates.service.js';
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
  classified?: number;
}

interface ExceptionCostFacts extends CaptureFacts {
  workerName: string | null;
  matchMethod: string | null;
  status: string;
}

/**
 * One entry point for every cost ingest. Convex runs duplicate detection before
 * scoring so a record that is already the weaker half of a pair never asks.
 */
@Injectable()
export class CostIngestService {
  private readonly logger = new Logger(CostIngestService.name);

  constructor(
    private readonly convex: ConvexService,
    @Optional() private readonly matching?: MatchingService,
    @Optional() private readonly classifier?: JobClassifier,
  ) {}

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
      const result = await this.convex.mutation<CostIngestSweep>(
        'matching:runSweep',
        {
          orgId,
          limit: Math.max(1, Math.min(1000, Math.trunc(limit))),
        },
      );
      let classified = 0;
      try {
        classified = await this.classifyExceptions(orgId);
      } catch (error) {
        this.logger.warn(`cost classification failed: ${(error as Error).message}`);
      }
      return { ...result, classified };
    } catch (error) {
      this.logger.warn(`cost sweep failed: ${(error as Error).message}`);
      return { processed: 0, skipped: 0, failed: 1, duplicates: 0, proposed: 0 };
    }
  }

  /**
   * The rules pass stays deterministic. Only ambiguous, still-open imported
   * costs reach the classifier, so a sync never waits on the model.
   */
  async classifyExceptions(orgId: string, limit = 10): Promise<number> {
    if (!this.classifier?.configured || !this.matching) return 0;
    const costs = await this.convex.query<Array<{ id: string }>>(
      'matching:exceptionCosts',
      { orgId, limit },
    );
    let classified = 0;
    for (const cost of costs) {
      try {
        const facts = await this.convex.query<ExceptionCostFacts | null>(
          'matching:costFacts',
          { orgId, costRecordId: cost.id, workerId: null },
        );
        if (!facts) continue;
        const candidates = await this.matching.candidatesForAi(orgId, cost.id, null);
        if (candidates.length === 0) continue;
        const [top, second] = candidates as AiJobCandidate[];
        const confident =
          top.rulesScore >= 0.7 &&
          (!second || top.rulesScore - second.rulesScore >= 0.1);
        if (confident) continue;
        const result = await this.classifier.classify({
          facts,
          candidates,
          workerName: facts.workerName,
        });
        if (!result) continue;
        await this.matching.saveAiCandidates(
          orgId,
          cost.id,
          `llm:${result.model}`,
          result.matches,
        );
        if (result.matches.length > 0) classified += 1;
      } catch (error) {
        this.logger.warn(
          `cost ${cost.id} classification failed: ${(error as Error).message}`,
        );
      }
    }
    return classified;
  }
}

