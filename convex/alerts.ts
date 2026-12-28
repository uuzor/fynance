import { v } from 'convex/values';
import { mutation } from './_generated/server';
import {
  byOrg,
  getByUuid,
  getSettingsDoc,
  hoursSince,
  jobLabel,
  money,
  newId,
  nowIso,
  oneBy,
  shortDate,
  type Ctx,
} from './lib';

const ALERT_TYPES = [
  'unmatched_expense',
  'missing_receipt',
  'margin_deterioration',
  'unbilled_extra',
  'duplicate',
] as const;
type AlertType = (typeof ALERT_TYPES)[number];

interface AlertCandidate {
  type: AlertType;
  severity: string;
  dedupeKey: string;
  title: string;
  detail: { summary: string; evidence: string[]; action: string };
  jobId?: string | null;
  costRecordId?: string | null;
}

const RECEIPT_GRACE_HOURS = 48;

function sourceLabel(source: string | null, provider: string | null): string {
  if (source === 'qbo' || provider === 'quickbooks') return 'QuickBooks purchase';
  if (source === 'capture') return 'Captured receipt';
  if (provider === 'jobber') return 'Jobber expense';
  return 'Cost record';
}

function pct(part: number, whole: number): number {
  return whole > 0 ? Math.round((part * 100) / whole) : 0;
}

function emptyResult() {
  const byType = Object.fromEntries(
    ALERT_TYPES.map((type) => [
      type,
      { active: 0, created: 0, updated: 0, resolved: 0, muted: false },
    ]),
  ) as Record<
    AlertType,
    { active: number; created: number; updated: number; resolved: number; muted: boolean }
  >;
  return { active: 0, created: 0, updated: 0, resolved: 0, byType };
}

async function loadContext(ctx: Ctx, orgId: string) {
  const [settings, costRecords, links, allocations, attachments, jobs, summaries, changeOrders] =
    await Promise.all([
      getSettingsDoc(ctx, orgId),
      byOrg(ctx, 'cost_record', orgId),
      byOrg(ctx, 'cost_record_link', orgId),
      byOrg(ctx, 'cost_allocation', orgId),
      byOrg(ctx, 'attachment', orgId),
      byOrg(ctx, 'job', orgId),
      byOrg(ctx, 'job_cost_summary', orgId),
      byOrg(ctx, 'change_order', orgId),
    ]);
  return {
    notificationKinds:
      (settings?.notification_kinds as Partial<Record<AlertType, boolean>>) ?? {},
    unmatchedAfterHours: Number(settings?.unmatched_after_hours ?? 24),
    receiptRequiredAboveCents: Number(settings?.receipt_required_above_cents ?? 5000),
    marginDeteriorationPct: Number(settings?.margin_deterioration_pct ?? 80),
    costRecords,
    links,
    allocations,
    attachments,
    jobs,
    summaries,
    changeOrders,
  };
}

function firstAllocationJobId(
  allocations: any[],
  costRecordId: string,
): string | null {
  const rows = allocations
    .filter((row) => row.cost_record_id === costRecordId)
    .sort((a, b) => {
      const created = String(a.created_at).localeCompare(String(b.created_at));
      return created !== 0 ? created : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
  return rows[0]?.job_id ?? null;
}

function buildCandidates(
  ctxData: Awaited<ReturnType<typeof loadContext>>,
  orgId: string,
  type: AlertType,
  now = nowIso(),
): AlertCandidate[] {
  const {
    unmatchedAfterHours,
    receiptRequiredAboveCents,
    marginDeteriorationPct,
    costRecords,
    links,
    allocations,
    attachments,
    jobs,
    summaries,
    changeOrders,
  } = ctxData;
  const jobById = new Map(jobs.map((row) => [row.id, row]));
  const proposedDuplicateIds = new Set(
    links.filter((row) => row.state === 'proposed').map((row) => row.duplicate_cost_record_id),
  );

  if (type === 'unmatched_expense') {
    const cutoff = Date.now() - unmatchedAfterHours * 3_600_000;
    return costRecords
      .filter(
        (row) =>
          row.status === 'unmatched' &&
          !row.superseded_by_id &&
          !proposedDuplicateIds.has(row.id) &&
          new Date(row.created_at).getTime() <= cutoff,
      )
      .sort((a, b) => {
        const created = String(a.created_at).localeCompare(String(b.created_at));
        return created !== 0 ? created : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
      })
      .slice(0, 500)
      .map((row) => {
        const amount = Number(row.amount_cents);
        const vendor = row.vendor_name_raw ?? 'Unknown vendor';
        const source = sourceLabel(row.source, row.source_provider);
        const reference = row.source_external_id ?? row.id.slice(0, 8);
        return {
          type: 'unmatched_expense' as const,
          severity: 'high',
          dedupeKey: `unmatched:cost:${row.id}`,
          title: `No job for ${vendor} ${money(amount)}`,
          detail: {
            summary: `${money(amount)} from ${source} entered ${hoursSince(row.created_at)} hours ago with no job link.`,
            evidence: [
              `${money(amount)} on ${source} (${reference})`,
              `Incurred ${shortDate(row.incurred_on)}`,
              'No linked job',
              `Older than ${unmatchedAfterHours} hours`,
            ],
            action: 'match_to_job',
          },
          costRecordId: row.id,
        };
      });
  }

  if (type === 'missing_receipt') {
    const cutoff = Date.now() - RECEIPT_GRACE_HOURS * 3_600_000;
    const attached = new Set(
      attachments
        .filter((row) => row.cost_record_id)
        .map((row) => row.cost_record_id as string),
    );
    return costRecords
      .filter(
        (row) =>
          Number(row.amount_cents) > receiptRequiredAboveCents &&
          row.status !== 'ignored' &&
          !row.superseded_by_id &&
          !row.receipt_waived_at &&
          new Date(row.created_at).getTime() <= cutoff &&
          !attached.has(row.id),
      )
      .sort((a, b) => {
        const diff = Number(b.amount_cents) - Number(a.amount_cents);
        return diff !== 0 ? diff : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
      })
      .slice(0, 500)
      .map((row) => {
        const amount = Number(row.amount_cents);
        const vendor = row.vendor_name_raw ?? 'Unknown vendor';
        const source = sourceLabel(row.source, row.source_provider);
        const reference = row.source_external_id ?? row.id.slice(0, 8);
        const jobId = firstAllocationJobId(allocations, row.id);
        const job = jobId ? jobById.get(jobId) : null;
        return {
          type: 'missing_receipt' as const,
          severity: 'medium',
          dedupeKey: `receipt:cost:${row.id}`,
          title: `No receipt for ${vendor} ${money(amount)}`,
          detail: {
            summary: `A ${source} above the ${money(receiptRequiredAboveCents)} receipt threshold has no photo.`,
            evidence: [
              `${money(amount)} from ${source} (${reference})`,
              jobId
                ? `Matched to ${jobLabel(job) || `job ${jobId.slice(0, 8)}`}`
                : 'Not matched to a job yet',
              `No attachment after ${RECEIPT_GRACE_HOURS} hours`,
            ],
            action: 'request_receipt',
          },
          jobId,
          costRecordId: row.id,
        };
      });
  }

  if (type === 'margin_deterioration') {
    return summaries
      .map((summary) => ({ summary, job: jobById.get(summary.job_id) }))
      .filter(({ summary, job }) => {
        if (!job) return false;
        if (['completed', 'cancelled', 'archived'].includes(job.status)) return false;
        const estMaterial = Number(summary.estimated_material_cents);
        const estLabour = Number(summary.estimated_labour_cents);
        const knownMaterial = Number(summary.known_material_cents);
        const knownLabour = Number(summary.known_labour_cents);
        const approved = Number(summary.approved_change_order_cents);
        const budget = estMaterial + estLabour + approved;
        if (budget <= 0) return false;
        return (
          (estMaterial > 0 &&
            knownMaterial * 100 >= marginDeteriorationPct * estMaterial) ||
          (knownMaterial + knownLabour) * 100 >=
            marginDeteriorationPct * budget
        );
      })
      .sort((a, b) => {
        const diff =
          Number(b.summary.known_material_cents) -
          Number(a.summary.known_material_cents);
        return diff !== 0
          ? diff
          : a.summary.job_id < b.summary.job_id
            ? -1
            : a.summary.job_id > b.summary.job_id
              ? 1
              : 0;
      })
      .slice(0, 200)
      .map(({ summary, job }) => {
        const estimatedMaterial = Number(summary.estimated_material_cents);
        const estimatedLabour = Number(summary.estimated_labour_cents);
        const knownMaterial = Number(summary.known_material_cents);
        const knownLabour = Number(summary.known_labour_cents);
        const approved = Number(summary.approved_change_order_cents);
        const budget = estimatedMaterial + estimatedLabour + approved;
        const known = knownMaterial + knownLabour;
        const materialPct = pct(knownMaterial, estimatedMaterial);
        const totalPct = pct(known, budget);
        const label = jobLabel(job) || `job ${summary.job_id.slice(0, 8)}`;
        return {
          type: 'margin_deterioration' as const,
          severity: 'high',
          dedupeKey: `margin:job:${summary.job_id}`,
          title:
            materialPct >= marginDeteriorationPct
              ? `Material is ${materialPct}% spent on ${label}`
              : `Cost is ${totalPct}% of the estimate on ${label}`,
          detail: {
            summary: `Recorded cost has passed the ${marginDeteriorationPct}% threshold set in settings before completion.`,
            evidence: [
              `${money(knownMaterial)} known material against a ${money(estimatedMaterial)} material budget`,
              `${money(knownLabour)} known labour against a ${money(estimatedLabour)} labour budget`,
              `${money(approved)} in approved change orders`,
              `Job status is ${String(job.status).replace('_', ' ')}`,
            ],
            action: 'review_job',
          },
          jobId: summary.job_id,
        };
      });
  }

  if (type === 'unbilled_extra') {
    const rows = summaries
      .map((summary) => ({ summary, job: jobById.get(summary.job_id) }))
      .filter(({ summary, job }) => {
        if (!job) return false;
        if (['cancelled', 'archived'].includes(job.status)) return false;
        const budget =
          Number(summary.estimated_material_cents) +
          Number(summary.estimated_labour_cents) +
          Number(summary.approved_change_order_cents);
        const known =
          Number(summary.known_material_cents) + Number(summary.known_labour_cents);
        if (budget <= 0 || known <= 0) return false;
        const pending = changeOrders
          .filter(
            (row) =>
              row.job_id === summary.job_id &&
              ['draft', 'sent'].includes(row.status),
          )
          .reduce((sum, row) => sum + Number(row.amount_cents ?? 0), 0);
        return known > budget || pending > 0;
      })
      .map(({ summary, job }) => {
        const budget =
          Number(summary.estimated_material_cents) +
          Number(summary.estimated_labour_cents) +
          Number(summary.approved_change_order_cents);
        const known =
          Number(summary.known_material_cents) + Number(summary.known_labour_cents);
        const pending = changeOrders
          .filter(
            (row) =>
              row.job_id === summary.job_id &&
              ['draft', 'sent'].includes(row.status),
          )
          .reduce((sum, row) => sum + Number(row.amount_cents ?? 0), 0);
        return { summary, job: job!, budget, known, pending };
      })
      .sort((a, b) => {
        const diff = b.known - b.budget - (a.known - a.budget);
        return diff !== 0
          ? diff
          : a.summary.job_id < b.summary.job_id
            ? -1
            : a.summary.job_id > b.summary.job_id
              ? 1
              : 0;
      })
      .slice(0, 200);
    return rows.map(({ summary, job, budget, known, pending }) => {
      const approved = Number(summary.approved_change_order_cents);
      const invoiced = Number(job.invoiced_total_cents ?? 0);
      const label = jobLabel(job) || `job ${summary.job_id.slice(0, 8)}`;
      return {
        type: 'unbilled_extra' as const,
        severity: 'medium',
        dedupeKey: `extra:job:${summary.job_id}`,
        title: `Extra work has no approved change order on ${label}`,
        detail: {
          summary:
            known > budget
              ? `Recorded cost is ${money(known - budget)} above the quote and approved change orders.`
              : 'Extra work is waiting on an approved change order.',
          evidence: [
            `${money(known)} known cost against ${money(budget)} quote plus approved change orders`,
            `${money(approved)} in approved change orders`,
            ...(pending > 0
              ? [`${money(pending)} still in draft or sent change orders`]
              : []),
            `Invoiced ${money(invoiced)} so far`,
          ],
          action: 'draft_change_order',
        },
        jobId: summary.job_id,
      };
    });
  }

  const recordById = new Map(costRecords.map((row) => [row.id, row]));
  return links
    .filter((link) => link.state === 'proposed')
    .sort((a, b) => {
      const created = String(a.created_at).localeCompare(String(b.created_at));
      return created !== 0 ? created : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    })
    .slice(0, 200)
    .flatMap((link): AlertCandidate[] => {
      const primary = recordById.get(link.primary_cost_record_id);
      const duplicate = recordById.get(link.duplicate_cost_record_id);
      if (!primary || !duplicate) return [];
      const amount = Number(duplicate.amount_cents);
      const vendor = duplicate.vendor_name_raw ?? 'another charge';
      const primarySource = sourceLabel(primary.source, primary.source_provider);
      const duplicateSource = sourceLabel(duplicate.source, duplicate.source_provider);
      const jobId = firstAllocationJobId(allocations, primary.id);
      const job = jobId ? jobById.get(jobId) : null;
      return [
        {
          type: 'duplicate',
          severity: 'low',
          dedupeKey: `duplicate:link:${primary.id}:${duplicate.id}`,
          title: `Possible duplicate: ${vendor} ${money(amount)}`,
          detail: {
            summary: `Two charges for ${money(amount)} from ${vendor} arrived close together.`,
            evidence: [
              `${primarySource} on ${shortDate(primary.incurred_on)} (${primary.source_external_id ?? primary.id.slice(0, 8)})`,
              `${duplicateSource} on ${shortDate(duplicate.incurred_on)} (${duplicate.source_external_id ?? duplicate.id.slice(0, 8)})`,
              'Duplicate mode is set to confirm',
            ],
            action: 'confirm_duplicate',
          },
          jobId,
          costRecordId: duplicate.id,
        },
      ];
    });
}

async function upsertAlert(
  ctx: Ctx,
  orgId: string,
  candidate: AlertCandidate,
  now: string,
): Promise<boolean> {
  const existing = await oneBy(ctx, 'alert', 'by_org_dedupe', {
    org_id: orgId,
    dedupe_key: candidate.dedupeKey,
  });
  if (existing) {
    await ctx.db.patch(existing._id, {
      type: candidate.type,
      severity: candidate.severity,
      state: existing.state === 'resolved' ? 'open' : existing.state,
      resolved_at: existing.state === 'resolved' ? null : existing.resolved_at,
      job_id: candidate.jobId ?? existing.job_id ?? null,
      cost_record_id: candidate.costRecordId ?? existing.cost_record_id ?? null,
      time_entry_id: candidate.timeEntryId ?? existing.time_entry_id ?? null,
      title: candidate.title,
      detail: candidate.detail,
      last_seen_at: now,
    });
    return false;
  }
  await ctx.db.insert('alert', {
    id: newId(),
    org_id: orgId,
    type: candidate.type,
    severity: candidate.severity,
    state: 'open',
    job_id: candidate.jobId ?? null,
    cost_record_id: candidate.costRecordId ?? null,
    time_entry_id: candidate.timeEntryId ?? null,
    dedupe_key: candidate.dedupeKey,
    title: candidate.title,
    detail: candidate.detail,
    first_seen_at: now,
    last_seen_at: now,
    acknowledged_by: null,
    acknowledged_at: null,
    resolved_at: null,
  });
  return true;
}

export const evaluate = mutation({
  args: { orgId: v.string() },
  handler: async (ctx, args) => {
    const data = await loadContext(ctx, args.orgId);
    const result = emptyResult();
    const now = nowIso();
    const orgAlerts = await byOrg(ctx, 'alert', args.orgId);

    for (const type of ALERT_TYPES) {
      const stats = result.byType[type];
      if (data.notificationKinds[type] === false) {
        stats.muted = true;
        continue;
      }
      const candidates = buildCandidates(data, args.orgId, type, now);
      const activeKeys = new Set<string>();
      for (const candidate of candidates) {
        if (activeKeys.has(candidate.dedupeKey)) continue;
        activeKeys.add(candidate.dedupeKey);
        const inserted = await upsertAlert(ctx, args.orgId, candidate, now);
        stats.active += 1;
        if (inserted) stats.created += 1;
        else stats.updated += 1;
      }
      let resolved = 0;
      for (const alert of orgAlerts) {
        if (
          alert.type === type &&
          ['open', 'acknowledged', 'snoozed'].includes(alert.state) &&
          !activeKeys.has(alert.dedupe_key)
        ) {
          await ctx.db.patch(alert._id, {
            state: 'resolved',
            resolved_at: now,
          });
          resolved += 1;
        }
      }
      stats.resolved = resolved;
      result.active += stats.active;
      result.created += stats.created;
      result.updated += stats.updated;
      result.resolved += stats.resolved;
    }
    return result;
  },
});

void getByUuid;
