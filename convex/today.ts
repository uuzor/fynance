import { v } from 'convex/values';
import { query } from './_generated/server';
import { byOrg, getOrg, jobLabel, nowIso, type Ctx } from './lib';

function dateInZone(value: Date | string, timeZone: string): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const part = (type: string) =>
      parts.find((entry) => entry.type === type)?.value ?? '';
    return `${part('year')}-${part('month')}-${part('day')}`;
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

function dayLabel(value: Date, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone,
      weekday: 'short',
      day: 'numeric',
      month: 'short',
    }).format(value);
  } catch {
    return value.toISOString().slice(0, 10);
  }
}

function timeLabel(value: string | null, timeZone: string): string {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour: 'numeric',
      minute: '2-digit',
    })
      .format(date)
      .replace(' ', '')
      .toLowerCase();
  } catch {
    return date.toISOString().slice(11, 16);
  }
}

function durationLabel(startAt: string, endAt: string): string {
  const start = new Date(startAt).getTime();
  const end = new Date(endAt).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return '';
  const minutes = Math.round((end - start) / 60000);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return hours > 0 ? `${hours}h ${String(rest).padStart(2, '0')}m` : `${rest}m`;
}

function referenceFor(job: any): string {
  return (
    job?.reference?.trim() ||
    job?.job_number?.trim() ||
    String(job?.id ?? '').slice(0, 8)
  );
}

export const changeOrders = query({
  args: { orgId: v.string() },
  handler: async (ctx: Ctx, args) => {
    const rows = await byOrg(ctx, 'change_order', args.orgId);
    return rows
      .filter((row) => ['draft', 'sent', 'approved'].includes(row.status))
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
      .map((row) => ({
        id: row.id,
        jobId: row.job_id,
        number: row.number,
        description: row.description,
        amountCents: Number(row.amount_cents ?? 0),
        status: row.status,
        createdAt: row.created_at,
        approvedAt: row.approved_at,
      }));
  },
});

export const receiptChase = query({
  args: { orgId: v.string() },
  handler: async (ctx: Ctx, args) => {
    const [alerts, costs, jobs, attachments, pending, workers] =
      await Promise.all([
        byOrg(ctx, 'alert', args.orgId),
        byOrg(ctx, 'cost_record', args.orgId),
        byOrg(ctx, 'job', args.orgId),
        byOrg(ctx, 'attachment', args.orgId),
        byOrg(ctx, 'channel_pending_confirm', args.orgId),
        byOrg(ctx, 'worker', args.orgId),
      ]);
    const costById = new Map(costs.map((row) => [row.id, row]));
    const jobById = new Map(jobs.map((row) => [row.id, row]));
    const workerById = new Map(workers.map((row) => [row.id, row]));
    const withAttachment = new Set(
      attachments.map((row) => row.cost_record_id).filter(Boolean),
    );
    return alerts
      .filter(
        (row) =>
          row.type === 'missing_receipt' &&
          row.state === 'open' &&
          row.cost_record_id &&
          !withAttachment.has(row.cost_record_id),
      )
      .map((alert) => {
        const cost = costById.get(alert.cost_record_id);
        if (!cost || cost.receipt_waived_at) return null;
        const job = alert.job_id ? jobById.get(alert.job_id) : null;
        const waiting = pending
          .filter(
            (row) =>
              row.cost_record_id === cost.id &&
              row.org_id === args.orgId &&
              String(row.expires_at) > nowIso(),
          )
          .sort((a, b) =>
            String(b.created_at).localeCompare(String(a.created_at)),
          )[0];
        const worker = waiting?.worker_id
          ? workerById.get(waiting.worker_id)
          : null;
        return {
          id: cost.id,
          alertId: alert.id,
          vendor: cost.vendor_name_raw ?? 'Purchase',
          amountCents: Number(cost.amount_cents ?? 0),
          reason: alert.detail?.summary ?? alert.title,
          jobId: alert.job_id,
          jobLabel: jobLabel(job),
          jobReference: job ? referenceFor(job) : null,
          waitingOn: waiting
            ? {
                workerId: waiting.worker_id ?? null,
                workerName: worker?.display_name ?? 'the sender',
                channel: waiting.channel,
                askedAt: waiting.created_at,
                expiresAt: waiting.expires_at,
                question: waiting.question,
              }
            : null,
        };
      })
      .filter(Boolean);
  },
});

export const writtenOffToday = query({
  args: { orgId: v.string() },
  handler: async (ctx: Ctx, args) => {
    const org = await getOrg(ctx, args.orgId);
    const timezone = org.timezone ?? 'UTC';
    const today = dateInZone(new Date(), timezone);
    const [costs, decisions] = await Promise.all([
      byOrg(ctx, 'cost_record', args.orgId),
      byOrg(ctx, 'match_decision', args.orgId),
    ]);
    return costs
      .filter(
        (row) =>
          row.status === 'ignored' &&
          String(row.match_method ?? '').startsWith('write_off:') &&
          dateInZone(String(row.updated_at), timezone) === today,
      )
      .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)))
      .map((row) => {
        const decision = decisions
          .filter(
            (item) =>
              item.cost_record_id === row.id &&
              item.features?.writeOff === true,
          )
          .sort((a, b) =>
            String(b.decided_at).localeCompare(String(a.decided_at)),
          )[0];
        return {
          id: row.id,
          vendor: row.vendor_name_raw,
          amountCents: Number(row.amount_cents ?? 0),
          incurredOn: row.incurred_on,
          reason: decision?.features?.reason ?? null,
          at: row.updated_at,
        };
      });
  },
});

export const visits = query({
  args: { orgId: v.string() },
  handler: async (ctx: Ctx, args) => {
    const org = await getOrg(ctx, args.orgId);
    const timezone = org.timezone ?? 'UTC';
    const now = new Date();
    const today = dateInZone(now, timezone);

    const [jobs, visits, assignments, workers, days, costs, allocations] =
      await Promise.all([
        byOrg(ctx, 'job', args.orgId),
        byOrg(ctx, 'job_visit', args.orgId),
        byOrg(ctx, 'visit_assignment', args.orgId),
        byOrg(ctx, 'worker', args.orgId),
        byOrg(ctx, 'job_worker_day', args.orgId),
        byOrg(ctx, 'cost_record', args.orgId),
        byOrg(ctx, 'cost_allocation', args.orgId),
      ]);

    const jobById = new Map(jobs.map((row) => [row.id, row]));
    const workerById = new Map(workers.map((row) => [row.id, row]));
    const costById = new Map(costs.map((row) => [row.id, row]));
    const capturesByJob = new Map<string, number>();
    for (const allocation of allocations) {
      const cost = costById.get(allocation.cost_record_id);
      if (!cost || cost.superseded_by_id) continue;
      if (dateInZone(String(cost.incurred_on), timezone) !== today) continue;
      capturesByJob.set(
        allocation.job_id,
        (capturesByJob.get(allocation.job_id) ?? 0) + 1,
      );
    }

    const rows = visits
      .filter(
        (visit) =>
          visit.start_at && dateInZone(String(visit.start_at), timezone) === today,
      )
      .sort((a, b) =>
        String(a.start_at ?? '').localeCompare(String(b.start_at ?? '')),
      )
      .map((visit) => {
        const job = jobById.get(visit.job_id);
        const crew = assignments
          .filter((row) => row.visit_id === visit.id)
          .map((row) => {
            const worker = workerById.get(row.worker_id);
            if (!worker) return null;
            const day = days.find(
              (row) =>
                row.worker_id === worker.id &&
                row.job_id === visit.job_id &&
                row.work_date === today,
            );
            return {
              workerId: worker.id,
              name: worker.display_name,
              minutes: Number(day?.minutes ?? 0),
            };
          })
          .filter(Boolean);
        return {
          id: visit.id,
          jobId: visit.job_id,
          jobReference: referenceFor(job),
          jobLabel: jobLabel(job),
          customer: null,
          startAt: visit.start_at,
          endAt: visit.end_at,
          status: visit.status,
          captures: capturesByJob.get(visit.job_id) ?? 0,
          crew,
          startLabel: timeLabel(visit.start_at, timezone),
          durationLabel:
            visit.end_at && visit.start_at
              ? durationLabel(visit.start_at, visit.end_at)
              : null,
        };
      });

    return {
      timezone,
      today,
      dayLabel: dayLabel(now, timezone),
      asOf: now.toISOString(),
      visits: rows,
    };
  },
});
