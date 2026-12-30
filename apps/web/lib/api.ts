export const API_URL =
  process.env.NEXT_PUBLIC_API_URL ??
  (typeof window === "undefined"
    ? (process.env.API_PROXY_TARGET ?? "http://localhost:3001")
    : window.location.origin);

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (typeof init?.body === "string" && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }

  let response: Response;
  try {
    response = await fetch(`${API_URL}/api${path}`, {
      ...init,
      cache: "no-store",
      credentials: "include",
      headers,
    });
  } catch {
    throw new ApiError(
      "Cannot reach the server. Check your connection and try again.",
      0,
    );
  }

  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      payload && typeof payload.message === "string"
        ? payload.message
        : Array.isArray(payload?.message)
          ? payload.message.join(", ")
          : `Request failed with ${response.status}`;
    throw new ApiError(message, response.status);
  }
  return payload as T;
}

export interface AuthSession {
  sessionId: string;
  user: {
    id: string;
    email: string;
    name: string;
    createdAt?: string;
  };
  activeOrg: {
    id: string;
    name: string;
    role: "owner" | "office" | "bookkeeper" | "technician";
  };
  orgs: { id: string; name: string; role: string }[];
  onboardingCompleted: boolean;
  expiresAt: string;
  lastSeenAt: string;
}

export type OnboardingStepId =
  "company" | "jobber" | "quickbooks" | "whatsapp" | "team";
export type OnboardingStepStatus = "pending" | "completed" | "skipped";

export interface ApiOnboardingState {
  orgId: string;
  companyName: string;
  employeeCount: number | null;
  steps: Record<OnboardingStepId, OnboardingStepStatus>;
  providers: {
    jobber: {
      configured: boolean;
      connected: boolean;
      displayName: string | null;
    };
    quickbooks: {
      configured: boolean;
      connected: boolean;
      displayName: string | null;
    };
    whatsapp: { configured: boolean; phoneNumber: string | null };
  };
  workerCount: number;
  completed: boolean;
  completedAt: string | null;
}

export function getAuthSession(): Promise<AuthSession> {
  return request<AuthSession>("/auth/session");
}

export function login(email: string, password: string): Promise<AuthSession> {
  return request<AuthSession>("/auth/login", {
    method: "POST",
    body: JSON.stringify({ email, password }),
  });
}

export function signup(input: {
  name: string;
  email: string;
  password: string;
}): Promise<AuthSession> {
  return request<AuthSession>("/auth/signup", {
    method: "POST",
    body: JSON.stringify({ ...input, companyName: input.name }),
  });
}

export function logout(): Promise<void> {
  return request<void>("/auth/logout", { method: "POST" });
}

export function getOnboarding(): Promise<ApiOnboardingState> {
  return request<ApiOnboardingState>("/onboarding");
}

export function saveOnboardingCompany(input: {
  companyName?: string;
  employeeCount?: number | null;
}): Promise<ApiOnboardingState> {
  return request<ApiOnboardingState>("/onboarding/company", {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export function skipOnboardingStep(
  step: OnboardingStepId,
): Promise<ApiOnboardingState> {
  return request<ApiOnboardingState>(`/onboarding/steps/${step}/skip`, {
    method: "POST",
  });
}

export function connectOnboardingWhatsApp(
  phoneNumber: string,
): Promise<ApiOnboardingState> {
  return request<ApiOnboardingState>("/onboarding/steps/whatsapp/connect", {
    method: "POST",
    body: JSON.stringify({ phoneNumber }),
  });
}

export function completeOnboarding(): Promise<ApiOnboardingState> {
  return request<ApiOnboardingState>("/onboarding/complete", {
    method: "POST",
  });
}

/* ── Settings ─────────────────────────────────────────────── */

export type ApiBatchMode = "manual" | "auto_on_close";
export type ApiBatchExecution = "auto" | "live" | "dry_run";
export type ApiReceiptFollowUp = "nudge_sender" | "alert_only";
export type ApiChangeOrderMode = "manual" | "auto_draft" | "off";

export interface ApiOrgSettings {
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
  batchMode: ApiBatchMode;
  batchExecution: ApiBatchExecution;
  receiptFollowUp: ApiReceiptFollowUp;
  changeOrderMode: ApiChangeOrderMode;
  defaultChannel: "sms" | "whatsapp";
  smsEnabled: boolean;
  whatsappEnabled: boolean;
  updatedBy: string | null;
  updatedAt: string | null;
}

export function getSettings(): Promise<ApiOrgSettings> {
  return request<ApiOrgSettings>("/settings");
}

export function updateSettings(
  patch: Partial<ApiOrgSettings>,
): Promise<ApiOrgSettings> {
  return request<ApiOrgSettings>("/settings", {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

/* ── Today ────────────────────────────────────────────────── */

export type ApiReviewSource = "sms" | "whatsapp" | "qbo" | "jobber" | "voice";

export interface ApiReviewCandidate {
  jobId: string;
  label: string;
  reference: string | null;
  jobNumber: string | null;
  customer: string | null;
  rank: number;
  score: number;
  confidence: "strong" | "medium" | "weak";
  reasons: string[];
  counter?: string;
}

export interface ApiReviewItem {
  kind: "cost_record" | "time_entry";
  id: string;
  status: "needs_you" | "waiting_worker" | "duplicate";
  source: ApiReviewSource;
  costType: string;
  amountCents: number;
  currency: string;
  incurredOn: string;
  vendor: string;
  description: string | null;
  sourceExternalId: string | null;
  confidence: number | null;
  createdAt: string;
  reason: string;
  candidates: ApiReviewCandidate[];
  attachments: { id: string; contentType: string; sizeBytes: number }[];
  sender: {
    workerId: string;
    name: string;
    channel: "sms" | "whatsapp";
    at: string;
  } | null;
  message: string | null;
  media: { url: string; contentType: string }[];
  waitingOn: {
    workerId: string;
    workerName: string;
    channel: "sms" | "whatsapp";
    askedAt: string;
    expiresAt: string;
    question: string;
  } | null;
  duplicateOf: {
    costRecordId: string;
    reference: string | null;
    vendor: string;
    amountCents: number;
    incurredOn: string;
    jobId: string | null;
    jobLabel: string | null;
  } | null;
}

export interface ApiAlert {
  id: string;
  type:
    | "unmatched_expense"
    | "missing_receipt"
    | "margin_deterioration"
    | "unbilled_extra"
    | "duplicate";
  severity: "low" | "medium" | "high";
  state: string;
  title: string;
  detail: { summary: string; evidence: string[]; action: string };
  jobId: string | null;
  costRecordId: string | null;
  jobLabel: string | null;
  jobNumber: string | null;
  reference: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
}

export interface ApiTodayVisit {
  id: string;
  jobId: string;
  jobReference: string;
  jobLabel: string;
  startAt: string;
  endAt: string | null;
  status: string | null;
  captures: number;
  crew: { workerId: string; name: string; minutes: number }[];
  startLabel: string;
  durationLabel: string | null;
}

export interface ApiTodayOnSite {
  workerId: string;
  name: string;
  initials: string;
  jobId: string;
  jobLabel: string;
  jobReference: string;
  since: string;
  minutes: number;
}

export interface ApiTodayChangeOrder {
  id: string;
  jobId: string;
  number: string | null;
  description: string | null;
  amountCents: number;
  status: string;
  createdAt: string;
  approvedAt: string | null;
}

export interface ApiTodayWrittenOff {
  id: string;
  vendor: string | null;
  amountCents: number;
  incurredOn: string;
  reason: string | null;
  at: string;
}

export interface ApiTodayReceiptChase {
  id: string;
  alertId: string;
  vendor: string;
  amountCents: number;
  reason: string;
  jobId: string | null;
  jobLabel: string;
  jobReference: string | null;
  waitingOn: {
    workerId: string | null;
    workerName: string;
    channel: string;
    askedAt: string;
    expiresAt: string;
    question: string;
  } | null;
}

export interface ApiTodayFloor {
  asOf: string;
  dayLabel: string;
  timezone: string;
  jobs: JobListRow[];
  workers: ApiWorker[];
  onSite: ApiTodayOnSite[];
  visits: ApiTodayVisit[];
  alerts: ApiAlert[];
  review: {
    count: number;
    totalCents: number;
    items: ApiReviewItem[];
  };
  eligible: ApiWriteBackEligible;
  settings: ApiOrgSettings;
  feeds: ApiConnectionHealth[];
  lastBatch: ApiWriteBackBatchSummary | null;
  changeOrders: ApiTodayChangeOrder[];
  writtenOffToday: ApiTodayWrittenOff[];
  receiptChase: ApiTodayReceiptChase[];
}

export function getTodayFloor(): Promise<ApiTodayFloor> {
  return request<ApiTodayFloor>("/today/floor");
}

export function getReview(limit = 200): Promise<{ items: ApiReviewItem[] }> {
  return request<{ items: ApiReviewItem[] }>(`/review?limit=${limit}`);
}

export interface ApiMatchedItem {
  id: string;
  vendor: string | null;
  amountCents: number;
  source: string | null;
  incurredOn: string;
  updatedAt: string;
  jobId: string;
  jobLabel: string | null;
  jobNumber: string | null;
  reference: string | null;
}

export function getMatched(limit = 200): Promise<{ items: ApiMatchedItem[] }> {
  return request<{ items: ApiMatchedItem[] }>(`/matched?limit=${limit}`);
}

export function allocateCostRecord(
  costRecordId: string,
  allocations: { jobId: string; amountCents?: number }[],
  note?: string,
): Promise<unknown> {
  return request<unknown>(
    `/cost-records/${encodeURIComponent(costRecordId)}/allocate`,
    {
      method: "POST",
      body: JSON.stringify({ allocations, note }),
    },
  );
}

export function dismissCostRecord(
  costRecordId: string,
  reason?: string,
): Promise<unknown> {
  return request<unknown>(
    `/cost-records/${encodeURIComponent(costRecordId)}/dismiss`,
    {
      method: "POST",
      body: JSON.stringify(reason ? { reason } : {}),
    },
  );
}

export function correctCostRecord(
  costRecordId: string,
  patch: { vendor?: string; amountCents?: number; incurredOn?: string },
): Promise<unknown> {
  return request<unknown>(`/cost-records/${encodeURIComponent(costRecordId)}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export function confirmDuplicateCostRecord(
  costRecordId: string,
): Promise<unknown> {
  return request<unknown>(
    `/cost-records/${encodeURIComponent(costRecordId)}/duplicate/confirm`,
    { method: "POST" },
  );
}

export function rejectDuplicateCostRecord(
  costRecordId: string,
  body: { jobId?: string | null; amountCents?: number } = {},
): Promise<unknown> {
  return request<unknown>(
    `/cost-records/${encodeURIComponent(costRecordId)}/duplicate/reject`,
    {
      method: "POST",
      body: JSON.stringify(body),
    },
  );
}

export function allocateTimeEntry(
  timeEntryId: string,
  jobId: string,
): Promise<unknown> {
  return request<unknown>(
    `/time-entries/${encodeURIComponent(timeEntryId)}/allocate`,
    {
      method: "POST",
      body: JSON.stringify({ jobId }),
    },
  );
}

export function dismissTimeEntry(
  timeEntryId: string,
  reason?: string,
): Promise<unknown> {
  return request<unknown>(
    `/time-entries/${encodeURIComponent(timeEntryId)}/dismiss`,
    {
      method: "POST",
      body: JSON.stringify(reason ? { reason } : {}),
    },
  );
}

export function getAlerts(state = "open"): Promise<ApiAlert[]> {
  return request<ApiAlert[]>(`/alerts?state=${encodeURIComponent(state)}`);
}

export function createChangeOrder(input: {
  jobId: string;
  amountCents: number;
  description?: string;
}): Promise<ApiTodayChangeOrder & { existing: boolean }> {
  return request<ApiTodayChangeOrder & { existing: boolean }>("/change-orders", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function nudgeCostRecord(costRecordId: string): Promise<unknown> {
  return request<unknown>(
    `/cost-records/${encodeURIComponent(costRecordId)}/nudge`,
    { method: "POST" },
  );
}

export function writeOffCostRecord(
  costRecordId: string,
  reason?: string,
): Promise<unknown> {
  return request<unknown>(
    `/cost-records/${encodeURIComponent(costRecordId)}/write-off`,
    {
      method: "POST",
      body: JSON.stringify(reason ? { reason } : {}),
    },
  );
}

export function waiveReceipt(
  costRecordId: string,
  reason?: string,
): Promise<unknown> {
  return request<unknown>(
    `/cost-records/${encodeURIComponent(costRecordId)}/waive-receipt`,
    {
      method: "POST",
      body: JSON.stringify(reason ? { reason } : {}),
    },
  );
}

export function writeOffTimeEntry(
  timeEntryId: string,
  reason?: string,
): Promise<unknown> {
  return request<unknown>(
    `/time-entries/${encodeURIComponent(timeEntryId)}/write-off`,
    {
      method: "POST",
      body: JSON.stringify(reason ? { reason } : {}),
    },
  );
}

/* ── QuickBooks write-back ────────────────────────────────── */

export interface ApiWriteBackBatchItem {
  writeBackId: string;
  costRecordId: string;
  costRecordStatus?: string | null;
  writeBackStatus: string;
  outboxStatus: string;
  externalId: string | null;
  amountCents: number | null;
  vendor: string | null;
  incurredOn: string | null;
  lastError: string | null;
  attempts: number;
}

export interface ApiWriteBackBatchSummary {
  batchId: string;
  trigger: string | null;
  status: string;
  entries: number;
  pending: number;
  approved: number;
  sent: number;
  succeeded: number;
  failed: number;
  needsManual: number;
  totalCents: number;
  succeededCents: number;
  quickBooksIds: string[];
  createdAt: string | null;
  items: ApiWriteBackBatchItem[];
}

export interface ApiWriteBackEligibleItem {
  costRecordId: string;
  jobId: string | null;
  jobLabel: string | null;
  jobNumber: string | null;
  jobReference: string | null;
  allocations: { jobId: string | null; amountCents: number }[];
  amountCents: number;
  allocatedCents: number;
  vendor: string | null;
  incurredOn: string | null;
  source: string;
  channel: "qbo" | "whatsapp";
}

export interface ApiWriteBackEligible {
  items: ApiWriteBackEligibleItem[];
  count: number;
  totalCents: number;
}

export function getWriteBackEligible(): Promise<ApiWriteBackEligible> {
  return request<ApiWriteBackEligible>("/write-back/eligible");
}

export function recallWriteBackBatch(
  batchId: string,
): Promise<{ batchId: string; recalled: number; mode: "dry_run" }> {
  return request<{ batchId: string; recalled: number; mode: "dry_run" }>(
    `/write-back/batches/${encodeURIComponent(batchId)}/recall`,
    { method: "POST" },
  );
}

export interface ApiWriteBackBatchResult {
  batchId: string | null;
  trigger: string;
  mode: "live" | "dry_run";
  approved: number;
  skipped: number;
  capability: {
    live: boolean;
    writeExpenses: boolean;
    attachReceipts: boolean;
  };
  batch: ApiWriteBackBatchSummary | null;
}

export function createWriteBackBatch(input?: {
  jobId?: string;
  costRecordIds?: string[];
}): Promise<ApiWriteBackBatchResult> {
  return request<ApiWriteBackBatchResult>("/write-back/batches", {
    method: "POST",
    body: JSON.stringify(input ?? {}),
  });
}

export function authorizeJobber(
  returnTo = "/onboarding?step=jobber",
): Promise<{ url: string }> {
  return request<{ url: string }>("/connections/jobber/authorize", {
    method: "POST",
    body: JSON.stringify({ returnTo }),
  });
}

export function authorizeQuickBooks(
  returnTo = "/onboarding?step=quickbooks",
): Promise<{ url: string }> {
  return request<{ url: string }>("/connections/quickbooks/authorize", {
    method: "POST",
    body: JSON.stringify({ returnTo }),
  });
}

export interface ApiConnectionProbe {
  label: string;
  result: string;
  ok: boolean;
}

export interface ApiConnectionHealth {
  id: "jobber" | "qbo" | "sms" | "whatsapp";
  name: string;
  role: string;
  permission: string;
  status: string;
  configured: boolean;
  connectionId: string | null;
  lastSyncAt: string | null;
  probes: ApiConnectionProbe[];
}

export function getConnectionsHealth(): Promise<ApiConnectionHealth[]> {
  return request<ApiConnectionHealth[]>("/connections/health");
}

export function revokeConnection(connectionId: string): Promise<void> {
  return request<void>(`/connections/${encodeURIComponent(connectionId)}`, {
    method: "DELETE",
  });
}

/* ── Workers ──────────────────────────────────────────────── */

export type WorkerChannel = "sms" | "whatsapp";
export type WorkerStatus = "connected" | "invited" | "opted_out";

export interface ApiWorker {
  id: string;
  name: string;
  initials: string;
  role: string;
  channel: WorkerChannel;
  phone: string | null;
  status: WorkerStatus;
  statusLabel: string;
  active: boolean;
  firstCaptureAt: string | null;
  todayCaptures: number;
  threadId: string | null;
  lastCapture: { at: string; summary: string } | null;
  onJob: {
    jobId: string;
    label: string;
    reference: string | null;
    since: string;
    minutes: number;
  } | null;
  openQuestion: { text: string; askedAt: string } | null;
  reminderNote: string | null;
}

export interface ApiWorkerInvite {
  id: string;
  workerId: string;
  channel: WorkerChannel;
  delivery: "sent" | "logged" | "failed";
  fallbackReason:
    "whatsapp_window_closed" | "whatsapp_disabled" | "sms_disabled" | null;
  body: string;
  at: string;
  error: string | null;
}

export interface ApiInviteWorkerResult {
  worker: {
    id: string;
    name: string;
    phone: string;
    channel: WorkerChannel;
    status: "invited";
  };
  invite: ApiWorkerInvite | null;
  inviteError: string | null;
}

export function listWorkers(): Promise<ApiWorker[]> {
  return request<ApiWorker[]>("/workers");
}

export function inviteWorker(input: {
  name: string;
  phone: string;
  channel: WorkerChannel;
}): Promise<ApiInviteWorkerResult> {
  return request<ApiInviteWorkerResult>("/workers", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function resendWorkerInvite(
  workerId: string,
  channel?: WorkerChannel,
): Promise<ApiWorkerInvite> {
  return request<ApiWorkerInvite>(
    `/workers/${encodeURIComponent(workerId)}/invite`,
    {
      method: "POST",
      body: JSON.stringify(channel ? { channel } : {}),
    },
  );
}

/* ── Jobs ─────────────────────────────────────────────────── */

export interface JobListRow {
  id: string;
  job_number: string | null;
  title: string | null;
  display_name: string | null;
  reference: string | null;
  label: string;
  status: string;
  raw_status: string | null;
  source_provider: string;
  source_external_id: string;
  synced_at: string;
  schedulePct: number;
  customer: string | null;
  address: string | null;
  start_at: string | null;
  end_at: string | null;
  completed_at: string | null;
  quoted_total_cents: number | null;
  estimated_material_cents: number | null;
  estimated_labour_cents: number | null;
  known_material_cents: number | null;
  known_labour_cents: number | null;
  proposed_cents: number | null;
  variance_cents: number | null;
  margin_pct: number | null;
  review_status: string | null;
}

export interface JobListResponse {
  items: JobListRow[];
  limit: number;
  offset: number;
}

export interface JobDetailRow extends JobListRow {
  line1: string | null;
  city: string | null;
  region: string | null;
  approved_change_order_cents: number | null;
  property_id: string | null;
  customer_id: string | null;
}

export interface JobDetailResponse {
  job: JobDetailRow;
  costLines: {
    cost_type: string;
    amount_cents: number;
    currency: string;
    incurred_on: string;
    status: string;
  }[];
  timeEntries: {
    id: string;
    work_date: string;
    minutes: number;
    bill_rate_cents: number | null;
    loaded_rate_cents: number | null;
    status: string;
    worker: string | null;
  }[];
  allocations: {
    id: string;
    amount_cents: number;
    cost_record_id: string;
    source: string;
    status: string;
    vendor_name_raw: string | null;
    description: string | null;
    incurred_on: string;
    source_external_id: string | null;
    has_receipt: boolean;
  }[];
  visits: {
    id: string;
    start_at: string | null;
    end_at: string | null;
    status: string | null;
    crew: {
      workerId: string;
      name: string;
      minutes: number;
      since: string | null;
    }[];
  }[];
  estimateLines: {
    id: string;
    line_type: string;
    description: string | null;
    quantity: string | null;
    unit: string | null;
    unit_cost_cents: number | null;
    unit_price_cents: number | null;
    total_cents: number;
    category: string | null;
  }[];
  crewOnSite: {
    workerId: string;
    name: string;
    minutes: number;
    since: string | null;
  }[];
  schedule: { visitCount: number; visitsNote: string; schedulePct: number };
}

export interface CreateJobInput {
  name: string;
  customerName: string;
  reference?: string | null;
  status?: string;
  startAt?: string | null;
  endAt?: string | null;
  quotedTotalCents: number;
  materialBudgetCents?: number | null;
  labourBudgetCents?: number | null;
  address?: {
    line1?: string | null;
    line2?: string | null;
    city?: string | null;
    region?: string | null;
    postalCode?: string | null;
    country?: string | null;
  } | null;
}

export interface OwnerFlagDto {
  id: string;
  jobId: string;
  text: string;
  at: string;
  author: string | null;
}

export interface ConnectionRow {
  id: string;
  provider: string;
  external_account_id: string;
  display_name: string | null;
  status: string;
  scopes: string[];
  capabilities?: Record<string, unknown>;
  last_synced_at: string | null;
}

export interface JobImportStats {
  fetched: number;
  created: number;
  updated: number;
  skipped: number;
  pages: number;
  cost: number;
}

export function listJobs(
  params: {
    q?: string;
    status?: string;
    review?: string;
    limit?: number;
    offset?: number;
  } = {},
): Promise<JobListResponse> {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== "") search.set(key, String(value));
  }
  const query = search.toString();
  return request<JobListResponse>(`/jobs${query ? `?${query}` : ""}`);
}

export function getJob(jobId: string): Promise<JobDetailResponse> {
  return request<JobDetailResponse>(`/jobs/${encodeURIComponent(jobId)}`);
}

export function createJob(input: CreateJobInput): Promise<JobDetailResponse> {
  return request<JobDetailResponse>("/jobs", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function listOwnerFlags(): Promise<OwnerFlagDto[]> {
  return request<OwnerFlagDto[]>("/jobs/owner-flags");
}

export function addOwnerFlag(
  jobId: string,
  text: string,
): Promise<OwnerFlagDto> {
  return request<OwnerFlagDto>(`/jobs/${encodeURIComponent(jobId)}/flags`, {
    method: "POST",
    body: JSON.stringify({ text }),
  });
}

export function syncConnection(connectionId: string): Promise<unknown> {
  return request<unknown>(
    `/connections/${encodeURIComponent(connectionId)}/sync`,
    { method: "POST" },
  );
}

/* ── Month export ─────────────────────────────────────────── */

export interface ApiMonthExportCost {
  id: string;
  incurredOn: string;
  amountCents: number;
  allocatedCents: number;
  vendor: string | null;
  description: string | null;
  status: string;
  source: string | null;
  sourceProvider: string | null;
  sourceExternalId: string | null;
  jobId: string | null;
  jobLabel: string | null;
  jobNumber: string | null;
  reference: string | null;
  writeBackStatus: string | null;
  quickBooksId: string | null;
  reason: string | null;
}

export interface ApiMonthExportWrittenOff {
  id: string;
  incurredOn: string;
  amountCents: number;
  vendor: string | null;
  description: string | null;
  reason: string | null;
}

export interface ApiMonthExportClosedJob {
  id: string;
  jobNumber: string | null;
  reference: string | null;
  label: string;
  status: string;
  completedOn: string | null;
  budgetCents: number;
  knownCents: number;
  varianceCents: number;
  marginPct: number | null;
}

export interface ApiMonthExportBatch {
  batchId: string;
  trigger: string | null;
  createdAt: string;
  entries: number;
  succeeded: number;
  needsAttention: number;
  totalCents: number;
  succeededCents: number;
  quickBooksIds: string[];
}

export interface ApiMonthExport {
  month: string;
  period: { start: string; end: string };
  generatedAt: string;
  summary: {
    costRecords: number;
    allocatedCents: number;
    writtenOff: number;
    writtenOffCents: number;
    closedJobs: number;
    batches: number;
    succeededCents: number;
    missingBatches: boolean;
  };
  costs: ApiMonthExportCost[];
  writtenOff: ApiMonthExportWrittenOff[];
  closedJobs: ApiMonthExportClosedJob[];
  batches: ApiMonthExportBatch[];
}

export function getMonthExport(month?: string): Promise<ApiMonthExport> {
  const query = month ? `?month=${encodeURIComponent(month)}` : "";
  return request<ApiMonthExport>(`/exports/month${query}`);
}

export async function downloadMonthExport(month?: string): Promise<Blob> {
  const query = new URLSearchParams({ format: "csv" });
  if (month) query.set("month", month);
  const response = await fetch(`${API_URL}/api/exports/month?${query}`, {
    credentials: "include",
    cache: "no-store",
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    throw new ApiError(
      payload?.message ?? `Export failed with ${response.status}`,
      response.status,
    );
  }
  return await response.blob();
}

export function getCurrentJobberConnection(): Promise<ConnectionRow | null> {
  return request<ConnectionRow | null>("/connections/current");
}

export function syncJobberJobs(
  connectionId: string,
  mode: "backfill" | "incremental" = "backfill",
): Promise<JobImportStats> {
  return request<JobImportStats>(
    `/connections/${encodeURIComponent(connectionId)}/sync/jobs?mode=${mode}`,
    { method: "POST" },
  );
}

/* ── Chats ────────────────────────────────────────────────── */

export interface ApiThreadCost {
  costRecordId: string;
  amountCents: number;
  vendor: string | null;
  incurredOn: string;
  status: string;
  jobId: string | null;
  jobLabel: string | null;
  jobNumber: string | null;
  attachmentId: string | null;
}

export interface ApiThreadMessage {
  id: string;
  from: "worker" | "office";
  at: string;
  text: string | null;
  media: { url: string; contentType: string }[];
  cost: ApiThreadCost | null;
}

export interface ApiThread {
  id: string;
  workerId: string | null;
  name: string;
  sub: string;
  channel: "sms" | "whatsapp" | "unknown";
  nextChannel: "sms" | "whatsapp";
  status: "done" | "waiting" | "needs_reply" | "quarantine";
  lastAt: string;
  preview: string;
  amountCents: number | null;
  jobLabel: string | null;
  whatsappWindowOpen: boolean;
  whatsappWindowExpiresAt: string | null;
  windowNote: string;
  messages: ApiThreadMessage[];
}

export interface ThreadSendResult {
  id: string;
  workerId: string;
  channel: "sms" | "whatsapp";
  requestedChannel: "sms" | "whatsapp";
  fallbackReason:
    "whatsapp_window_closed" | "whatsapp_disabled" | "sms_disabled" | null;
  whatsappWindowOpen: boolean;
  whatsappWindowExpiresAt: string | null;
  delivery: "sent" | "logged" | "failed";
  body: string;
  at: string;
  error: string | null;
}

export function listThreads(): Promise<ApiThread[]> {
  return request<ApiThread[]>("/threads");
}

export function getThread(threadId: string): Promise<ApiThread> {
  return request<ApiThread>(`/threads/${encodeURIComponent(threadId)}`);
}

export function sendThreadMessage(
  threadId: string,
  input: { text: string; template?: string },
): Promise<ThreadSendResult> {
  return request<ThreadSendResult>(
    `/threads/${encodeURIComponent(threadId)}/messages`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
}

export interface LandingLeadInput {
  name: string;
  email: string;
  company?: string;
  phone?: string;
  trade?: string;
  message?: string;
  source?: string;
  landingPath?: string;
  referrer?: string;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
  utmContent?: string;
  utmTerm?: string;
  consentMarketing?: boolean;
}

export interface LandingLeadResult {
  id: string;
  created: boolean;
  status: string;
}

export function submitLandingLead(
  input: LandingLeadInput,
): Promise<LandingLeadResult> {
  return request<LandingLeadResult>("/leads", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/* ── Team invites ─────────────────────────────────────────── */

export type ApiMemberRole = "owner" | "office" | "bookkeeper" | "technician";

export interface ApiMembershipInvite {
  id: string;
  orgId: string;
  email: string;
  role: ApiMemberRole;
  status: "pending" | "accepted" | "revoked" | "expired";
  invitedBy: string | null;
  expiresAt: string;
  acceptedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ApiCreatedInvite {
  invite: ApiMembershipInvite;
  acceptUrl: string;
  expiresAt: string;
}

export function acceptInvite(input: {
  token: string;
  name?: string;
  password: string;
}): Promise<AuthSession> {
  return request<AuthSession>("/auth/accept-invite", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function requestPasswordReset(email: string): Promise<{ message: string }> {
  return request<{ message: string }>("/auth/forgot-password", {
    method: "POST",
    body: JSON.stringify({ email }),
  });
}

export function resetPassword(
  token: string,
  password: string,
): Promise<{ message: string }> {
  return request<{ message: string }>("/auth/reset-password", {
    method: "POST",
    body: JSON.stringify({ token, password }),
  });
}

export function listTeamInvites(): Promise<ApiMembershipInvite[]> {
  return request<ApiMembershipInvite[]>("/team/invites");
}

export function createTeamInvite(input: {
  email: string;
  role: ApiMemberRole;
}): Promise<ApiCreatedInvite> {
  return request<ApiCreatedInvite>("/team/invites", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function revokeTeamInvite(id: string): Promise<{ id: string; status: string }> {
  return request<{ id: string; status: string }>(`/team/invites/${id}`, {
    method: "DELETE",
  });
}

/* ── Close periods ────────────────────────────────────────── */

export interface ApiClosePeriod {
  id: string;
  org_id: string;
  period_type: "day" | "month";
  period_key: string;
  status: "closed" | "reopened";
  totals: Record<string, unknown> | null;
  job_ids: string[];
  batch_id: string | null;
  change_order_ids: string[];
  closed_by: string | null;
  closed_at: string;
  reopened_by: string | null;
  reopened_at: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export function getClosePeriod(
  periodType: "day" | "month",
  periodKey: string,
): Promise<ApiClosePeriod | null> {
  return request<ApiClosePeriod | null>(
    `/close-periods/one?type=${encodeURIComponent(periodType)}&key=${encodeURIComponent(periodKey)}`,
  );
}

export function closePeriod(input: {
  periodType: "day" | "month";
  periodKey: string;
  totals?: Record<string, unknown>;
  jobIds?: string[];
  batchId?: string | null;
  changeOrderIds?: string[];
  notes?: string;
}): Promise<ApiClosePeriod> {
  return request<ApiClosePeriod>("/close-periods", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function reopenClosePeriod(
  periodType: "day" | "month",
  periodKey: string,
  notes?: string,
): Promise<ApiClosePeriod> {
  return request<ApiClosePeriod>("/close-periods/reopen", {
    method: "POST",
    body: JSON.stringify({ periodType, periodKey, notes }),
  });
}

/* ── Billing / privacy / exports ──────────────────────────── */

export interface ApiBillingLimit {
  feature: string;
  unit: string;
  limit: number | null;
  used: number;
}

export interface ApiBillingSnapshot {
  org: { id: string; name: string; plan: string };
  customer: Record<string, unknown> | null;
  subscription: Record<string, unknown> | null;
  limits: ApiBillingLimit[];
  usage: { feature: string; quantity: number }[];
  invoices: Record<string, unknown>[];
}

export function getBilling(): Promise<ApiBillingSnapshot> {
  return request<ApiBillingSnapshot>("/billing");
}

export function recordUsage(input: {
  feature: string;
  quantity: number;
  unit: string;
  source?: string;
}): Promise<{ id: string }> {
  return request<{ id: string }>("/billing/usage", {
    method: "POST",
    body: JSON.stringify({ source: "app", ...input }),
  });
}

export function listExports(): Promise<{ items: Record<string, unknown>[] }> {
  return request<{ items: Record<string, unknown>[] }>("/exports");
}

export function listNotificationDeliveries(): Promise<Record<string, unknown>[]> {
  return request<Record<string, unknown>[]>("/notifications/deliveries");
}

/* ── Platform admin leads ─────────────────────────────────── */

export interface ApiAdminLead {
  id: string;
  name: string;
  email: string;
  company: string | null;
  phone: string | null;
  trade: string | null;
  message: string | null;
  source: string;
  landingPath: string | null;
  referrer: string | null;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  utmContent: string | null;
  utmTerm: string | null;
  consentMarketing: boolean;
  consentAt: string | null;
  status: string;
  adminNotes: string | null;
  ownerUserId: string | null;
  lastContactedAt: string | null;
  convertedOrgId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ApiAdminLeadList {
  items: ApiAdminLead[];
  counts: Record<string, number>;
  total: number;
}

export interface ApiAdminLeadDetail {
  lead: ApiAdminLead;
  events: {
    id: string;
    type: string;
    actor_type: string;
    actor_id: string | null;
    detail: Record<string, unknown> | null;
    created_at: string;
  }[];
}

async function adminRequest<T>(
  token: string,
  path: string,
  init?: RequestInit,
): Promise<T> {
  const headers = new Headers(init?.headers);
  headers.set("x-admin-token", token);
  if (typeof init?.body === "string") headers.set("content-type", "application/json");
  const response = await fetch(`${API_URL}/api/admin/leads${path}`, {
    ...init,
    cache: "no-store",
    headers,
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      payload && typeof payload.message === "string"
        ? payload.message
        : `Request failed with ${response.status}`;
    throw new ApiError(message, response.status);
  }
  return payload as T;
}

export function adminLeads(
  token: string,
  params: { q?: string; status?: string } = {},
): Promise<ApiAdminLeadList> {
  const query = new URLSearchParams();
  if (params.q) query.set("q", params.q);
  if (params.status) query.set("status", params.status);
  const suffix = query.toString() ? `?${query}` : "";
  return adminRequest<ApiAdminLeadList>(token, suffix);
}

export function adminLead(
  token: string,
  id: string,
): Promise<ApiAdminLeadDetail | null> {
  return adminRequest<ApiAdminLeadDetail | null>(token, `/${id}`);
}

export function updateAdminLead(
  token: string,
  id: string,
  patch: { status?: string; adminNotes?: string | null },
): Promise<ApiAdminLead> {
  return adminRequest<ApiAdminLead>(token, `/${id}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export function addAdminLeadNote(
  token: string,
  id: string,
  note: string,
): Promise<{ id: string; note: string; createdAt: string }> {
  return adminRequest(token, `/${id}/notes`, {
    method: "POST",
    body: JSON.stringify({ note }),
  });
}
