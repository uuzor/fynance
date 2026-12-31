import { v } from 'convex/values';
import { mutation, query } from './_generated/server';
import {
  byOrg,
  daysBetweenDates,
  getByUuid,
  getSettingsDoc,
  linkDedupeKey,
  manyBy,
  money,
  newId,
  nowIso,
  oneBy,
  recomputeJobCostSummary,
  supersedeCostRecord,
  type Ctx,
} from './lib';

export const MODEL_VERSION = 'rules-v1';
const DEFAULT_WEIGHTS = {
  date: 0.3,
  crew: 0.25,
  category: 0.15,
  amount: 0.15,
  geo: 0.05,
  prior: 0.1,
};

const clamp = (value: number) =>
  Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));

function dateFit(days: number | null): number {
  if (days === null) return 0.1;
  return Math.exp(-Math.abs(days) / 3);
}

function crewFit(onSite: boolean, nearby: boolean): number {
  if (onSite) return 1;
  return nearby ? 0.5 : 0;
}

function amountFit(amountCents: number, budgetCents: number, spentCents: number): number {
  if (budgetCents <= 0) return 0.5;
  const remaining = Math.max(budgetCents - spentCents, 0);
  if (amountCents <= remaining) return 1;
  return clamp(remaining / amountCents);
}

const STOP_WORDS = new Set(['the', 'and', 'for', 'job', 'install', 'repair', 'service']);
function tokens(input: string): Set<string> {
  return new Set(
    input
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .filter((token) => token.length > 2 && !STOP_WORDS.has(token)),
  );
}

function tokenOverlap(left: string | null, right: string | null): number {
  if (!left || !right) return 0;
  const a = tokens(left);
  const b = tokens(right);
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const token of a) if (b.has(token)) shared += 1;
  return shared / Math.min(a.size, b.size);
}

function scoreCandidate(features: {
  daysFromVisit: number | null;
  crewOnSite: boolean;
  crewNearby: boolean;
  categoryOverlap: number;
  amountFit: number;
  distanceKm: number | null;
  prior: number;
}) {
  const signals = {
    date: dateFit(features.daysFromVisit),
    crew: crewFit(features.crewOnSite, features.crewNearby),
    category: clamp(features.categoryOverlap),
    amount: clamp(features.amountFit),
    geo: features.distanceKm === null ? 0.5 : Math.exp(-Math.abs(features.distanceKm) / 5),
    prior: clamp(features.prior),
  };
  const score =
    signals.date * DEFAULT_WEIGHTS.date +
    signals.crew * DEFAULT_WEIGHTS.crew +
    signals.category * DEFAULT_WEIGHTS.category +
    signals.amount * DEFAULT_WEIGHTS.amount +
    signals.geo * DEFAULT_WEIGHTS.geo +
    signals.prior * DEFAULT_WEIGHTS.prior;
  return { score: Math.round(score * 10_000) / 10_000, signals };
}

function compareProposedJobs(
  a: { jobId: string; score: number },
  b: { jobId: string; score: number },
): number {
  if (b.score !== a.score) return b.score - a.score;
  return a.jobId < b.jobId ? -1 : a.jobId > b.jobId ? 1 : 0;
}

export interface ProposedJob {
  jobId: string;
  title: string;
  score: number;
  signals: Record<string, unknown>;
}

async function upsertAlert(
  ctx: Ctx,
  orgId: string,
  input: {
    type: string;
    severity: string;
    dedupeKey: string;
    title: string;
    detail: unknown;
    jobId?: string | null;
    costRecordId?: string | null;
  },
): Promise<boolean> {
  const existing = await oneBy(ctx, 'alert', 'by_org_dedupe', {
    org_id: orgId,
    dedupe_key: input.dedupeKey,
  });
  const now = nowIso();
  if (existing) {
    await ctx.db.patch(existing._id, {
      type: input.type,
      severity: input.severity,
      state: existing.state === 'resolved' ? 'open' : existing.state,
      resolved_at: existing.state === 'resolved' ? null : existing.resolved_at,
      job_id: input.jobId ?? existing.job_id ?? null,
      cost_record_id: input.costRecordId ?? existing.cost_record_id ?? null,
      title: input.title,
      detail: input.detail,
      last_seen_at: now,
    });
    return false;
  }
  await ctx.db.insert('alert', {
    id: newId(),
    org_id: orgId,
    type: input.type,
    severity: input.severity,
    state: 'open',
    job_id: input.jobId ?? null,
    cost_record_id: input.costRecordId ?? null,
    time_entry_id: null,
    dedupe_key: input.dedupeKey,
    title: input.title,
    detail: input.detail,
    first_seen_at: now,
    last_seen_at: now,
    acknowledged_by: null,
    acknowledged_at: null,
    resolved_at: null,
  });
  return true;
}

async function detectDuplicateInner(
  ctx: Ctx,
  orgId: string,
  costRecordId: string,
  windowDays?: number | null,
) {
  const current = await getByUuid(ctx, 'cost_record', costRecordId);
  if (!current || current.org_id !== orgId) return { linked: false };
  if (current.superseded_by_id || Number(current.amount_cents) === 0) {
    return { linked: false };
  }

  const settingsDoc = await getSettingsDoc(ctx, orgId);
  const duplicateMode = settingsDoc?.duplicate_mode ?? 'confirm';
  const window =
    windowDays ?? Number(settingsDoc?.duplicate_window_days ?? 3);

  const [asPrimary, asDuplicate] = await Promise.all([
    manyBy(ctx, 'cost_record_link', 'by_primary', {
      primary_cost_record_id: costRecordId,
    }),
    manyBy(ctx, 'cost_record_link', 'by_duplicate', {
      duplicate_cost_record_id: costRecordId,
    }),
  ]);
  if (asPrimary.length > 0 || asDuplicate.length > 0) return { linked: false };

  const records = await byOrg(ctx, 'cost_record', orgId);
  const attachments = await byOrg(ctx, 'attachment', orgId);
  const linked = new Set<string>();
  const allLinks = await byOrg(ctx, 'cost_record_link', orgId);
  for (const link of allLinks) {
    linked.add(link.primary_cost_record_id);
    linked.add(link.duplicate_cost_record_id);
  }
  const attached = new Set(
    attachments
      .filter((row) => row.cost_record_id)
      .map((row) => row.cost_record_id as string),
  );

  const matches = records
    .filter((row) => {
      if (row.id === costRecordId) return false;
      if (row.superseded_by_id) return false;
      if (Number(row.amount_cents) !== Number(current.amount_cents)) return false;
      if (row.source === current.source) return false;
      if (linked.has(row.id)) return false;
      return (
        Math.abs(daysBetweenDates(row.incurred_on, current.incurred_on)) <=
        Number(window)
      );
    })
    .sort((a, b) => {
      const created = String(a.created_at).localeCompare(String(b.created_at));
      return created !== 0 ? created : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    })
    .slice(0, 5);
  if (matches.length === 0) return { linked: false };

  const evidence = (row: any) =>
    (attached.has(row.id) ? 2 : 0) +
    (row.vendor_name_raw ? 1 : 0) +
    (row.source === 'qbo' ? 1 : 0);
  const pool = [...matches, current];
  pool.sort((a, b) => {
    const diff = evidence(b) - evidence(a);
    if (diff !== 0) return diff;
    const byCreatedAt =
      new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
    if (byCreatedAt !== 0) return byCreatedAt;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  const primary = pool[0];
  const duplicate = pool.find((row) => row.id !== primary.id);
  if (!duplicate) return { linked: false };

  const sameDay = duplicate.incurred_on === primary.incurred_on;
  const confidence = sameDay ? 0.9 : 0.8;
  const state = duplicateMode === 'auto' ? 'confirmed' : 'proposed';

  const existingLink = await oneBy(ctx, 'cost_record_link', 'by_org_primary_duplicate', {
    org_id: orgId,
    primary_cost_record_id: primary.id,
    duplicate_cost_record_id: duplicate.id,
  });
  if (existingLink) return { linked: false };

  const linkId = newId();
  await ctx.db.insert('cost_record_link', {
    id: linkId,
    org_id: orgId,
    primary_cost_record_id: primary.id,
    duplicate_cost_record_id: duplicate.id,
    link_type: 'same_expense',
    state,
    confidence,
    detected_by: 'auto',
    decided_by: null,
    created_at: nowIso(),
  });

  if (state === 'proposed') {
    const amount = money(Number(duplicate.amount_cents));
    const vendor = duplicate.vendor_name_raw ?? 'another charge';
    const dedupeKey = linkDedupeKey(primary.id, duplicate.id);
    await upsertAlert(ctx, orgId, {
      type: 'duplicate',
      severity: 'low',
      dedupeKey,
      title: `Possible duplicate: ${vendor} ${amount}`,
      detail: {
        summary: `Two charges for ${amount} from ${vendor} arrived close together.`,
        evidence: [
          `${vendor} ${amount}`,
          `Primary record ${primary.id.slice(0, 8)}`,
          'Duplicate mode is set to confirm',
        ],
        action: 'confirm_duplicate',
      },
      costRecordId: duplicate.id,
    });
  } else {
    await supersedeCostRecord(ctx, primary.id, duplicate.id);
  }

  return {
    linked: true,
    primaryCostRecordId: primary.id,
    duplicateCostRecordId: duplicate.id,
    state,
  };
}

interface ScoredJob {
  job: any;
  daysFromVisit: number | null;
  lastVisitDate: string | null;
  crewNearby: boolean;
  materialBudget: number;
  materialSpent: number;
  score: number;
  signals: Record<string, number>;
}

function jobLabel(job: any): string {
  return (
    job.display_name ??
    job.title ??
    (job.job_number ? `Job ${job.job_number}` : 'Untitled job')
  );
}

function jobCostText(cost: any): string {
  const parts = [cost.vendor_name_raw, cost.description];
  const items = Array.isArray(cost.raw?.lineItems) ? cost.raw.lineItems : [];
  for (const item of items) {
    if (item && typeof item.description === 'string') parts.push(item.description);
  }
  return parts.filter(Boolean).join(' ');
}

async function buildScoredJobs(
  ctx: Ctx,
  orgId: string,
  costRecordId: string,
  workerId: string | null,
): Promise<{
  cost: any;
  ask: number;
  autoProposeEnabled: boolean;
  scored: ScoredJob[];
} | null> {
  const cost = await getByUuid(ctx, 'cost_record', costRecordId);
  if (!cost || cost.org_id !== orgId) return null;

  const settingsDoc = await getSettingsDoc(ctx, orgId);
  const ask = settingsDoc ? Number(settingsDoc.ask_threshold) : 0.55;
  const autoProposeEnabled = settingsDoc
    ? Boolean(settingsDoc.auto_propose_enabled)
    : true;

  const [
    allJobs,
    visits,
    workerDays,
    estimateLines,
    assignments,
    costLines,
  ] = await Promise.all([
    byOrg(ctx, 'job', orgId),
    byOrg(ctx, 'job_visit', orgId),
    byOrg(ctx, 'job_worker_day', orgId),
    byOrg(ctx, 'estimate_line', orgId),
    byOrg(ctx, 'visit_assignment', orgId),
    manyBy(ctx, 'cost_record_line', 'by_record', {
      cost_record_id: costRecordId,
    }),
  ]);
  const assignedVisitIds = new Set(
    assignments
      .filter((row) => workerId && row.worker_id === workerId)
      .map((row) => row.visit_id),
  );
  const allocs = await byOrg(ctx, 'cost_allocation', orgId);
  const records = await byOrg(ctx, 'cost_record', orgId);
  const recordById = new Map(records.map((row) => [row.id, row]));

  const materialSpentByJob = new Map<string, number>();
  for (const alloc of allocs) {
    const record = recordById.get(alloc.cost_record_id);
    if (!record || record.cost_type !== 'material' || record.superseded_by_id) continue;
    materialSpentByJob.set(
      alloc.job_id,
      (materialSpentByJob.get(alloc.job_id) ?? 0) + Number(alloc.amount_cents),
    );
  }
  const materialBudgetByJob = new Map<string, number>();
  const estimateTextByJob = new Map<string, string[]>();
  for (const line of estimateLines) {
    if (line.line_type === 'material') {
      materialBudgetByJob.set(
        line.job_id,
        (materialBudgetByJob.get(line.job_id) ?? 0) + Number(line.total_cents ?? 0),
      );
    }
    if (line.description || line.category) {
      const list = estimateTextByJob.get(line.job_id) ?? [];
      list.push([line.description, line.category].filter(Boolean).join(' '));
      estimateTextByJob.set(line.job_id, list);
    }
  }
  const visitsByJob = new Map<string, { date: string; id: string }[]>();
  for (const visit of visits) {
    if (!visit.start_at) continue;
    const list = visitsByJob.get(visit.job_id) ?? [];
    list.push({ date: String(visit.start_at).slice(0, 10), id: visit.id });
    visitsByJob.set(visit.job_id, list);
  }

  const costDate = String(cost.incurred_on).slice(0, 10);
  const today = nowIso().slice(0, 10);
  const amountCents = Number(cost.amount_cents);
  const costText = [
    jobCostText(cost),
    ...costLines.map((line) =>
      [line.description, line.category].filter(Boolean).join(' '),
    ),
  ]
    .filter(Boolean)
    .join(' ');

  const scored: ScoredJob[] = allJobs
    .filter((job) => {
      if (['scheduled', 'in_progress'].includes(String(job.status))) return true;
      if (String(job.status) !== 'completed' || !job.completed_at) return false;
      return Math.abs(daysBetweenDates(today, String(job.completed_at).slice(0, 10))) <= 30;
    })
    .map((job) => {
      const jobVisits = visitsByJob.get(job.id) ?? [];
      const dates = jobVisits.map((visit) => visit.date).sort();
      let daysFromVisit: number | null = null;
      for (const date of dates) {
        const diff = Math.abs(daysBetweenDates(date, costDate));
        if (daysFromVisit === null || diff < daysFromVisit) daysFromVisit = diff;
      }
      const lastVisitDate = dates.length > 0 ? dates[dates.length - 1] : null;
      const crewOnSite = Boolean(
        workerId &&
          jobVisits.some(
            (visit) =>
              assignedVisitIds.has(visit.id) &&
              Math.abs(daysBetweenDates(visit.date, costDate)) <= 1,
          ),
      );
      const crewNearby = Boolean(
        workerId &&
          workerDays.some(
            (row) =>
              row.job_id === job.id &&
              row.worker_id === workerId &&
              Math.abs(daysBetweenDates(row.work_date, costDate)) <= 1,
          ),
      );
      const estimateText = (estimateTextByJob.get(job.id) ?? []).join(' ');
      const title = jobLabel(job);
      const { score, signals } = scoreCandidate({
        daysFromVisit,
        crewOnSite,
        crewNearby,
        categoryOverlap: Math.max(
          tokenOverlap(costText, title),
          tokenOverlap(costText, estimateText),
        ),
        amountFit: amountFit(
          amountCents,
          materialBudgetByJob.get(job.id) ?? 0,
          materialSpentByJob.get(job.id) ?? 0,
        ),
        distanceKm: null,
        prior: 0.5,
      });
      return {
        job,
        daysFromVisit,
        lastVisitDate,
        crewNearby,
        materialBudget: materialBudgetByJob.get(job.id) ?? 0,
        materialSpent: materialSpentByJob.get(job.id) ?? 0,
        score,
        signals,
      };
    })
    .filter((candidate) => candidate.score > 0)
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.job.id < b.job.id ? -1 : a.job.id > b.job.id ? 1 : 0;
    });

  return { cost, ask, autoProposeEnabled, scored };
}

async function proposeInner(
  ctx: Ctx,
  orgId: string,
  costRecordId: string,
  workerId: string | null,
): Promise<ProposedJob[]> {
  const built = await buildScoredJobs(ctx, orgId, costRecordId, workerId);
  if (!built) return [];
  const { cost, ask, autoProposeEnabled, scored: allScored } = built;
  const scored: ProposedJob[] = allScored.slice(0, 3).map((candidate) => ({
    jobId: candidate.job.id,
    title: jobLabel(candidate.job),
    score: candidate.score,
    signals: candidate.signals,
  }));

  const existingCandidates = await manyBy(ctx, 'match_candidate', 'by_record_model', {
    cost_record_id: costRecordId,
    model_version: MODEL_VERSION,
  });
  for (const row of existingCandidates) await ctx.db.delete(row._id);

  for (const [index, candidate] of scored.entries()) {
    await ctx.db.insert('match_candidate', {
      id: newId(),
      org_id: orgId,
      cost_record_id: costRecordId,
      job_id: candidate.jobId,
      rank: index + 1,
      score: candidate.score,
      signals: candidate.signals,
      model_version: MODEL_VERSION,
      created_at: nowIso(),
    });
  }

  const top = scored[0];
  const nextStatus =
    autoProposeEnabled && top && top.score >= ask ? 'proposed' : 'unmatched';
  if (
    Number(cost.allocated_cents ?? 0) === 0 &&
    ['unmatched', 'proposed'].includes(cost.status)
  ) {
    await ctx.db.patch(cost._id, {
      status: nextStatus,
      confidence: top ? top.score : null,
      match_method: MODEL_VERSION,
      updated_at: nowIso(),
    });
  }

  for (const jobId of new Set(scored.map((candidate) => candidate.jobId))) {
    await recomputeJobCostSummary(ctx, jobId);
  }
  return scored;
}

export const candidatesForAi = query({
  args: {
    orgId: v.string(),
    costRecordId: v.string(),
    workerId: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, args) => {
    const built = await buildScoredJobs(
      ctx,
      args.orgId,
      args.costRecordId,
      args.workerId ?? null,
    );
    if (!built) return [];
    const [customers, properties] = await Promise.all([
      byOrg(ctx, 'customer', args.orgId),
      byOrg(ctx, 'property', args.orgId),
    ]);
    const customerById = new Map(customers.map((row) => [row.id, row]));
    const propertyById = new Map(properties.map((row) => [row.id, row]));
    const estimateLines = await byOrg(ctx, 'estimate_line', args.orgId);
    const estimatesByJob = new Map<string, string[]>();
    for (const line of estimateLines) {
      const label = [line.description, line.category].filter(Boolean).join(' ');
      if (!label) continue;
      const list = estimatesByJob.get(line.job_id) ?? [];
      if (list.length < 8) list.push(label);
      estimatesByJob.set(line.job_id, list);
    }

    return built.scored.slice(0, 20).map((candidate) => {
      const job = candidate.job;
      const customer = job.customer_id ? customerById.get(job.customer_id) : null;
      const property = job.property_id ? propertyById.get(job.property_id) : null;
      return {
        jobId: job.id,
        title: jobLabel(job),
        jobNumber: job.job_number ?? null,
        reference: job.reference ?? null,
        customerName: customer?.display_name ?? null,
        city: property?.city ?? null,
        status: job.status,
        scheduledDate: job.start_at ? String(job.start_at).slice(0, 10) : null,
        lastVisitDate: candidate.lastVisitDate,
        estimateLines: estimatesByJob.get(job.id) ?? [],
        rulesScore: candidate.score,
        signals: candidate.signals,
      };
    });
  },
});

export const exceptionCosts = query({
  args: { orgId: v.string(), limit: v.number() },
  handler: async (ctx, args) => {
    const rows = await byOrg(ctx, 'cost_record', args.orgId);
    const limit = Math.max(1, Math.min(50, Math.trunc(args.limit)));
    return rows
      .filter(
        (row) =>
          !row.superseded_by_id &&
          Number(row.allocated_cents) === 0 &&
          ['unmatched', 'proposed'].includes(row.status) &&
          !String(row.match_method ?? '').startsWith('llm:'),
      )
      .sort((a, b) => Number(b.amount_cents) - Number(a.amount_cents))
      .slice(0, limit)
      .map((row) => ({ id: row.id, amountCents: Number(row.amount_cents) }));
  },
});

export const costFacts = query({
  args: {
    orgId: v.string(),
    costRecordId: v.string(),
    workerId: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, args) => {
    const cost = await getByUuid(ctx, 'cost_record', args.costRecordId);
    if (!cost || cost.org_id !== args.orgId) return null;
    const [lines, vendor, worker] = await Promise.all([
      manyBy(ctx, 'cost_record_line', 'by_record', {
        cost_record_id: args.costRecordId,
      }),
      cost.vendor_id ? getByUuid(ctx, 'vendor', cost.vendor_id) : null,
      args.workerId ? getByUuid(ctx, 'worker', args.workerId) : null,
    ]);
    const vendorName = vendor?.name ?? cost.vendor_name_raw ?? null;
    const lineItems = lines
      .map((line) => ({
        description: [line.description, line.category]
          .filter(Boolean)
          .join(' ')
          .trim(),
        quantity: line.quantity ?? null,
        amountCents: Number(line.amount_cents ?? 0),
      }))
      .filter((line) => line.description)
      .slice(0, 20);
    const sourceText = [
      vendorName,
      cost.description,
      ...lineItems.map((line) => line.description),
    ]
      .filter(Boolean)
      .join(' | ')
      .slice(0, 2000);
    return {
      intent: 'receipt',
      amountCents: Number(cost.amount_cents),
      vendorName,
      incurredOn: String(cost.incurred_on).slice(0, 10),
      currency: cost.currency,
      description: cost.description,
      lineItems,
      jobHint: null,
      confidence: Number(cost.confidence ?? 0.6),
      model: 'provider-import',
      sourceText,
      workerName: worker?.display_name ?? null,
      matchMethod: cost.match_method ?? null,
      status: cost.status,
    };
  },
});

export const saveAiCandidates = mutation({
  args: {
    orgId: v.string(),
    costRecordId: v.string(),
    modelVersion: v.string(),
    candidates: v.array(
      v.object({
        jobId: v.string(),
        confidence: v.number(),
        reason: v.string(),
        evidence: v.array(v.string()),
      }),
    ),
  },
  handler: async (ctx, args) => {
    const cost = await getByUuid(ctx, 'cost_record', args.costRecordId);
    if (!cost || cost.org_id !== args.orgId) return [];
    const jobs = await byOrg(ctx, 'job', args.orgId);
    const jobById = new Map(jobs.map((job) => [job.id, job]));
    const byJob = new Map<string, (typeof args.candidates)[number]>();
    for (const candidate of args.candidates) {
      if (!jobById.has(candidate.jobId)) continue;
      const normalized = {
        ...candidate,
        confidence: Math.min(1, Math.max(0, candidate.confidence)),
      };
      const current = byJob.get(candidate.jobId);
      if (!current || normalized.confidence > current.confidence) {
        byJob.set(candidate.jobId, normalized);
      }
    }
    const valid = [...byJob.values()]
      .sort((a, b) => b.confidence - a.confidence)
      .slice(0, 3);

    const existing = await manyBy(ctx, 'match_candidate', 'by_record_model', {
      cost_record_id: args.costRecordId,
      model_version: args.modelVersion,
    });
    for (const row of existing) await ctx.db.delete(row._id);

    const saved: ProposedJob[] = [];
    for (const [index, candidate] of valid.entries()) {
      const job = jobById.get(candidate.jobId)!;
      const signals = {
        confidence: candidate.confidence,
        reason: candidate.reason,
        evidence: candidate.evidence,
        source: 'llm',
      };
      await ctx.db.insert('match_candidate', {
        id: newId(),
        org_id: args.orgId,
        cost_record_id: args.costRecordId,
        job_id: candidate.jobId,
        rank: index + 1,
        score: candidate.confidence,
        signals,
        model_version: args.modelVersion,
        created_at: nowIso(),
      });
      saved.push({
        jobId: candidate.jobId,
        title: jobLabel(job),
        score: candidate.confidence,
        signals,
      });
    }

    const settingsDoc = await getSettingsDoc(ctx, args.orgId);
    const ask = settingsDoc ? Number(settingsDoc.ask_threshold) : 0.55;
    const autoProposeEnabled = settingsDoc
      ? Boolean(settingsDoc.auto_propose_enabled)
      : true;
    const top = saved[0];
    if (
      Number(cost.allocated_cents ?? 0) === 0 &&
      ['unmatched', 'proposed'].includes(cost.status)
    ) {
      await ctx.db.patch(cost._id, {
        status:
          autoProposeEnabled && top && top.score >= ask
            ? 'proposed'
            : 'unmatched',
        confidence: top ? top.score : null,
        match_method: args.modelVersion,
        updated_at: nowIso(),
      });
    }
    for (const jobId of new Set(saved.map((candidate) => candidate.jobId))) {
      await recomputeJobCostSummary(ctx, jobId);
    }
    return saved;
  },
});

export const detectDuplicate = mutation({
  args: {
    orgId: v.string(),
    costRecordId: v.string(),
    windowDays: v.optional(v.union(v.number(), v.null())),
  },
  handler: async (ctx, args) =>
    detectDuplicateInner(ctx, args.orgId, args.costRecordId, args.windowDays),
});

export const propose = mutation({
  args: {
    orgId: v.string(),
    costRecordId: v.string(),
    workerId: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, args) =>
    proposeInner(ctx, args.orgId, args.costRecordId, args.workerId ?? null),
});

export const process = mutation({
  args: {
    orgId: v.string(),
    costRecordId: v.string(),
    workerId: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, args) => {
    const state = await getByUuid(ctx, 'cost_record', args.costRecordId);
    if (
      !state ||
      state.org_id !== args.orgId ||
      state.superseded_by_id ||
      Number(state.allocated_cents) > 0 ||
      !['unmatched', 'proposed'].includes(state.status)
    ) {
      return { skipped: true, duplicate: null, candidates: [] };
    }
    const duplicate = await detectDuplicateInner(
      ctx,
      args.orgId,
      args.costRecordId,
      null,
    );
    if (duplicate.linked && duplicate.state === 'confirmed') {
      return { skipped: true, duplicate, candidates: [] };
    }
    const candidates = await proposeInner(
      ctx,
      args.orgId,
      args.costRecordId,
      args.workerId ?? null,
    );
    return { skipped: false, duplicate, candidates };
  },
});

export const openCostIds = query({
  args: { orgId: v.string(), limit: v.number() },
  handler: async (ctx, args) => {
    const rows = await byOrg(ctx, 'cost_record', args.orgId);
    const limit = Math.max(1, Math.min(1000, Math.trunc(args.limit)));
    return rows
      .filter(
        (row) =>
          ['unmatched', 'proposed'].includes(row.status) &&
          Number(row.allocated_cents) === 0 &&
          !row.superseded_by_id,
      )
      .sort((a, b) => {
        const updated = String(b.updated_at).localeCompare(String(a.updated_at));
        return updated !== 0 ? updated : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
      })
      .slice(0, limit)
      .map((row) => row.id);
  },
});

export const runSweep = mutation({
  args: { orgId: v.string(), limit: v.number() },
  handler: async (ctx, args) => {
    const limit = Math.max(1, Math.min(1000, Math.trunc(args.limit)));
    const rows = (await byOrg(ctx, 'cost_record', args.orgId))
      .filter(
        (row) =>
          ['unmatched', 'proposed'].includes(row.status) &&
          Number(row.allocated_cents) === 0 &&
          !row.superseded_by_id &&
          !String(row.match_method ?? '').startsWith('llm:'),
      )
      .sort((a, b) => {
        const updated = String(b.updated_at).localeCompare(String(a.updated_at));
        return updated !== 0 ? updated : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
      })
      .slice(0, limit);
    const stats = {
      processed: 0,
      skipped: 0,
      failed: 0,
      duplicates: 0,
      proposed: 0,
    };
    for (const row of rows) {
      try {
        const state = await getByUuid(ctx, 'cost_record', row.id);
        if (
          !state ||
          state.superseded_by_id ||
          Number(state.allocated_cents) > 0 ||
          !['unmatched', 'proposed'].includes(state.status)
        ) {
          stats.skipped += 1;
          continue;
        }
        const duplicate = await detectDuplicateInner(ctx, args.orgId, row.id, null);
        if (duplicate.linked && duplicate.state === 'confirmed') {
          stats.skipped += 1;
          stats.duplicates += 1;
          continue;
        }
        const candidates = await proposeInner(ctx, args.orgId, row.id, null);
        stats.processed += 1;
        if (duplicate.linked) stats.duplicates += 1;
        if (candidates.length > 0) stats.proposed += 1;
      } catch {
        stats.failed += 1;
      }
    }
    return stats;
  },
});
