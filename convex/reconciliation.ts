import { v } from 'convex/values';
import { mutation, query } from './_generated/server';
import {
  byOrg,
  getByUuid,
  jobLabel,
  manyBy,
  newId,
  nowIso,
  oneBy,
  replaceProviderAllocations,
} from './lib';

function normaliseVendorName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/\b(?:store|#)\s*\d+\b/g, ' ')
    .replace(/\b(?:inc|llc|ltd|corp|co|company)\b\.?/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function day(value: unknown): string {
  return String(value ?? '').slice(0, 10);
}

export const applyPurchase = mutation({
  args: {
    orgId: v.string(),
    purchase: v.any(),
  },
  handler: async (ctx, args) => {
    const purchase = args.purchase as Record<string, any>;
    const now = nowIso();
    let vendorId: string | null = null;
    const vendorName =
      typeof purchase.vendorName === 'string' && purchase.vendorName.trim()
        ? purchase.vendorName.trim()
        : null;
    const qboVendorId =
      typeof purchase.vendorExternalId === 'string' &&
      purchase.vendorExternalId.trim()
        ? purchase.vendorExternalId.trim()
        : null;

    if (qboVendorId) {
      const vendor = await oneBy(ctx, 'vendor', 'by_org_qbo', {
        org_id: args.orgId,
        qbo_vendor_id: qboVendorId,
      });
      if (vendor) {
        vendorId = vendor.id;
        if (vendorName && vendor.name !== vendorName) {
          await ctx.db.patch(vendor._id, {
            name: vendorName,
            normalized_name: normaliseVendorName(vendorName),
          });
        }
      }
    }

    if (!vendorId && vendorName) {
      const normalized = normaliseVendorName(vendorName);
      const existingVendor = await oneBy(ctx, 'vendor', 'by_org_normalized', {
        org_id: args.orgId,
        normalized_name: normalized,
      });
      if (existingVendor) {
        vendorId = existingVendor.id;
        await ctx.db.patch(existingVendor._id, {
          name: vendorName,
          qbo_vendor_id: qboVendorId ?? existingVendor.qbo_vendor_id ?? null,
        });
      } else {
        vendorId = newId();
        await ctx.db.insert('vendor', {
          id: vendorId,
          org_id: args.orgId,
          name: vendorName,
          normalized_name: normalized,
          default_cost_type: 'material',
          qbo_vendor_id: qboVendorId,
        });
      }
    }

    const costType =
      purchase.costType === 'labour' || purchase.costType === 'other'
        ? purchase.costType
        : 'material';
    const ingestKey = `qbo:purchase:${purchase.externalId}`;
    let previous = await oneBy(ctx, 'cost_record', 'by_org_ingest', {
      org_id: args.orgId,
      ingest_key: ingestKey,
    });
    if (!previous) {
      previous = await oneBy(ctx, 'cost_record', 'by_org_source', {
        org_id: args.orgId,
        source_provider: 'quickbooks',
        source_external_id: purchase.externalId,
      });
    }
    const amountCents =
      previous && Number(previous.allocated_cents) > Number(purchase.amountCents)
        ? Number(previous.amount_cents)
        : Number(purchase.amountCents);

    let recordId: string;
    if (previous) {
      recordId = previous.id;
      await ctx.db.patch(previous._id, {
        source: 'qbo',
        source_provider: 'quickbooks',
        source_external_id: purchase.externalId,
        cost_type: costType,
        amount_cents: amountCents,
        currency: purchase.currency ?? 'USD',
        vendor_id: vendorId ?? previous.vendor_id ?? null,
        vendor_name_raw: purchase.vendorName ?? previous.vendor_name_raw ?? null,
        description: purchase.description ?? previous.description ?? null,
        incurred_on: day(purchase.incurredOn),
        raw: purchase.raw ?? previous.raw ?? null,
        updated_at: now,
      });
    } else {
      recordId = newId();
      await ctx.db.insert('cost_record', {
        id: recordId,
        org_id: args.orgId,
        source: 'qbo',
        source_provider: 'quickbooks',
        source_external_id: purchase.externalId,
        cost_type: costType,
        status: 'unmatched',
        amount_cents: amountCents,
        allocated_cents: 0,
        currency: purchase.currency ?? 'USD',
        vendor_id: vendorId,
        vendor_name_raw: purchase.vendorName ?? null,
        description: purchase.description ?? null,
        incurred_on: day(purchase.incurredOn),
        confidence: null,
        match_method: null,
        superseded_by_id: null,
        ingest_key: ingestKey,
        created_by: null,
        raw: purchase.raw ?? null,
        created_at: now,
        updated_at: now,
      });
    }

    const lines = Array.isArray(purchase.lines) ? purchase.lines : [];
    const existingLines = await manyBy(ctx, 'cost_record_line', 'by_record', {
      cost_record_id: recordId,
    });
    for (const line of existingLines) await ctx.db.delete(line._id);
    for (const [index, line] of lines.entries()) {
      await ctx.db.insert('cost_record_line', {
        id: newId(),
        org_id: args.orgId,
        cost_record_id: recordId,
        line_no: Number(line.lineNo || index + 1),
        description: line.description ?? null,
        quantity: 1,
        unit: null,
        unit_price_cents: Number(line.amountCents ?? 0),
        amount_cents: Number(line.amountCents ?? 0),
        category: line.accountName ?? line.itemName ?? null,
        item_external_id: line.itemRef ?? null,
      });
    }

    const jobs = await byOrg(ctx, 'job', args.orgId);
    const findJob = (valueRaw: unknown, nameRaw: unknown) => {
      const value = String(valueRaw ?? '');
      if (!value) return null;
      const name = nameRaw ? String(nameRaw).toLowerCase() : null;
      return (
        jobs
          .filter((row) => {
            const label = jobLabel(row).toLowerCase();
            return (
              row.source_external_id === value ||
              row.job_number === value ||
              row.reference === value ||
              row.id === value ||
              (name !== null && label === name)
            );
          })
          .sort((a, b) => {
            const rank = (row: any) =>
              row.source_external_id === value
                ? 0
                : row.job_number === value
                  ? 1
                  : row.reference === value
                    ? 2
                    : 3;
            return rank(a) - rank(b);
          })[0] ?? null
      );
    };

    // QBO puts the job on the line when a purchase spans projects. Split by
    // line first; fall back to the first matching purchase-level ref.
    const byJob = new Map<string, number>();
    let primaryJobId: string | null = null;
    for (const line of Array.isArray(purchase.lines) ? purchase.lines : []) {
      const ref = line.projectRef
        ? { value: line.projectRef, name: line.projectName }
        : line.customerRef
          ? { value: line.customerRef, name: line.customerName }
          : null;
      if (!ref) continue;
      const job = findJob(ref.value, ref.name);
      const lineAmount = Number(line.amountCents ?? 0);
      if (!job || lineAmount <= 0) continue;
      primaryJobId ??= job.id;
      byJob.set(job.id, (byJob.get(job.id) ?? 0) + lineAmount);
    }

    if (byJob.size === 0) {
      for (const ref of Array.isArray(purchase.allJobRefs) ? purchase.allJobRefs : []) {
        const job = findJob(ref.value, ref.name);
        if (!job) continue;
        primaryJobId = job.id;
        if (amountCents > 0) byJob.set(job.id, amountCents);
        break;
      }
    }

    if (byJob.size > 0 && amountCents > 0) {
      const lineTotal = [...byJob.values()].reduce((sum, value) => sum + value, 0);
      if (lineTotal > amountCents) {
        byJob.clear();
        if (primaryJobId) byJob.set(primaryJobId, amountCents);
      } else if (lineTotal < amountCents) {
        const firstJobId = primaryJobId ?? [...byJob.keys()][0];
        if (firstJobId) {
          byJob.set(firstJobId, (byJob.get(firstJobId) ?? 0) + amountCents - lineTotal);
        }
      }
    }

    const allocations = [...byJob.entries()].map(([jobId, amountCents]) => ({
      jobId,
      amountCents,
    }));
    await replaceProviderAllocations(ctx, args.orgId, recordId, allocations, {
      authoritative: allocations.length > 0,
    });
    if (allocations.length > 0) {
      await ctx.db.patch((await getByUuid(ctx, 'cost_record', recordId))._id, {
        match_method: 'provider_link',
        confidence: 1,
      });
    }
    const jobId = allocations[0]?.jobId ?? null;
    return { id: recordId, created: !previous, jobId };
  },
});

export const purchaseExists = query({
  args: { orgId: v.string(), targetPurchaseId: v.string() },
  handler: async (ctx, args) => {
    const record = await oneBy(ctx, 'cost_record', 'by_org_source', {
      org_id: args.orgId,
      source_provider: 'quickbooks',
      source_external_id: args.targetPurchaseId,
    });
    return Boolean(record);
  },
});

export const applyAttachable = mutation({
  args: {
    orgId: v.string(),
    targetPurchaseId: v.string(),
    attachment: v.any(),
    extraction: v.optional(
      v.union(
        v.object({
          status: v.string(),
          extracted: v.any(),
          model: v.union(v.string(), v.null()),
          extractedAt: v.union(v.string(), v.null()),
        }),
        v.null(),
      ),
    ),
  },
  handler: async (ctx, args) => {
    const record = await oneBy(ctx, 'cost_record', 'by_org_source', {
      org_id: args.orgId,
      source_provider: 'quickbooks',
      source_external_id: args.targetPurchaseId,
    });
    if (!record) return false;
    const attachment = args.attachment as Record<string, any>;
    const extraction = args.extraction ?? null;
    const extractionFields = extraction
      ? {
          extraction_status: extraction.status,
          extracted: extraction.extracted,
          extraction_model: extraction.model,
          extracted_at: extraction.extractedAt,
        }
      : {
          extraction_status: 'uploaded',
          extracted: null,
          extraction_model: null,
          extracted_at: null,
        };
    const existing = await oneBy(ctx, 'attachment', 'by_org_sha', {
      org_id: args.orgId,
      sha256: attachment.sha256,
    });
    if (existing) {
      await ctx.db.patch(existing._id, {
        cost_record_id: existing.cost_record_id ?? record.id,
        ...extractionFields,
      });
      return true;
    }
    await ctx.db.insert('attachment', {
      id: newId(),
      org_id: args.orgId,
      cost_record_id: record.id,
      source: 'qbo',
      storage_key: attachment.storageKey,
      content_type: attachment.contentType,
      size_bytes: Number(attachment.sizeBytes ?? 0),
      sha256: attachment.sha256,
      uploaded_by: null,
      created_at: nowIso(),
      ...extractionFields,
    });
    return true;
  },
});

export const seededPurchases = query({
  args: { orgId: v.string() },
  handler: async (ctx, args) => {
    const [costs, lines] = await Promise.all([
      byOrg(ctx, 'cost_record', args.orgId),
      byOrg(ctx, 'cost_record_line', args.orgId),
    ]);
    const linesByRecord = new Map<string, any[]>();
    for (const line of lines) {
      const list = linesByRecord.get(line.cost_record_id) ?? [];
      list.push(line);
      linesByRecord.set(line.cost_record_id, list);
    }
    for (const list of linesByRecord.values()) {
      list.sort((a, b) => {
        const at = Number(a.line_no) - Number(b.line_no);
        return at !== 0 ? at : a.id < b.id ? -1 : 1;
      });
    }
    return costs
      .filter(
        (row) =>
          row.source === 'qbo' &&
          row.source_provider === 'quickbooks' &&
          row.source_external_id,
      )
      .sort((a, b) => {
        const at = String(a.incurred_on).localeCompare(String(b.incurred_on));
        return at !== 0 ? at : a.id < b.id ? -1 : 1;
      })
      .map((row) => ({
        id: row.id,
        source_external_id: row.source_external_id,
        amount_cents: Number(row.amount_cents),
        incurred_on: row.incurred_on,
        description: row.description,
        vendor_name_raw: row.vendor_name_raw,
        qbo_vendor_id: null,
        raw: row.raw,
        lines: linesByRecord.get(row.id) ?? [],
      }));
  },
});

export const seededAttachmentCount = query({
  args: { orgId: v.string() },
  handler: async (ctx, args) => {
    const rows = await byOrg(ctx, 'attachment', args.orgId);
    return rows.filter((row) => row.source === 'qbo').length;
  },
});

export const report = query({
  args: { orgId: v.string(), connectionId: v.string() },
  handler: async (ctx, args) => {
    const [costs, allocations, jobs, attachments, writebacks, vendors, runs] =
      await Promise.all([
        byOrg(ctx, 'cost_record', args.orgId),
        byOrg(ctx, 'cost_allocation', args.orgId),
        byOrg(ctx, 'job', args.orgId),
        byOrg(ctx, 'attachment', args.orgId),
        byOrg(ctx, 'write_back', args.orgId),
        byOrg(ctx, 'vendor', args.orgId),
        byOrg(ctx, 'sync_run', args.orgId),
      ]);
    const jobById = new Map(jobs.map((row) => [row.id, row]));
    const allocationsByRecord = new Map<string, any[]>();
    for (const row of allocations) {
      const list = allocationsByRecord.get(row.cost_record_id) ?? [];
      list.push(row);
      allocationsByRecord.set(row.cost_record_id, list);
    }
    for (const list of allocationsByRecord.values()) {
      list.sort((a, b) => {
        const at = String(a.created_at).localeCompare(String(b.created_at));
        return at !== 0 ? at : a.id < b.id ? -1 : 1;
      });
    }
    const receiptIds = new Set(
      attachments
        .filter((row) => row.cost_record_id)
        .map((row) => row.cost_record_id as string),
    );
    const verifiedReceiptIds = new Set(
      attachments
        .filter(
          (row) =>
            row.cost_record_id &&
            (row.extraction_status === 'extracted' ||
              row.extraction_status === 'verified'),
        )
        .map((row) => row.cost_record_id as string),
    );
    const latestWriteback = new Map<string, any>();
    for (const row of writebacks) {
      const existing = latestWriteback.get(row.cost_record_id);
      if (!existing || String(row.created_at) > String(existing.created_at)) {
        latestWriteback.set(row.cost_record_id, row);
      }
    }
    const items = costs
      .filter((row) => row.source === 'qbo' && row.source_provider === 'quickbooks')
      .sort((a, b) => {
        const at = String(b.incurred_on).localeCompare(String(a.incurred_on));
        return at !== 0 ? at : a.id < b.id ? 1 : -1;
      })
      .map((row) => {
        const allocation = (allocationsByRecord.get(row.id) ?? [])[0];
        const job = allocation ? jobById.get(allocation.job_id) : null;
        const writeback = latestWriteback.get(row.id);
        return {
          id: row.id,
          externalId: row.source_external_id,
          amountCents: Number(row.amount_cents),
          allocatedCents: Number(row.allocated_cents),
          incurredOn: day(row.incurred_on),
          status: row.status,
          vendor: row.vendor_name_raw,
          vendorLinked: Boolean(row.vendor_id),
          qboVendorId: vendors.find((vendor) => vendor.id === row.vendor_id)?.qbo_vendor_id ?? null,
          description: row.description,
          hasReceipt: receiptIds.has(row.id),
          receiptVerified: verifiedReceiptIds.has(row.id),
          jobId: allocation?.job_id ?? null,
          jobLabel: job ? jobLabel(job) : null,
          jobNumber: job?.job_number ?? null,
          jobReference: job?.reference ?? null,
          writeBackStatus: writeback?.status ?? null,
          writeBackExternalId: writeback?.external_id ?? null,
        };
      });
    const latest = runs
      .filter((row) => row.connection_id === args.connectionId)
      .sort((a, b) => {
        const at = String(b.started_at).localeCompare(String(a.started_at));
        return at !== 0 ? at : a.id < b.id ? 1 : -1;
      })[0];
    return {
      generatedAt: nowIso(),
      summary: {
        purchases: items.length,
        matchedToJob: items.filter((item) => item.jobId).length,
        unmatched: items.filter((item) => !item.jobId).length,
        missingReceipts: items.filter((item) => !item.hasReceipt).length,
        unverifiedReceipts: items.filter(
          (item) => item.hasReceipt && !item.receiptVerified,
        ).length,
        verifiedReceipts: items.filter((item) => item.receiptVerified).length,
        vendors: vendors.length,
        vendorLinked: items.filter((item) => item.vendorLinked).length,
      },
      lastSync: latest
        ? {
            resource: latest.resource,
            status: latest.status,
            startedAt: latest.started_at,
            finishedAt: latest.finished_at,
            stats: latest.stats,
            error: latest.error,
          }
        : null,
      items,
    };
  },
});
