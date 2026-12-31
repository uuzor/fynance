import { Injectable } from '@nestjs/common';
import { ConvexService } from '../db/convex.service.js';
import type { AiJobCandidate, AiJobMatch } from '../ai/ai.types.js';

export interface ProposedJob {
  jobId: string;
  title: string;
  score: number;
  signals: Record<string, unknown>;
  reason?: string;
}

export function compareProposedJobs(
  a: Pick<ProposedJob, 'jobId' | 'score'>,
  b: Pick<ProposedJob, 'jobId' | 'score'>,
): number {
  if (b.score !== a.score) return b.score - a.score;
  return a.jobId < b.jobId ? -1 : a.jobId > b.jobId ? 1 : 0;
}

export function nextCostStatus(
  topScore: number | null | undefined,
  askThreshold: number,
  autoProposeEnabled: boolean,
): 'proposed' | 'unmatched' {
  return autoProposeEnabled &&
    topScore !== null &&
    topScore !== undefined &&
    topScore >= askThreshold
    ? 'proposed'
    : 'unmatched';
}

@Injectable()
export class MatchingService {
  constructor(private readonly convex: ConvexService) {}

  /**
   * Score open jobs for a cost record and persist the ranked candidates.
   * Never allocates: a human or the technician confirms.
   */
  async propose(
    orgId: string,
    costRecordId: string,
    workerId: string | null = null,
  ): Promise<ProposedJob[]> {
    return await this.convex.mutation<ProposedJob[]>('matching:propose', {
      orgId,
      costRecordId,
      workerId,
    });
  }

  async candidatesForAi(
    orgId: string,
    costRecordId: string,
    workerId: string | null = null,
  ): Promise<AiJobCandidate[]> {
    return await this.convex.query<AiJobCandidate[]>(
      'matching:candidatesForAi',
      { orgId, costRecordId, workerId },
    );
  }

  async saveAiCandidates(
    orgId: string,
    costRecordId: string,
    modelVersion: string,
    candidates: AiJobMatch[],
  ): Promise<ProposedJob[]> {
    return await this.convex.mutation<ProposedJob[]>(
      'matching:saveAiCandidates',
      { orgId, costRecordId, modelVersion, candidates },
    );
  }
}
