import { Injectable } from '@nestjs/common';
import { DbService } from '../db/db.service.js';
import {
  amountFit,
  DEFAULT_THRESHOLDS,
  MODEL_VERSION,
  scoreCandidate,
  tokenOverlap,
  type CandidateFeatures,
} from './scoring.js';

export interface ProposedJob {
  jobId: string;
  title: string;
  score: number;
  signals: Record<string, number>;
}

interface CostRow {
  id: string;
  amount_cents: string;
  currency: string;
  vendor_name_raw: string | null;
  incurred_on: string;
}

interface JobRow {
  id: string;
  title: string | null;
  job_number: string | null;
  days_from_visit: number | null;
  crew_nearby: boolean;
  material_budget: string;
  material_spent: string;
}

interface ThresholdRow {
  auto_propose_enabled: boolean;
  auto_propose_threshold: string;
  ask_threshold: string;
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

const CANDIDATE_SQL = `
  select
    j.id,
    j.title,
    j.job_number,
    (
      select min(abs(v.start_at::date - $2::date))
      from job_visit v
      where v.job_id = j.id and v.start_at is not null
    ) as days_from_visit,
    exists (
      select 1
      from job_worker_day d
      where d.job_id = j.id
        and $3::uuid is not null
        and d.worker_id = $3::uuid
        and abs(d.work_date - $2::date) <= 1
    ) as crew_nearby,
    (
      select coalesce(sum(el.total_cents), 0)
      from estimate_line el
      where el.job_id = j.id and el.line_type = 'material'
    ) as material_budget,
    (
      select coalesce(sum(ca.amount_cents), 0)
      from cost_allocation ca
      join cost_record cr on cr.id = ca.cost_record_id
      where ca.job_id = j.id
        and cr.cost_type = 'material'
        and cr.superseded_by_id is null
    ) as material_spent
  from job j
  where j.org_id = $1
    and j.status in ('scheduled', 'in_progress')
  order by days_from_visit nulls last, j.id
  limit 50
`;

@Injectable()
export class MatchingService {
  constructor(private readonly db: DbService) {}

  /**
   * Score open jobs for a cost record and persist the ranked candidates.
   * Never allocates: a human or the technician confirms.
   */
  async propose(
    orgId: string,
    costRecordId: string,
    workerId: string | null = null,
  ): Promise<ProposedJob[]> {
    return this.db.withOrg(orgId, async (client) => {
      const costResult = await client.query<CostRow>(
        `select id, amount_cents, currency, vendor_name_raw, incurred_on
           from cost_record where id = $1`,
        [costRecordId],
      );
      const cost = costResult.rows[0];
      if (!cost) return [];

      const thresholds = await client.query<ThresholdRow>(
        `select auto_propose_enabled, auto_propose_threshold, ask_threshold
           from org_settings where org_id = $1`,
        [orgId],
      );
      const settings = thresholds.rows[0];
      const ask = settings
        ? Number(settings.ask_threshold)
        : DEFAULT_THRESHOLDS.ask;
      const autoProposeEnabled = settings?.auto_propose_enabled ?? true;

      const jobs = await client.query<JobRow>(CANDIDATE_SQL, [
        orgId,
        cost.incurred_on,
        workerId,
      ]);

      const amountCents = Number(cost.amount_cents);
      const scored: ProposedJob[] = jobs.rows
        .map((job) => {
          const title =
            job.title ??
            (job.job_number ? `Job ${job.job_number}` : 'Untitled job');
          const features: CandidateFeatures = {
            daysFromVisit: job.days_from_visit,
            crewOnSite: false,
            crewNearby: job.crew_nearby,
            categoryOverlap: tokenOverlap(cost.vendor_name_raw, title),
            amountFit: amountFit(
              amountCents,
              Number(job.material_budget),
              Number(job.material_spent),
            ),
            distanceKm: null,
            prior: 0.5,
          };
          const { score, signals } = scoreCandidate(features);
          return { jobId: job.id, title, score, signals };
        })
        .filter((candidate) => candidate.score > 0)
        .sort(compareProposedJobs)
        .slice(0, 3);

      await client.query(
        `delete from match_candidate where cost_record_id = $1 and model_version = $2`,
        [costRecordId, MODEL_VERSION],
      );

      for (const [index, candidate] of scored.entries()) {
        await client.query(
          `insert into match_candidate
             (org_id, cost_record_id, job_id, rank, score, signals, model_version)
           values ($1, $2, $3, $4, $5, $6, $7)
           on conflict (cost_record_id, job_id, model_version) do update
             set rank = excluded.rank, score = excluded.score, signals = excluded.signals`,
          [
            orgId,
            costRecordId,
            candidate.jobId,
            index + 1,
            candidate.score,
            JSON.stringify(candidate.signals),
            MODEL_VERSION,
          ],
        );
      }

      const top = scored[0];
      const nextStatus = nextCostStatus(top?.score, ask, autoProposeEnabled);
      await client.query(
        `update cost_record
            set status = $2::cost_status,
                confidence = $3,
                match_method = $4,
                updated_at = now()
          where id = $1
            and allocated_cents = 0
            and status in ('unmatched', 'proposed')`,
        [costRecordId, nextStatus, top ? top.score : null, MODEL_VERSION],
      );

      for (const jobId of new Set(scored.map((candidate) => candidate.jobId))) {
        await client.query(`select recompute_job_cost_summary($1)`, [jobId]);
      }

      return scored;
    });
  }
}
