import { ConvexError } from "convex/values";

export type Ctx = any;

export type ErrorCode =
  | "bad_request"
  | "not_found"
  | "conflict"
  | "unauthorized"
  | "forbidden"
  | "service_unavailable";

export function fail(code: ErrorCode, message: string): never {
  throw new ConvexError({ code, message });
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function newId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes)
    .map((value) => value.toString(16).padStart(2, "0"))
    .join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function clean<T extends Record<string, any> | null | undefined>(
  doc: T,
): any {
  if (!doc) return null;
  const { _id, _creationTime, ...rest } = doc as Record<string, any>;
  return rest;
}

export function cleanAll(docs: Array<Record<string, any>>): any[] {
  return docs.map((doc) => clean(doc));
}

export function isUuid(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      value,
    )
  );
}

export function firstNonEmpty(
  ...values: Array<string | null | undefined>
): string | null {
  for (const value of values) {
    if (typeof value === "string" && value.trim() !== "") return value;
  }
  return null;
}

export function jobLabel(job: Record<string, any> | null | undefined): string {
  if (!job) return "";
  return (
    firstNonEmpty(job.display_name, job.title, job.job_number) ??
    String(job.id ?? "").slice(0, 8)
  );
}

export function money(cents: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(cents / 100);
}

export function shortDate(value: string): string {
  return new Date(`${value.slice(0, 10)}T00:00:00Z`).toLocaleDateString(
    "en-US",
    {
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    },
  );
}

export async function oneBy(
  ctx: Ctx,
  table: string,
  index: string,
  fields: Record<string, any>,
): Promise<any | null> {
  const query = ctx.db.query(table).withIndex(index, (builder: any) => {
    let current = builder;
    for (const [field, value] of Object.entries(fields)) {
      current = current.eq(field, value);
    }
    return current;
  });
  return (await query.first()) ?? null;
}

export async function manyBy(
  ctx: Ctx,
  table: string,
  index: string,
  fields: Record<string, any>,
): Promise<any[]> {
  const query = ctx.db.query(table).withIndex(index, (builder: any) => {
    let current = builder;
    for (const [field, value] of Object.entries(fields)) {
      current = current.eq(field, value);
    }
    return current;
  });
  return await query.collect();
}

export async function allRows(ctx: Ctx, table: string): Promise<any[]> {
  return await ctx.db.query(table).collect();
}

export async function byOrg(
  ctx: Ctx,
  table: string,
  orgId: string,
): Promise<any[]> {
  return await manyBy(ctx, table, "by_org", { org_id: orgId });
}

export async function getByUuid(
  ctx: Ctx,
  table: string,
  id: string | null | undefined,
): Promise<any | null> {
  if (!id) return null;
  return await oneBy(ctx, table, "by_uuid", { id });
}

export async function requireOrgRow(
  ctx: Ctx,
  table: string,
  orgId: string,
  id: string | null | undefined,
  label: string,
): Promise<any> {
  const row = await getByUuid(ctx, table, id);
  if (!row || row.org_id !== orgId) fail("not_found", `${label} not found`);
  return row;
}

export async function getOrg(ctx: Ctx, orgId: string): Promise<any> {
  const org = await getByUuid(ctx, "org", orgId);
  if (!org) fail("not_found", "organization not found");
  return org;
}

export async function deleteDoc(ctx: Ctx, doc: any): Promise<void> {
  if (doc) await ctx.db.delete(doc._id);
}

export async function deleteAll(ctx: Ctx, docs: any[]): Promise<void> {
  for (const doc of docs) {
    if (doc) await ctx.db.delete(doc._id);
  }
}

export async function resolveActorId(
  ctx: Ctx,
  orgId: string,
  actorId?: string | null,
): Promise<string | null> {
  if (actorId) return actorId;
  const members = await manyBy(ctx, "membership", "by_org", { org_id: orgId });
  if (members.length === 0) return null;
  const rank = (role: string) =>
    role === "owner"
      ? 0
      : role === "office"
        ? 1
        : role === "bookkeeper"
          ? 2
          : 3;
  members.sort((a, b) => {
    const diff = rank(a.role) - rank(b.role);
    if (diff !== 0) return diff;
    return String(a.created_at).localeCompare(String(b.created_at));
  });
  return members[0]?.user_id ?? null;
}

export async function writeAudit(
  ctx: Ctx,
  input: {
    orgId: string;
    actorType?: "user" | "technician" | "system" | "integration";
    actorId?: string | null;
    action: string;
    entityType: string;
    entityId?: string | null;
    before?: unknown;
    after?: unknown;
    requestId?: string | null;
  },
): Promise<string> {
  const id = newId();
  await ctx.db.insert("audit_log", {
    id,
    org_id: input.orgId,
    actor_type: input.actorType ?? "user",
    actor_id: input.actorId ?? null,
    action: input.action,
    entity_type: input.entityType,
    entity_id: input.entityId ?? null,
    before: input.before === undefined ? null : input.before,
    after: input.after === undefined ? null : input.after,
    request_id: input.requestId ?? null,
    created_at: nowIso(),
  });
  return id;
}

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export interface SettingsDto {
  duplicateMode: "auto" | "confirm";
  duplicateWindowDays: number;
  autoProposeEnabled: boolean;
  autoProposeThreshold: number;
  askThreshold: number;
  unmatchedAfterHours: number;
  receiptRequiredAboveCents: number;
  marginDeteriorationPct: number;
  quietHoursStart: string;
  quietHoursEnd: string;
  remindersPerDay: number;
  notificationKinds: Record<string, boolean>;
  writeOffMode: "ignore" | "write_off";
  writeOffRequiresReason: boolean;
  batchMode: "manual" | "auto_on_close";
  batchExecution: "auto" | "live" | "dry_run";
  receiptFollowUp: "nudge_sender" | "alert_only";
  changeOrderMode: "manual" | "auto_draft" | "off";
  defaultChannel: "sms" | "whatsapp";
  smsEnabled: boolean;
  whatsappEnabled: boolean;
  updatedBy: string | null;
  updatedAt: string | null;
}

export const SETTINGS_DEFAULTS: SettingsDto = {
  duplicateMode: "confirm",
  duplicateWindowDays: 3,
  autoProposeEnabled: true,
  autoProposeThreshold: 0.9,
  askThreshold: 0.55,
  unmatchedAfterHours: 24,
  receiptRequiredAboveCents: 5000,
  marginDeteriorationPct: 80,
  quietHoursStart: "19:00",
  quietHoursEnd: "07:00",
  remindersPerDay: 1,
  notificationKinds: {},
  writeOffMode: "write_off",
  writeOffRequiresReason: true,
  batchMode: "manual",
  batchExecution: "auto",
  receiptFollowUp: "nudge_sender",
  changeOrderMode: "manual",
  defaultChannel: "whatsapp",
  smsEnabled: true,
  whatsappEnabled: true,
  updatedBy: null,
  updatedAt: null,
};

export function settingsDocToDto(doc: any | null | undefined): SettingsDto {
  if (!doc) return { ...SETTINGS_DEFAULTS, notificationKinds: {} };
  return {
    duplicateMode: doc.duplicate_mode,
    duplicateWindowDays: Number(doc.duplicate_window_days),
    autoProposeEnabled: Boolean(doc.auto_propose_enabled),
    autoProposeThreshold: Number(doc.auto_propose_threshold),
    askThreshold: Number(doc.ask_threshold),
    unmatchedAfterHours: Number(doc.unmatched_after_hours),
    receiptRequiredAboveCents: Number(doc.receipt_required_above_cents),
    marginDeteriorationPct: Number(doc.margin_deterioration_pct),
    quietHoursStart: String(doc.quiet_hours_start).slice(0, 5),
    quietHoursEnd: String(doc.quiet_hours_end).slice(0, 5),
    remindersPerDay: Number(doc.reminders_per_day),
    notificationKinds: doc.notification_kinds ?? {},
    writeOffMode: doc.write_off_mode,
    writeOffRequiresReason: Boolean(doc.write_off_requires_reason),
    batchMode: doc.batch_mode,
    batchExecution: doc.batch_execution ?? SETTINGS_DEFAULTS.batchExecution,
    receiptFollowUp: doc.receipt_follow_up ?? SETTINGS_DEFAULTS.receiptFollowUp,
    changeOrderMode: doc.change_order_mode ?? SETTINGS_DEFAULTS.changeOrderMode,
    defaultChannel: doc.default_channel,
    smsEnabled: Boolean(doc.sms_enabled),
    whatsappEnabled: Boolean(doc.whatsapp_enabled),
    updatedBy: doc.updated_by ?? null,
    updatedAt: doc.updated_at ?? null,
  };
}

export async function getSettingsDoc(
  ctx: Ctx,
  orgId: string,
): Promise<any | null> {
  return await oneBy(ctx, "org_settings", "by_org", { org_id: orgId });
}

export async function getSettingsDto(
  ctx: Ctx,
  orgId: string,
): Promise<SettingsDto> {
  return settingsDocToDto(await getSettingsDoc(ctx, orgId));
}

export function settingsArgs(orgId: string, dto: SettingsDto) {
  return {
    org_id: orgId,
    duplicate_mode: dto.duplicateMode,
    duplicate_window_days: dto.duplicateWindowDays,
    auto_propose_enabled: dto.autoProposeEnabled,
    auto_propose_threshold: dto.autoProposeThreshold,
    ask_threshold: dto.askThreshold,
    unmatched_after_hours: dto.unmatchedAfterHours,
    receipt_required_above_cents: dto.receiptRequiredAboveCents,
    margin_deterioration_pct: dto.marginDeteriorationPct,
    quiet_hours_start: dto.quietHoursStart,
    quiet_hours_end: dto.quietHoursEnd,
    reminders_per_day: dto.remindersPerDay,
    notification_kinds: dto.notificationKinds ?? {},
    write_off_mode: dto.writeOffMode,
    write_off_requires_reason: dto.writeOffRequiresReason,
    batch_mode: dto.batchMode,
    batch_execution: dto.batchExecution,
    receipt_follow_up: dto.receiptFollowUp,
    change_order_mode: dto.changeOrderMode,
    default_channel: dto.defaultChannel,
    sms_enabled: dto.smsEnabled,
    whatsapp_enabled: dto.whatsappEnabled,
    updated_by: dto.updatedBy ?? null,
    updated_at: dto.updatedAt ?? nowIso(),
  };
}

export async function ensureSettings(
  ctx: Ctx,
  orgId: string,
  updatedBy: string | null,
): Promise<any> {
  const existing = await getSettingsDoc(ctx, orgId);
  if (existing) return existing;
  const defaults = { ...SETTINGS_DEFAULTS, updatedBy, updatedAt: nowIso() };
  const doc = settingsArgs(orgId, defaults);
  await ctx.db.insert("org_settings", doc);
  return await getSettingsDoc(ctx, orgId);
}

// ---------------------------------------------------------------------------
// Onboarding checklist
// ---------------------------------------------------------------------------

export const ONBOARDING_STEPS = [
  "company",
  "jobber",
  "quickbooks",
  "whatsapp",
  "team",
] as const;

export type OnboardingStep = (typeof ONBOARDING_STEPS)[number];

const STEP_COLUMNS: Record<OnboardingStep, string> = {
  company: "company_status",
  jobber: "jobber_status",
  quickbooks: "quickbooks_status",
  whatsapp: "whatsapp_status",
  team: "team_status",
};

export async function findOnboarding(
  ctx: Ctx,
  orgId: string,
): Promise<any | null> {
  return await oneBy(ctx, "org_onboarding", "by_org", { org_id: orgId });
}

export async function ensureOnboarding(ctx: Ctx, orgId: string): Promise<any> {
  const existing = await findOnboarding(ctx, orgId);
  if (existing) return existing;
  const now = nowIso();
  const doc = {
    org_id: orgId,
    employee_count: null,
    company_status: "pending",
    company_completed_at: null,
    jobber_status: "pending",
    quickbooks_status: "pending",
    whatsapp_status: "pending",
    whatsapp_number: null,
    team_status: "pending",
    completed_at: null,
    created_at: now,
    updated_at: now,
  };
  await ctx.db.insert("org_onboarding", doc);
  return await findOnboarding(ctx, orgId);
}

export async function recomputeOnboardingCompletion(
  ctx: Ctx,
  orgId: string,
): Promise<void> {
  const row = await findOnboarding(ctx, orgId);
  if (!row || row.completed_at) return;
  const resolved = (status: string) =>
    status === "completed" || status === "skipped";
  const done = ONBOARDING_STEPS.every((step) =>
    resolved(row[STEP_COLUMNS[step]]),
  );
  if (!done) return;
  await ctx.db.patch(row._id, { completed_at: nowIso(), updated_at: nowIso() });
}

export async function markOnboardingStepCompleted(
  ctx: Ctx,
  orgId: string,
  step: OnboardingStep,
): Promise<void> {
  const row = await findOnboarding(ctx, orgId);
  if (!row) return;
  const column = STEP_COLUMNS[step];
  if (row[column] !== "completed") {
    const patch: Record<string, unknown> = {
      [column]: "completed",
      updated_at: nowIso(),
    };
    if (step === "company" && !row.company_completed_at) {
      patch.company_completed_at = nowIso();
    }
    await ctx.db.patch(row._id, patch);
  }
  await recomputeOnboardingCompletion(ctx, orgId);
}

export async function markOnboardingStepSkipped(
  ctx: Ctx,
  orgId: string,
  step: OnboardingStep,
): Promise<void> {
  const row = await findOnboarding(ctx, orgId);
  if (!row) return;
  const column = STEP_COLUMNS[step];
  if (row[column] === "pending") {
    await ctx.db.patch(row._id, { [column]: "skipped", updated_at: nowIso() });
  }
  await recomputeOnboardingCompletion(ctx, orgId);
}

export async function onboardingCompleted(
  ctx: Ctx,
  orgId: string,
): Promise<boolean> {
  const row = await findOnboarding(ctx, orgId);
  if (!row) return true;
  return row.completed_at !== null;
}

// ---------------------------------------------------------------------------
// Job cost summaries (port of the Postgres triggers)
// ---------------------------------------------------------------------------

export async function recomputeJobCostSummary(
  ctx: Ctx,
  jobId: string | null,
): Promise<void> {
  if (!jobId) return;
  const job = await getByUuid(ctx, "job", jobId);
  if (!job) return;
  const orgId = job.org_id;

  const [
    org,
    estimateLines,
    changeOrders,
    allocations,
    timeEntries,
    costRows,
    candidates,
  ] = await Promise.all([
    getByUuid(ctx, "org", orgId),
    manyBy(ctx, "estimate_line", "by_job", { job_id: jobId }),
    manyBy(ctx, "change_order", "by_job", { job_id: jobId }),
    manyBy(ctx, "cost_allocation", "by_job", { job_id: jobId }),
    manyBy(ctx, "time_entry", "by_job", { job_id: jobId }),
    byOrg(ctx, "cost_record", orgId),
    byOrg(ctx, "match_candidate", orgId),
  ]);

  const lines = estimateLines.filter((row) => row.org_id === orgId);
  const estMaterial = lines
    .filter((row) => row.line_type === "material")
    .reduce((sum, row) => sum + Number(row.total_cents ?? 0), 0);
  const estLabour = lines
    .filter((row) => row.line_type === "labour")
    .reduce((sum, row) => sum + Number(row.total_cents ?? 0), 0);

  const costById = new Map(costRows.map((row) => [row.id, row]));
  let knownMaterial = 0;
  let knownLabour = 0;

  for (const allocation of allocations) {
    if (allocation.org_id !== orgId) continue;
    const record = costById.get(allocation.cost_record_id);
    if (!record || record.superseded_by_id) continue;
    if (record.status !== "matched") continue;
    if (record.cost_type === "material")
      knownMaterial += Number(allocation.amount_cents);
    else if (record.cost_type === "labour")
      knownLabour += Number(allocation.amount_cents);
  }

  const workerCache = new Map<string, any>();
  for (const entry of timeEntries) {
    if (entry.org_id !== orgId || entry.status !== "matched") continue;
    let worker = null;
    if (entry.worker_id) {
      if (workerCache.has(entry.worker_id))
        worker = workerCache.get(entry.worker_id);
      else {
        worker = await getByUuid(ctx, "worker", entry.worker_id);
        workerCache.set(entry.worker_id, worker);
      }
    }
    const rate =
      entry.loaded_rate_cents ??
      worker?.loaded_rate_cents ??
      org?.loaded_rate_cents ??
      0;
    const amount = Math.round((Number(entry.minutes) * Number(rate)) / 60);
    knownLabour += amount;
  }

  const rankOneByRecord = new Map<string, string>();
  for (const candidate of candidates) {
    if (candidate.rank === 1)
      rankOneByRecord.set(candidate.cost_record_id, candidate.job_id);
  }
  let proposed = 0;
  for (const record of costRows) {
    if (record.status !== "proposed") continue;
    if (rankOneByRecord.get(record.id) === jobId)
      proposed += Number(record.amount_cents);
  }

  const approvedChangeOrders = changeOrders
    .filter((row) => row.org_id === orgId && row.status === "approved")
    .reduce((sum, row) => sum + Number(row.amount_cents ?? 0), 0);

  const estimatedTotal = estMaterial + estLabour + approvedChangeOrders;
  const knownTotal = knownMaterial + knownLabour;
  const variance = estimatedTotal - knownTotal;
  const marginPct =
    estimatedTotal > 0
      ? Math.round(
          ((estimatedTotal - knownTotal) * 100 * 100) / estimatedTotal,
        ) / 100
      : null;
  const reviewStatus =
    proposed > 0
      ? "needs_review"
      : job.status === "completed" && knownTotal > 0
        ? "complete"
        : "in_progress";

  const existing = await oneBy(ctx, "job_cost_summary", "by_job", {
    job_id: jobId,
  });
  const doc = {
    job_id: jobId,
    org_id: orgId,
    estimated_material_cents: estMaterial,
    estimated_labour_cents: estLabour,
    known_material_cents: knownMaterial,
    known_labour_cents: knownLabour,
    proposed_cents: proposed,
    approved_change_order_cents: approvedChangeOrders,
    variance_cents: variance,
    margin_pct: marginPct,
    review_status: reviewStatus,
    computed_at: nowIso(),
  };
  if (existing) await ctx.db.patch(existing._id, doc);
  else await ctx.db.insert("job_cost_summary", doc);
}

export async function recomputeOrgJobSummaries(
  ctx: Ctx,
  orgId: string,
): Promise<void> {
  const jobs = await byOrg(ctx, "job", orgId);
  for (const job of jobs) {
    await recomputeJobCostSummary(ctx, job.id);
  }
}

export async function syncCostRecordAllocation(
  ctx: Ctx,
  costRecordId: string,
  extraJobIds: Array<string | null | undefined> = [],
): Promise<any> {
  const record = await getByUuid(ctx, "cost_record", costRecordId);
  if (!record) return null;
  const allocations = await manyBy(ctx, "cost_allocation", "by_record", {
    cost_record_id: costRecordId,
  });
  const allocated = allocations.reduce(
    (sum, row) => sum + Number(row.amount_cents),
    0,
  );
  if (allocated > Number(record.amount_cents)) {
    fail(
      "bad_request",
      `allocation of ${allocated} exceeds cost record amount ${record.amount_cents} for ${costRecordId}`,
    );
  }
  const status = ["disputed", "ignored", "superseded"].includes(record.status)
    ? record.status
    : allocated === Number(record.amount_cents) &&
        Number(record.amount_cents) > 0
      ? "matched"
      : allocated > 0
        ? "proposed"
        : "unmatched";
  const providerAllocationRemains = allocations.some(
    (row) =>
      row.source === "provider_link" ||
      (row.source == null && row.created_by == null),
  );
  await ctx.db.patch(record._id, {
    allocated_cents: allocated,
    status,
    ...(record.match_method === "provider_link" && !providerAllocationRemains
      ? { match_method: null, confidence: null }
      : {}),
    updated_at: nowIso(),
  });
  const jobIds = new Set<string>(allocations.map((row) => row.job_id));
  for (const jobId of extraJobIds) if (jobId) jobIds.add(jobId);
  for (const jobId of jobIds) await recomputeJobCostSummary(ctx, jobId);
  return await getByUuid(ctx, "cost_record", costRecordId);
}

export interface ProviderAllocation {
  jobId: string;
  amountCents: number;
}

/**
 * Provider links are authoritative. Replacing them must also remove the old
 * provider allocation, otherwise a moved/removed link leaves the record on the
 * previous job (or makes the next allocation exceed the record amount).
 * Legacy rows have no `source`; a null creator identifies the old provider path.
 */
export async function replaceProviderAllocations(
  ctx: Ctx,
  orgId: string,
  costRecordId: string,
  allocations: ProviderAllocation[],
  options: { authoritative?: boolean } = {},
): Promise<void> {
  const existing = await manyBy(ctx, "cost_allocation", "by_record", {
    cost_record_id: costRecordId,
  });
  const affectedJobs = new Set<string>(existing.map((row) => row.job_id));
  for (const row of existing) {
    const legacyProvider = row.source == null && row.created_by == null;
    if (options.authoritative || row.source === "provider_link" || legacyProvider) {
      await ctx.db.delete(row._id);
    }
  }
  for (const allocation of allocations) {
    if (!allocation.jobId || allocation.amountCents <= 0) continue;
    affectedJobs.add(allocation.jobId);
    await ctx.db.insert("cost_allocation", {
      id: newId(),
      org_id: orgId,
      cost_record_id: costRecordId,
      job_id: allocation.jobId,
      amount_cents: allocation.amountCents,
      source: "provider_link",
      created_by: null,
      created_at: nowIso(),
    });
  }
  await syncCostRecordAllocation(ctx, costRecordId, [...affectedJobs]);
}

export async function supersedeCostRecord(
  ctx: Ctx,
  primaryId: string,
  duplicateId: string,
): Promise<void> {
  const primary = await getByUuid(ctx, "cost_record", primaryId);
  if (!primary) fail("not_found", "primary cost record not found");
  if (primary.superseded_by_id) {
    fail(
      "bad_request",
      `cost record ${primaryId} is superseded by ${primary.superseded_by_id} and cannot be primary`,
    );
  }
  const duplicate = await getByUuid(ctx, "cost_record", duplicateId);
  if (!duplicate) fail("not_found", "duplicate cost record not found");

  const [primaryAllocs, duplicateAllocs] = await Promise.all([
    manyBy(ctx, "cost_allocation", "by_record", { cost_record_id: primaryId }),
    manyBy(ctx, "cost_allocation", "by_record", {
      cost_record_id: duplicateId,
    }),
  ]);
  const affectedJobs = new Set<string>();
  for (const alloc of duplicateAllocs) affectedJobs.add(alloc.job_id);

  if (duplicateAllocs.length > 0 && primaryAllocs.length === 0) {
    const existingJobIds = new Set(primaryAllocs.map((row) => row.job_id));
    for (const alloc of duplicateAllocs) {
      if (existingJobIds.has(alloc.job_id)) continue;
      await ctx.db.patch(alloc._id, { cost_record_id: primaryId });
    }
    await syncCostRecordAllocation(ctx, primaryId, []);
    await syncCostRecordAllocation(ctx, duplicateId, []);
  }
  await ctx.db.patch(duplicate._id, {
    superseded_by_id: primaryId,
    status: "superseded",
    updated_at: nowIso(),
  });
  const refreshed = await manyBy(ctx, "cost_allocation", "by_record", {
    cost_record_id: primaryId,
  });
  for (const alloc of refreshed) affectedJobs.add(alloc.job_id);
  for (const jobId of affectedJobs) await recomputeJobCostSummary(ctx, jobId);
}

export async function restoreSupersededCostRecord(
  ctx: Ctx,
  duplicateId: string,
): Promise<void> {
  const duplicate = await getByUuid(ctx, "cost_record", duplicateId);
  if (!duplicate || duplicate.status !== "superseded") return;
  const allocated = Number(duplicate.allocated_cents ?? 0);
  const amount = Number(duplicate.amount_cents ?? 0);
  const status =
    allocated === amount && amount > 0
      ? "matched"
      : allocated > 0
        ? "proposed"
        : "unmatched";
  await ctx.db.patch(duplicate._id, {
    superseded_by_id: null,
    status,
    updated_at: nowIso(),
  });
  const allocations = await manyBy(ctx, "cost_allocation", "by_record", {
    cost_record_id: duplicateId,
  });
  for (const alloc of allocations)
    await recomputeJobCostSummary(ctx, alloc.job_id);
}

export function linkDedupeKey(primaryId: string, duplicateId: string): string {
  return `duplicate:link:${primaryId}:${duplicateId}`;
}

export async function resolveDuplicateAlert(
  ctx: Ctx,
  orgId: string,
  primaryId: string,
  duplicateId: string,
): Promise<void> {
  const keys = [
    linkDedupeKey(primaryId, duplicateId),
    linkDedupeKey(duplicateId, primaryId),
  ];
  for (const key of keys) {
    const alert = await oneBy(ctx, "alert", "by_org_dedupe", {
      org_id: orgId,
      dedupe_key: key,
    });
    if (alert && alert.state !== "resolved") {
      await ctx.db.patch(alert._id, {
        state: "resolved",
        resolved_at: nowIso(),
      });
    }
  }
}

// ---------------------------------------------------------------------------
// Time / date helpers
// ---------------------------------------------------------------------------

export function hoursSince(iso: string, now = Date.now()): number {
  return Math.floor((now - new Date(iso).getTime()) / 3_600_000);
}

export function localTimeHHMM(iso: string, timeZone: string): string {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date(iso));
    const hour = parts.find((part) => part.type === "hour")?.value ?? "00";
    const minute = parts.find((part) => part.type === "minute")?.value ?? "00";
    return `${hour.padStart(2, "0")}:${minute.padStart(2, "0")}`;
  } catch {
    return iso.slice(11, 16);
  }
}

export function daysBetweenDates(a: string, b: string): number {
  const da = new Date(`${a.slice(0, 10)}T00:00:00Z`).getTime();
  const db = new Date(`${b.slice(0, 10)}T00:00:00Z`).getTime();
  return Math.round((da - db) / 86_400_000);
}

export function addDays(date: string, days: number): string {
  const value = new Date(`${date.slice(0, 10)}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}
