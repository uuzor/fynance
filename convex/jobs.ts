import { v } from 'convex/values';
import { mutation, query } from './_generated/server';
import {
  byOrg,
  clean,
  fail,
  getByUuid,
  getOrg,
  jobLabel,
  newId,
  nowIso,
  recomputeJobCostSummary,
  requireOrgRow,
  resolveActorId,
  writeAudit,
  type Ctx,
} from './lib';

const nullableString = v.optional(v.union(v.string(), v.null()));
const nullableNumber = v.optional(v.union(v.number(), v.null()));

const addressValidator = v.optional(
  v.union(
    v.object({
      line1: nullableString,
      line2: nullableString,
      city: nullableString,
      region: nullableString,
      postalCode: nullableString,
      country: nullableString,
    }),
    v.null(),
  ),
);

const MANUAL_STATUSES = new Set(['unscheduled', 'scheduled', 'in_progress', 'completed']);

function hasControlChars(value: string): boolean {
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 32 || code === 127) return true;
  }
  return false;
}

function requiredText(value: string, field: string, max: number): string {
  const text = value.trim();
  if (!text) fail('bad_request', `${field} is required`);
  if (text.length > max) fail('bad_request', `${field} must be ${max} characters or fewer`);
  if (hasControlChars(text)) fail('bad_request', `${field} contains invalid characters`);
  return text;
}

function optionalText(value: string | null | undefined, field: string, max: number): string | null {
  if (value === null || value === undefined) return null;
  const text = value.trim();
  if (!text) return null;
  if (text.length > max) fail('bad_request', `${field} must be ${max} characters or fewer`);
  if (hasControlChars(text)) fail('bad_request', `${field} contains invalid characters`);
  return text;
}

function cents(value: number | null | undefined, field: string): number {
  const amount = Number(value ?? 0);
  if (!Number.isFinite(amount) || !Number.isInteger(amount) || amount < 0) {
    fail('bad_request', `${field} must be a non-negative integer in cents`);
  }
  if (amount > 1_000_000_000_000) {
    fail('bad_request', `${field} is too large`);
  }
  return amount;
}

function isoOrNull(value: string | null | undefined, field: string): string | null {
  if (value === null || value === undefined || value.trim() === '') return null;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) fail('bad_request', `${field} must be an ISO date`);
  return parsed.toISOString();
}

function normaliseName(value: string | null | undefined): string {
  return String(value ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function labelColumns(job: any) {
  return {
    id: job.id,
    job_number: job.job_number,
    title: job.title,
    display_name: job.display_name,
    reference: job.reference,
    label: jobLabel(job),
  };
}

function computeSchedulePct(
  status: string,
  startAt: string | null,
  endAt: string | null,
  completedAt: string | null,
): number {
  if (status === 'completed' || status === 'cancelled' || status === 'archived') return 100;
  if (!startAt || !endAt) return 0;
  const start = new Date(startAt).getTime();
  const end = new Date(endAt).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 0;
  const now = completedAt ? new Date(completedAt).getTime() : Date.now();
  const pct = ((now - start) / (end - start)) * 100;
  return Math.max(0, Math.min(100, Math.round(pct)));
}

function formatVisitsNote(visitCount: number, crewNames: string[]): string {
  if (visitCount === 0) {
    return crewNames.length > 0 ? `no visits yet · ${crewNames.join(', ')}` : 'no visits yet';
  }
  const visitLabel = `${visitCount} visit${visitCount === 1 ? '' : 's'}`;
  return crewNames.length > 0 ? `${visitLabel} · ${crewNames.join(', ')}` : visitLabel;
}

export const list = query({
  args: {
    orgId: v.string(),
    status: nullableString,
    review: nullableString,
    q: nullableString,
    limit: v.number(),
    offset: v.number(),
  },
  handler: async (ctx, args) => {
    const [jobs, summaries] = await Promise.all([
      byOrg(ctx, 'job', args.orgId),
      byOrg(ctx, 'job_cost_summary', args.orgId),
    ]);
    const [customers, properties] = await Promise.all([
      byOrg(ctx, 'customer', args.orgId),
      byOrg(ctx, 'property', args.orgId),
    ]);
    const summaryByJob = new Map(summaries.map((row) => [row.job_id, row]));
    const customerById = new Map(customers.map((row) => [row.id, row]));
    const propertyById = new Map(properties.map((row) => [row.id, row]));

    const queryText = args.q?.trim() || null;
    const rows = jobs
      .filter((job) => {
        if (args.status && job.status !== args.status) return false;
        const summary = summaryByJob.get(job.id);
        if (args.review && summary?.review_status !== args.review) return false;
        if (queryText) {
          const customer = job.customer_id ? customerById.get(job.customer_id) : null;
          const property = job.property_id ? propertyById.get(job.property_id) : null;
          const haystack = [
            job.display_name,
            job.title,
            job.job_number,
            job.reference,
            customer?.display_name,
            property?.line1,
            property?.city,
          ]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          if (!haystack.includes(queryText.toLowerCase())) return false;
        }
        return true;
      })
      .sort((a, b) => {
        const aKey = String(a.start_at ?? a.created_at ?? '');
        const bKey = String(b.start_at ?? b.created_at ?? '');
        return bKey.localeCompare(aKey);
      });

    const page = rows.slice(args.offset, args.offset + args.limit);
    const items = page.map((job) => {
      const summary = summaryByJob.get(job.id);
      const customer = job.customer_id ? customerById.get(job.customer_id) : null;
      const property = job.property_id ? propertyById.get(job.property_id) : null;
      return {
        ...labelColumns(job),
        status: job.status,
        raw_status: job.raw_status,
        source_provider: job.source_provider,
        source_external_id: job.source_external_id,
        synced_at: job.synced_at,
        schedulePct: computeSchedulePct(
          job.status,
          job.start_at ?? null,
          job.end_at ?? null,
          job.completed_at ?? null,
        ),
        customer: customer?.display_name ?? null,
        start_at: job.start_at,
        end_at: job.end_at,
        completed_at: job.completed_at,
        quoted_total_cents: job.quoted_total_cents,
        line1: property?.line1 ?? null,
        city: property?.city ?? null,
        region: property?.region ?? null,
        address:
          [property?.line1, property?.city].filter((value) => value && value.trim()).join(', ') ||
          null,
        estimated_material_cents: summary?.estimated_material_cents ?? null,
        estimated_labour_cents: summary?.estimated_labour_cents ?? null,
        known_material_cents: summary?.known_material_cents ?? null,
        known_labour_cents: summary?.known_labour_cents ?? null,
        proposed_cents: summary?.proposed_cents ?? null,
        variance_cents: summary?.variance_cents ?? null,
        margin_pct: summary?.margin_pct ?? null,
        review_status: summary?.review_status ?? null,
      };
    });
    return { items, limit: args.limit, offset: args.offset };
  },
});

export const detail = query({
  args: { orgId: v.string(), jobId: v.string() },
  handler: async (ctx, args) => {
    const job = await getByUuid(ctx, 'job', args.jobId);
    if (!job || job.org_id !== args.orgId) fail('not_found', 'job not found');

    const [
      customers,
      properties,
      summary,
      costRecords,
      allocations,
      timeEntries,
      workers,
      visits,
      assignments,
      jobWorkerDays,
      estimateLines,
      attachments,
    ] = await Promise.all([
      byOrg(ctx, 'customer', args.orgId),
      byOrg(ctx, 'property', args.orgId),
      byOrg(ctx, 'job_cost_summary', args.orgId),
      byOrg(ctx, 'cost_record', args.orgId),
      byOrg(ctx, 'cost_allocation', args.orgId),
      byOrg(ctx, 'time_entry', args.orgId),
      byOrg(ctx, 'worker', args.orgId),
      byOrg(ctx, 'job_visit', args.orgId),
      byOrg(ctx, 'visit_assignment', args.orgId),
      byOrg(ctx, 'job_worker_day', args.orgId),
      byOrg(ctx, 'estimate_line', args.orgId),
      byOrg(ctx, 'attachment', args.orgId),
    ]);

    const customer = job.customer_id
      ? customers.find((row) => row.id === job.customer_id)
      : null;
    const property = job.property_id ? properties.find((row) => row.id === job.property_id) : null;
    const jobSummary = summary.find((row) => row.job_id === job.id) ?? null;
    const costById = new Map(costRecords.map((row) => [row.id, row]));
    const workerById = new Map(workers.map((row) => [row.id, row]));
    const today = nowIso().slice(0, 10);
    const orgAllocations = allocations.filter((row) => row.job_id === job.id);
    const costRecordIdsWithAttachment = new Set(
      attachments.map((row) => row.cost_record_id).filter(Boolean),
    );

    const jobCostLines: Array<Record<string, any>> = [];
    for (const allocation of orgAllocations) {
      const record = costById.get(allocation.cost_record_id);
      if (!record || record.superseded_by_id) continue;
      jobCostLines.push({
        cost_type: record.cost_type,
        amount_cents: allocation.amount_cents,
        currency: record.currency,
        incurred_on: record.incurred_on,
        status: record.status,
      });
    }
    const org = await getByUuid(ctx, 'org', args.orgId);
    const jobTimeEntries = timeEntries
      .filter((row) => row.job_id === job.id)
      .sort((a, b) => String(b.work_date).localeCompare(String(a.work_date)));
    for (const entry of jobTimeEntries) {
      const worker = entry.worker_id ? workerById.get(entry.worker_id) : null;
      const rate =
        entry.loaded_rate_cents ?? worker?.loaded_rate_cents ?? org?.loaded_rate_cents ?? 0;
      jobCostLines.push({
        cost_type: 'labour',
        amount_cents: Math.round((Number(entry.minutes) * Number(rate)) / 60),
        currency: entry.currency,
        incurred_on: entry.work_date,
        status: entry.status,
      });
    }
    jobCostLines.sort((a, b) => String(b.incurred_on).localeCompare(String(a.incurred_on)));

    const jobVisits = visits
      .filter((row) => row.job_id === job.id)
      .sort((a, b) => String(a.start_at ?? '').localeCompare(String(b.start_at ?? '')));
    const jobVisitRows = jobVisits.map((visit) => {
      const assigned = assignments
        .filter((row) => row.visit_id === visit.id)
        .map((row) => workerById.get(row.worker_id))
        .filter(Boolean);
      const crew = assigned.map((worker: any) => {
        const day = jobWorkerDays.find(
          (row) =>
            row.worker_id === worker.id &&
            row.job_id === visit.job_id &&
            row.work_date === today,
        );
        return {
          workerId: worker.id,
          name: worker.display_name,
          minutes: Number(day?.minutes ?? 0),
          since: visit.start_at,
        };
      });
      return {
        id: visit.id,
        start_at: visit.start_at,
        end_at: visit.end_at,
        status: visit.status,
        crew,
      };
    });

    const crewNames = [
      ...new Set(
        jobVisitRows.flatMap((visit) =>
          (visit.crew ?? []).map((member: any) => member.name).filter(Boolean),
        ),
      ),
    ];

    const crewOnSite = visits
      .filter((row) => row.job_id === job.id && row.end_at === null)
      .flatMap((visit) =>
        assignments
          .filter((row) => row.visit_id === visit.id)
          .map((assignment) => {
            const worker = workerById.get(assignment.worker_id);
            if (!worker) return null;
            const day = jobWorkerDays.find(
              (row) =>
                row.worker_id === worker.id &&
                row.job_id === visit.job_id &&
                row.work_date === today,
            );
            return {
              workerId: worker.id,
              name: worker.display_name,
              minutes: Number(day?.minutes ?? 0),
              since: visit.start_at,
            };
          })
          .filter(Boolean),
      )
      .sort((a: any, b: any) => String(a.name).localeCompare(String(b.name)));

    return {
      job: {
        ...clean(job),
        label: jobLabel(job),
        customer: customer?.display_name ?? null,
        line1: property?.line1 ?? null,
        city: property?.city ?? null,
        region: property?.region ?? null,
        address:
          [property?.line1, property?.city].filter((value) => value && value.trim()).join(', ') ||
          null,
        schedulePct: computeSchedulePct(
          job.status,
          job.start_at ?? null,
          job.end_at ?? null,
          job.completed_at ?? null,
        ),
        estimated_material_cents: jobSummary?.estimated_material_cents ?? null,
        estimated_labour_cents: jobSummary?.estimated_labour_cents ?? null,
        known_material_cents: jobSummary?.known_material_cents ?? null,
        known_labour_cents: jobSummary?.known_labour_cents ?? null,
        proposed_cents: jobSummary?.proposed_cents ?? null,
        approved_change_order_cents: jobSummary?.approved_change_order_cents ?? null,
        variance_cents: jobSummary?.variance_cents ?? null,
        margin_pct: jobSummary?.margin_pct ?? null,
        review_status: jobSummary?.review_status ?? null,
      },
      costLines: jobCostLines,
      timeEntries: jobTimeEntries.map((entry) => ({
        id: entry.id,
        work_date: entry.work_date,
        minutes: entry.minutes,
        bill_rate_cents: entry.bill_rate_cents,
        loaded_rate_cents: entry.loaded_rate_cents,
        status: entry.status,
        worker: entry.worker_id ? (workerById.get(entry.worker_id)?.display_name ?? null) : null,
      })),
      allocations: orgAllocations
        .map((allocation) => {
          const record = costById.get(allocation.cost_record_id);
          if (!record) return null;
          return {
            id: allocation.id,
            amount_cents: allocation.amount_cents,
            cost_record_id: record.id,
            source: record.source,
            status: record.status,
            vendor_name_raw: record.vendor_name_raw,
            description: record.description,
            incurred_on: record.incurred_on,
            source_external_id: record.source_external_id,
            has_receipt: costRecordIdsWithAttachment.has(record.id),
          };
        })
        .filter(Boolean)
        .sort((a: any, b: any) => String(b.incurred_on).localeCompare(String(a.incurred_on))),
      visits: jobVisitRows,
      estimateLines: estimateLines
        .filter((row) => row.job_id === job.id)
        .sort((a, b) =>
          String(a.line_type).localeCompare(String(b.line_type)) ||
          String(a.id).localeCompare(String(b.id)),
        )
        .map((row) => ({
          id: row.id,
          line_type: row.line_type,
          description: row.description,
          quantity: row.quantity === null || row.quantity === undefined ? null : String(row.quantity),
          unit: row.unit,
          unit_cost_cents: row.unit_cost_cents,
          unit_price_cents: row.unit_price_cents,
          total_cents: row.total_cents,
          category: row.category,
        })),
      crewOnSite,
      schedule: {
        visitCount: jobVisitRows.length,
        visitsNote: formatVisitsNote(jobVisitRows.length, crewNames),
        schedulePct: computeSchedulePct(
          job.status,
          job.start_at ?? null,
          job.end_at ?? null,
          job.completed_at ?? null,
        ),
      },
    };
  },
});

export const listOwnerFlags = query({
  args: { orgId: v.string() },
  handler: async (ctx, args) => {
    const [flags, users] = await Promise.all([
      byOrg(ctx, 'owner_flag', args.orgId),
      ctx.db.query('app_user').collect(),
    ]);
    const userById = new Map(users.map((row) => [row.id, row]));
    return flags
      .filter((row) => row.resolved_at === null)
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
      .map((row) => ({
        id: row.id,
        jobId: row.job_id,
        text: row.body,
        at: row.created_at,
        author: row.created_by ? (userById.get(row.created_by)?.name ?? null) : null,
      }));
  },
});

export const addOwnerFlag = mutation({
  args: {
    orgId: v.string(),
    jobId: v.string(),
    text: v.string(),
    actorId: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, args) => {
    await requireOrgRow(ctx, 'job', args.orgId, args.jobId, 'job');
    const actorId = await resolveActorId(ctx, args.orgId, args.actorId ?? null);
    const id = newId();
    const createdAt = nowIso();
    await ctx.db.insert('owner_flag', {
      id,
      org_id: args.orgId,
      job_id: args.jobId,
      body: args.text,
      created_by: actorId,
      created_at: createdAt,
      resolved_at: null,
    });
    await writeAudit(ctx, {
      orgId: args.orgId,
      actorId,
      action: 'job.owner_flag',
      entityType: 'job',
      entityId: args.jobId,
      before: null,
      after: { flagId: id, text: args.text },
    });
    const author = actorId ? await getByUuid(ctx, 'app_user', actorId) : null;
    return {
      id,
      jobId: args.jobId,
      text: args.text,
      at: createdAt,
      author: author?.name ?? null,
    };
  },
});

export const getLabels = query({
  args: { orgId: v.string(), jobId: v.string() },
  handler: async (ctx, args) => {
    const job = await getByUuid(ctx, 'job', args.jobId);
    if (!job || job.org_id !== args.orgId) fail('not_found', 'job not found');
    return labelColumns(job);
  },
});

export const updateLabels = mutation({
  args: {
    orgId: v.string(),
    jobId: v.string(),
    displayName: v.union(v.string(), v.null()),
    reference: v.union(v.string(), v.null()),
    changed: v.any(),
    actorId: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, args) => {
    const job = await requireOrgRow(ctx, 'job', args.orgId, args.jobId, 'job');
    const actorId = await resolveActorId(ctx, args.orgId, args.actorId ?? null);
    const now = nowIso();
    await ctx.db.patch(job._id, {
      display_name: args.displayName,
      reference: args.reference,
      updated_at: now,
    });
    const saved = await getByUuid(ctx, 'job', args.jobId);
    const changed = (args.changed ?? {}) as Record<string, unknown>;
    const beforeChanged: Record<string, unknown> = {};
    for (const key of Object.keys(changed)) {
      beforeChanged[key] = key === 'displayName' ? job.display_name : job.reference;
    }
    await writeAudit(ctx, {
      orgId: args.orgId,
      actorId,
      action: 'job.update_labels',
      entityType: 'job',
      entityId: args.jobId,
      before: beforeChanged,
      after: changed,
    });
    return labelColumns(saved);
  },
});

/**
 * Create a local job and its customer/property in one transaction. Manual jobs
 * are never linked back to a field-service provider.
 */
export const createManual = mutation({
  args: {
    orgId: v.string(),
    name: v.string(),
    customerName: v.string(),
    reference: nullableString,
    status: v.string(),
    startAt: nullableString,
    endAt: nullableString,
    completedAt: nullableString,
    quotedTotalCents: v.number(),
    materialBudgetCents: nullableNumber,
    labourBudgetCents: nullableNumber,
    address: addressValidator,
    actorId: v.optional(nullableString),
  },
  handler: async (ctx, args) => {
    const org = await getOrg(ctx, args.orgId);
    const name = requiredText(args.name, 'name', 200);
    const customerName = requiredText(args.customerName, 'customerName', 200);
    const reference = optionalText(args.reference, 'reference', 40);
    const status = args.status.trim();
    if (!MANUAL_STATUSES.has(status)) fail('bad_request', 'status is invalid');

    const startAt = isoOrNull(args.startAt, 'startAt');
    const endAt = isoOrNull(args.endAt, 'endAt');
    let completedAt = isoOrNull(args.completedAt, 'completedAt');
    if (startAt && endAt && endAt < startAt) fail('bad_request', 'endAt must be after startAt');
    if (status === 'completed' && !completedAt) completedAt = nowIso();
    if (status !== 'completed') completedAt = null;

    const quotedTotalCents = cents(args.quotedTotalCents, 'quotedTotalCents');
    const materialBudgetCents = cents(args.materialBudgetCents, 'materialBudgetCents');
    const labourBudgetCents = cents(args.labourBudgetCents, 'labourBudgetCents');
    const now = nowIso();
    const actorId = await resolveActorId(ctx, args.orgId, args.actorId ?? null);

    const customers = await byOrg(ctx, 'customer', args.orgId);
    const existingCustomer = customers.find(
      (row) => normaliseName(row.display_name) === normaliseName(customerName),
    );
    let customerId = existingCustomer?.id ?? null;
    if (existingCustomer) {
      if (existingCustomer.display_name !== customerName) {
        await ctx.db.patch(existingCustomer._id, {
          display_name: customerName,
          updated_at: now,
        });
      }
    } else {
      customerId = newId();
      await ctx.db.insert('customer', {
        id: customerId,
        org_id: args.orgId,
        source_provider: 'manual',
        source_external_id: `manual:${customerId}`,
        display_name: customerName,
        email: null,
        phone: null,
        qbo_customer_id: null,
        created_at: now,
        updated_at: now,
      });
    }

    const address = args.address ?? null;
    const hasAddress = Boolean(
      address &&
        [address.line1, address.line2, address.city, address.region, address.postalCode, address.country]
          .filter(Boolean)
          .some((value) => String(value).trim() !== ''),
    );
    let propertyId: string | null = null;
    if (hasAddress && address) {
      const properties = await byOrg(ctx, 'property', args.orgId);
      const existingProperty = properties.find(
        (row) =>
          row.customer_id === customerId &&
          normaliseName(row.line1) === normaliseName(address.line1) &&
          normaliseName(row.city) === normaliseName(address.city) &&
          normaliseName(row.postal_code) === normaliseName(address.postalCode),
      );
      const propertyFields = {
        line1: optionalText(address.line1, 'address.line1', 200),
        line2: optionalText(address.line2, 'address.line2', 200),
        city: optionalText(address.city, 'address.city', 120),
        region: optionalText(address.region, 'address.region', 120),
        postal_code: optionalText(address.postalCode, 'address.postalCode', 30),
        country: optionalText(address.country, 'address.country', 2),
      };
      if (existingProperty) {
        propertyId = existingProperty.id;
        await ctx.db.patch(existingProperty._id, {
          customer_id: customerId,
          ...propertyFields,
        });
      } else {
        propertyId = newId();
        await ctx.db.insert('property', {
          id: propertyId,
          org_id: args.orgId,
          source_provider: 'manual',
          source_external_id: `manual:${propertyId}`,
          customer_id: customerId,
          line1: propertyFields.line1,
          line2: propertyFields.line2,
          city: propertyFields.city,
          region: propertyFields.region,
          postal_code: propertyFields.postal_code,
          country: propertyFields.country,
          latitude: null,
          longitude: null,
        });
      }
    }

    const jobId = newId();
    await ctx.db.insert('job', {
      id: jobId,
      org_id: args.orgId,
      source_provider: 'manual',
      source_external_id: `manual:${jobId}`,
      job_number: null,
      title: name,
      display_name: name,
      reference,
      status,
      raw_status: 'manual',
      job_type: 'manual',
      customer_id: customerId,
      property_id: propertyId,
      start_at: startAt,
      end_at: endAt,
      completed_at: completedAt,
      quoted_total_cents: quotedTotalCents,
      invoiced_total_cents: 0,
      currency: org.currency ?? 'USD',
      qbo_project_id: null,
      source_updated_at: now,
      synced_at: now,
      data_hash: null,
      raw: { manual: true },
      created_at: now,
      updated_at: now,
    });

    for (const [lineType, description, totalCents] of [
      ['material', 'Material budget', materialBudgetCents],
      ['labour', 'Labour budget', labourBudgetCents],
    ] as const) {
      if (totalCents <= 0) continue;
      const lineId = newId();
      await ctx.db.insert('estimate_line', {
        id: lineId,
        org_id: args.orgId,
        job_id: jobId,
        source_provider: 'manual',
        source_external_id: `manual:${lineId}`,
        line_type: lineType,
        description,
        quantity: 1,
        unit: 'lot',
        unit_cost_cents: totalCents,
        unit_price_cents: null,
        total_cents: totalCents,
        category: 'manual',
        item_external_id: null,
      });
    }

    await recomputeJobCostSummary(ctx, jobId);
    await writeAudit(ctx, {
      orgId: args.orgId,
      actorId,
      action: 'job.create',
      entityType: 'job',
      entityId: jobId,
      before: null,
      after: {
        name,
        customerName,
        reference,
        status,
        quotedTotalCents,
        materialBudgetCents,
        labourBudgetCents,
      },
    });
    return jobId;
  },
});

