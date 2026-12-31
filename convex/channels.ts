import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import {
  byOrg,
  deleteDoc,
  getByUuid,
  getSettingsDoc,
  manyBy,
  newId,
  nowIso,
  oneBy,
  syncCostRecordAllocation,
  writeAudit,
  type Ctx,
} from "./lib";

const nullableString = v.optional(v.union(v.string(), v.null()));
const nullableNumber = v.optional(v.union(v.number(), v.null()));
const WHATSAPP_WINDOW_MS = 24 * 60 * 60 * 1000;

function whatsappWindowExpiresAt(messages: any[]): string | null {
  const lastInbound = messages
    .filter((row) => row.channel === "whatsapp" && row.direction === "inbound")
    .map((row) => String(row.received_at))
    .sort((a, b) => b.localeCompare(a))[0];
  if (!lastInbound) return null;
  const received = new Date(lastInbound).getTime();
  return Number.isFinite(received)
    ? new Date(received + WHATSAPP_WINDOW_MS).toISOString()
    : null;
}

async function pendingRows(ctx: Ctx, orgId: string) {
  const rows = await byOrg(ctx, "channel_pending_confirm", orgId);
  return rows.sort((a, b) => {
    const created = String(b.created_at).localeCompare(String(a.created_at));
    return created !== 0
      ? created
      : a.id < b.id
        ? 1
        : a.id > b.id
          ? -1
          : b.id < a.id
            ? 1
            : 0;
  });
}

export const workerContext = query({
  args: { orgId: v.string(), workerId: v.string() },
  handler: async (ctx, args) => {
    const worker = await getByUuid(ctx, "worker", args.workerId);
    if (!worker || worker.org_id !== args.orgId) return null;
    const settings = await getSettingsDoc(ctx, args.orgId);
    const pending = (await pendingRows(ctx, args.orgId)).filter(
      (row) => row.worker_id === args.workerId && row.expires_at > nowIso(),
    )[0];
    const messages = await manyBy(ctx, "channel_message", "by_worker", {
      worker_id: worker.id,
    });
    return {
      phone_e164: worker.phone_e164,
      default_channel: settings?.default_channel ?? "whatsapp",
      sms_enabled: settings ? Boolean(settings.sms_enabled) : true,
      whatsapp_enabled: settings ? Boolean(settings.whatsapp_enabled) : true,
      pending_channel: pending?.channel ?? null,
      preferred_channel: worker.preferred_channel ?? null,
      whatsapp_window_expires_at: whatsappWindowExpiresAt(messages),
    };
  },
});

export const resolveWorkerByPhone = query({
  args: { phone: v.string() },
  handler: async (ctx, args) => {
    const rows = await manyBy(ctx, "worker", "by_phone", {
      phone_e164: args.phone,
    });
    const active = rows
      .filter((row) => row.is_active)
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const row = active[0];
    if (!row) return null;
    return { id: row.id, org_id: row.org_id, display_name: row.display_name };
  },
});

export const insertOutbound = mutation({
  args: {
    orgId: v.string(),
    channel: v.string(),
    workerId: v.string(),
    toNumber: v.string(),
    body: v.string(),
    costRecordId: nullableString,
    template: nullableString,
  },
  handler: async (ctx, args) => {
    const id = newId();
    const receivedAt = nowIso();
    await ctx.db.insert("channel_message", {
      id,
      org_id: args.orgId,
      channel: args.channel,
      direction: "outbound",
      external_id: null,
      worker_id: args.workerId,
      from_number: null,
      to_number: args.toNumber,
      body: args.body,
      media_count: 0,
      media_refs: [],
      cost_record_id: args.costRecordId ?? null,
      status: "processed",
      error: null,
      payload: {
        template: args.template ?? null,
        costRecordId: args.costRecordId ?? null,
      },
      received_at: receivedAt,
    });
    return { id, received_at: receivedAt };
  },
});

export const markOutboundFailed = mutation({
  args: { orgId: v.string(), messageId: v.string(), error: v.string() },
  handler: async (ctx, args) => {
    const row = await getByUuid(ctx, "channel_message", args.messageId);
    if (!row || row.org_id !== args.orgId) return;
    await ctx.db.patch(row._id, { status: "failed", error: args.error });
  },
});

export const auditOutbound = mutation({
  args: {
    orgId: v.string(),
    actorId: nullableString,
    workerId: v.string(),
    messageId: v.string(),
    channel: v.string(),
    delivery: v.string(),
    body: v.string(),
    template: nullableString,
    costRecordId: nullableString,
    error: nullableString,
  },
  handler: async (ctx, args) => {
    await writeAudit(ctx, {
      orgId: args.orgId,
      actorType: "user",
      actorId: args.actorId ?? null,
      action: "thread.message",
      entityType: "worker",
      entityId: args.workerId,
      before: null,
      after: {
        messageId: args.messageId,
        channel: args.channel,
        delivery: args.delivery,
        body: args.body,
        template: args.template ?? null,
        costRecordId: args.costRecordId ?? null,
        error: args.error ?? null,
      },
    });
  },
});

export const recordInbound = mutation({
  args: {
    orgId: v.string(),
    channel: v.string(),
    externalId: v.string(),
    workerId: v.string(),
    fromNumber: v.string(),
    toNumber: nullableString,
    body: v.string(),
    mediaCount: v.number(),
    mediaRefs: v.any(),
    raw: v.any(),
  },
  handler: async (ctx, args) => {
    const existing = await oneBy(
      ctx,
      "channel_message",
      "by_channel_external",
      {
        channel: args.channel,
        external_id: args.externalId,
      },
    );
    if (existing) return false;
    await ctx.db.insert("channel_message", {
      id: newId(),
      org_id: args.orgId,
      channel: args.channel,
      direction: "inbound",
      external_id: args.externalId,
      worker_id: args.workerId,
      from_number: args.fromNumber,
      to_number: args.toNumber ?? null,
      body: args.body,
      media_count: args.mediaCount,
      media_refs: args.mediaRefs ?? [],
      cost_record_id: null,
      status: "received",
      error: null,
      payload: args.raw ?? null,
      received_at: nowIso(),
    });
    return true;
  },
});

export const markMessage = mutation({
  args: {
    orgId: v.string(),
    channel: v.string(),
    externalId: v.string(),
    status: v.string(),
    error: nullableString,
    costRecordId: nullableString,
  },
  handler: async (ctx, args) => {
    const row = await oneBy(ctx, "channel_message", "by_channel_external", {
      channel: args.channel,
      external_id: args.externalId,
    });
    if (!row || row.org_id !== args.orgId) return;
    await ctx.db.patch(row._id, {
      status: args.status,
      error: args.error ?? null,
      cost_record_id:
        args.costRecordId !== undefined && args.costRecordId !== null
          ? args.costRecordId
          : row.cost_record_id,
    });
  },
});

export const pendingFor = query({
  args: { orgId: v.string(), channel: v.string(), phone: v.string() },
  handler: async (ctx, args) => {
    const rows = await manyBy(
      ctx,
      "channel_pending_confirm",
      "by_channel_phone",
      {
        channel: args.channel,
        phone_e164: args.phone,
      },
    );
    const now = nowIso();
    const row = rows
      .filter((item) => item.org_id === args.orgId && item.expires_at > now)
      .sort((a, b) =>
        String(b.created_at).localeCompare(String(a.created_at)),
      )[0];
    if (!row) return null;
    return {
      id: row.id,
      cost_record_id: row.cost_record_id,
      state: row.state,
      candidates: row.candidates ?? [],
      model_version: row.model_version ?? null,
      phone: args.phone,
      channel: args.channel,
    };
  },
});

export const savePending = mutation({
  args: {
    orgId: v.string(),
    workerId: v.string(),
    channel: v.string(),
    phone: v.string(),
    costRecordId: v.string(),
    state: v.string(),
    candidates: v.any(),
    modelVersion: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, args) => {
    const existing = await oneBy(
      ctx,
      "channel_pending_confirm",
      "by_channel_phone",
      {
        channel: args.channel,
        phone_e164: args.phone,
      },
    );
    const now = new Date();
    const expires = new Date(now.getTime() + 2 * 60 * 60 * 1000).toISOString();
    if (existing) {
      await ctx.db.patch(existing._id, {
        org_id: args.orgId,
        worker_id: args.workerId,
        cost_record_id: args.costRecordId,
        state: args.state,
        candidates: args.candidates ?? [],
        model_version: args.modelVersion ?? undefined,
        created_at: now.toISOString(),
        expires_at: expires,
      });
    } else {
      await ctx.db.insert("channel_pending_confirm", {
        id: newId(),
        org_id: args.orgId,
        channel: args.channel,
        worker_id: args.workerId,
        phone_e164: args.phone,
        cost_record_id: args.costRecordId,
        state: args.state,
        candidates: args.candidates ?? [],
        model_version: args.modelVersion ?? undefined,
        created_at: now.toISOString(),
        expires_at: expires,
      });
    }
  },
});

export const clearPending = mutation({
  args: { orgId: v.string(), channel: v.string(), phone: v.string() },
  handler: async (ctx, args) => {
    if (!args.phone) return;
    const rows = await manyBy(
      ctx,
      "channel_pending_confirm",
      "by_channel_phone",
      {
        channel: args.channel,
        phone_e164: args.phone,
      },
    );
    for (const row of rows) {
      if (row.org_id === args.orgId) await ctx.db.delete(row._id);
    }
  },
});

export const loadCost = query({
  args: { orgId: v.string(), costRecordId: v.string() },
  handler: async (ctx, args) => {
    const row = await getByUuid(ctx, "cost_record", args.costRecordId);
    if (!row || row.org_id !== args.orgId) return null;
    return {
      id: row.id,
      amount_cents: row.amount_cents,
      currency: row.currency,
      vendor_name_raw: row.vendor_name_raw,
      description: row.description ?? null,
      incurred_on: row.incurred_on,
      raw: row.raw ?? null,
    };
  },
});

export const createCostRecord = mutation({
  args: {
    orgId: v.string(),
    amountCents: v.number(),
    vendor: nullableString,
    description: v.string(),
    incurredOn: v.string(),
    ingestKey: v.string(),
    raw: v.optional(v.any()),
  },
  handler: async (ctx, args) => {
    const existing = await oneBy(ctx, "cost_record", "by_org_ingest", {
      org_id: args.orgId,
      ingest_key: args.ingestKey,
    });
    const now = nowIso();
    if (existing) {
      await ctx.db.patch(existing._id, { updated_at: now });
      return existing.id;
    }
    const id = newId();
    await ctx.db.insert("cost_record", {
      id,
      org_id: args.orgId,
      source: "capture",
      source_provider: null,
      source_external_id: null,
      cost_type: "material",
      status: "unmatched",
      amount_cents: args.amountCents,
      allocated_cents: 0,
      currency: "USD",
      vendor_id: null,
      vendor_name_raw: args.vendor ?? null,
      description: args.description,
      incurred_on: args.incurredOn,
      confidence: null,
      match_method: null,
      superseded_by_id: null,
      ingest_key: args.ingestKey,
      created_by: null,
      raw: args.raw ?? null,
      created_at: now,
      updated_at: now,
    });
    return id;
  },
});

export const attachStoredMedia = mutation({
  args: {
    orgId: v.string(),
    channel: v.string(),
    externalId: v.string(),
    mediaRefs: v.array(v.object({ url: v.string(), contentType: v.string() })),
  },
  handler: async (ctx, args) => {
    const row = await oneBy(ctx, "channel_message", "by_channel_external", {
      channel: args.channel,
      external_id: args.externalId,
    });
    if (!row || row.org_id !== args.orgId) return false;
    await ctx.db.patch(row._id, {
      media_refs: args.mediaRefs,
      media_count: args.mediaRefs.length,
    });
    return true;
  },
});

export const insertMessageAttachment = mutation({
  args: {
    orgId: v.string(),
    storageKey: v.string(),
    contentType: v.string(),
    sizeBytes: v.number(),
    sha256: v.string(),
  },
  handler: async (ctx, args) => {
    const existing = await oneBy(ctx, "attachment", "by_org_sha", {
      org_id: args.orgId,
      sha256: args.sha256,
    });
    if (existing) return existing.id;
    const id = newId();
    await ctx.db.insert("attachment", {
      id,
      org_id: args.orgId,
      cost_record_id: null,
      source: "message",
      storage_key: args.storageKey,
      content_type: args.contentType,
      size_bytes: args.sizeBytes,
      sha256: args.sha256,
      extraction_status: "uploaded",
      extracted: null,
      extraction_model: null,
      extracted_at: null,
      uploaded_by: null,
      created_at: nowIso(),
    });
    return id;
  },
});

export const insertAttachment = mutation({
  args: {
    orgId: v.string(),
    costRecordId: v.string(),
    source: v.string(),
    storageKey: v.string(),
    contentType: v.string(),
    sizeBytes: v.number(),
    sha256: v.string(),
    extractionStatus: v.string(),
    extracted: v.any(),
    extractionModel: nullableString,
    extractedAt: nullableString,
  },
  handler: async (ctx, args) => {
    const existing = await oneBy(ctx, "attachment", "by_org_sha", {
      org_id: args.orgId,
      sha256: args.sha256,
    });
    if (existing) {
      if (!existing.cost_record_id) {
        await ctx.db.patch(existing._id, { cost_record_id: args.costRecordId });
      }
      return existing.id;
    }
    const id = newId();
    await ctx.db.insert("attachment", {
      id,
      org_id: args.orgId,
      cost_record_id: args.costRecordId,
      source: args.source,
      storage_key: args.storageKey,
      content_type: args.contentType,
      size_bytes: args.sizeBytes,
      sha256: args.sha256,
      extraction_status: args.extractionStatus,
      extracted: args.extracted ?? null,
      extraction_model: args.extractionModel ?? null,
      extracted_at: args.extractedAt ?? null,
      uploaded_by: null,
      created_at: nowIso(),
    });
    return id;
  },
});

export const completeAmount = mutation({
  args: {
    orgId: v.string(),
    pendingId: v.string(),
    costRecordId: v.string(),
    amountCents: v.number(),
    vendor: nullableString,
    facts: v.optional(v.any()),
  },
  handler: async (ctx, args) => {
    const pending = await getByUuid(
      ctx,
      "channel_pending_confirm",
      args.pendingId,
    );
    if (!pending || pending.org_id !== args.orgId) return null;
    const record = await getByUuid(ctx, "cost_record", args.costRecordId);
    if (!record || record.org_id !== args.orgId) return null;
    const facts = args.facts ?? record.raw ?? null;
    await ctx.db.patch(record._id, {
      amount_cents: args.amountCents,
      vendor_name_raw:
        args.vendor ??
        (facts && typeof facts.vendorName === "string"
          ? facts.vendorName
          : record.vendor_name_raw),
      description:
        facts && typeof facts.description === "string"
          ? facts.description
          : record.description,
      raw: facts,
      updated_at: nowIso(),
    });
    await deleteDoc(ctx, pending);
    return true;
  },
});

export const confirmPending = mutation({
  args: {
    orgId: v.string(),
    pendingId: v.string(),
    chosenJobId: v.string(),
    candidates: v.any(),
    modelVersion: v.optional(v.union(v.string(), v.null())),
    features: v.optional(v.any()),
  },
  handler: async (ctx, args) => {
    const pending = await getByUuid(
      ctx,
      "channel_pending_confirm",
      args.pendingId,
    );
    if (!pending || pending.org_id !== args.orgId) return null;
    const cost = await getByUuid(ctx, "cost_record", pending.cost_record_id);
    if (!cost || cost.org_id !== args.orgId) return null;
    const job = await getByUuid(ctx, "job", args.chosenJobId);
    if (!job || job.org_id !== args.orgId) return null;
    const amountCents = Number(cost.amount_cents);

    const existingAlloc = await oneBy(
      ctx,
      "cost_allocation",
      "by_org_record_job",
      {
        org_id: args.orgId,
        cost_record_id: cost.id,
        job_id: job.id,
      },
    );
    if (existingAlloc) {
      await ctx.db.patch(existingAlloc._id, { amount_cents: amountCents });
    } else {
      await ctx.db.insert("cost_allocation", {
        id: newId(),
        org_id: args.orgId,
        cost_record_id: cost.id,
        job_id: job.id,
        amount_cents: amountCents,
        source: 'manual',
        created_by: null,
        created_at: nowIso(),
      });
    }
    await syncCostRecordAllocation(ctx, cost.id, [job.id]);
    await ctx.db.insert("match_decision", {
      id: newId(),
      org_id: args.orgId,
      cost_record_id: cost.id,
      action: "confirm",
      chosen_job_id: job.id,
      allocations: null,
      candidate_snapshot: args.candidates ?? [],
      features: args.features ?? {},
      model_version: args.modelVersion ?? "rules-v1",
      decided_by_type: "technician",
      decided_by: null,
      decided_at: nowIso(),
      supersedes_id: null,
    });
    await deleteDoc(ctx, pending);
    return {
      costRecordId: cost.id,
      amountCents,
      currency: cost.currency,
      vendor: cost.vendor_name_raw,
      jobTitle:
        job.display_name ??
        job.title ??
        (job.job_number ? `Job ${job.job_number}` : "Untitled job"),
    };
  },
});

export const rejectPending = mutation({
  args: {
    orgId: v.string(),
    pendingId: v.string(),
    candidates: v.any(),
    modelVersion: v.optional(v.union(v.string(), v.null())),
    features: v.optional(v.any()),
  },
  handler: async (ctx, args) => {
    const pending = await getByUuid(
      ctx,
      "channel_pending_confirm",
      args.pendingId,
    );
    if (!pending || pending.org_id !== args.orgId) return false;
    await ctx.db.insert("match_decision", {
      id: newId(),
      org_id: args.orgId,
      cost_record_id: pending.cost_record_id,
      action: "reject",
      chosen_job_id: null,
      allocations: null,
      candidate_snapshot: args.candidates ?? [],
      features: args.features ?? {},
      model_version: args.modelVersion ?? "rules-v1",
      decided_by_type: "technician",
      decided_by: null,
      decided_at: nowIso(),
      supersedes_id: null,
    });
    await deleteDoc(ctx, pending);
    return true;
  },
});

void nullableNumber;
