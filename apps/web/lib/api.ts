import type {
  AlertDto,
  ConnectionHealthDto,
  JobDetailResponse,
  JobListRow,
  MatchedCostDto,
  OwnerFlagDto,
  ReviewItemDto,
  ThreadDto,
  WorkerDto,
} from './api-types'

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001'

/** Kept for mock/design-review fixtures; API requests use the session cookie. */
export const DEMO_ORG_ID = 'f1a2b3c4-0000-4000-8000-000000000001'

export const UNAUTHORIZED_EVENT = 'fynance:unauthorized'

export type DataSource = 'mock' | 'api'

/** `NEXT_PUBLIC_DATA_SOURCE=mock` keeps design reviews independent of the API. */
export const DATA_SOURCE: DataSource =
  process.env.NEXT_PUBLIC_DATA_SOURCE === 'mock' ? 'mock' : 'api'

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers)
  if (typeof init?.body === 'string' && !headers.has('content-type')) {
    headers.set('content-type', 'application/json')
  }

  let response: Response
  try {
    response = await fetch(`${API_URL}/api${path}`, {
      ...init,
      cache: 'no-store',
      credentials: 'include',
      headers,
    })
  } catch {
    throw new ApiError(`Cannot reach the API at ${API_URL}. Is it running?`, 0)
  }

  const payload = await response.json().catch(() => null)
  if (!response.ok) {
    if (
      response.status === 401 &&
      path !== '/auth/login' &&
      path !== '/auth/signup' &&
      path !== '/auth/logout' &&
      typeof window !== 'undefined'
    ) {
      window.dispatchEvent(new Event(UNAUTHORIZED_EVENT))
    }
    const message =
      payload && typeof payload.message === 'string'
        ? payload.message
        : Array.isArray(payload?.message)
          ? payload.message.join(', ')
          : `Request failed with ${response.status}`
    throw new ApiError(message, response.status)
  }
  return payload as T
}

/* ── Auth and orgs ─────────────────────────────────────────────────────── */

export type MemberRole = 'owner' | 'office' | 'bookkeeper' | 'technician'

export interface AuthUser {
  id: string
  email: string
  name: string
}

export interface AuthOrg {
  id: string
  name: string
  role: MemberRole
}

export interface AuthSession {
  sessionId: string
  user: AuthUser
  activeOrg: AuthOrg
  orgs: AuthOrg[]
  onboardingCompleted: boolean
  expiresAt: string
  lastSeenAt: string
}

export interface SignupInput {
  name: string
  email: string
  password: string
  companyName: string
}

export function login(email: string, password: string): Promise<AuthSession> {
  return request<AuthSession>('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  })
}

export function signup(input: SignupInput): Promise<AuthSession> {
  return request<AuthSession>('/auth/signup', {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

export function logout(): Promise<void> {
  return request<void>('/auth/logout', { method: 'POST' })
}

export function getAuthSession(): Promise<AuthSession> {
  return request<AuthSession>('/auth/session')
}

export function switchOrg(orgId: string): Promise<AuthSession> {
  return request<AuthSession>('/auth/switch-org', {
    method: 'POST',
    body: JSON.stringify({ orgId }),
  })
}

/* ── Onboarding ────────────────────────────────────────────────────────── */

export type OnboardingStepId = 'company' | 'jobber' | 'quickbooks' | 'whatsapp' | 'team'
export type OnboardingStepStatus = 'pending' | 'completed' | 'skipped'

export interface OnboardingProviderState {
  configured: boolean
  connected: boolean
  connectionId: string | null
  displayName: string | null
  lastSyncedAt: string | null
}

export interface OnboardingState {
  orgId: string
  companyName: string
  employeeCount: number | null
  steps: Record<OnboardingStepId, OnboardingStepStatus>
  providers: {
    jobber: OnboardingProviderState
    quickbooks: OnboardingProviderState
    whatsapp: { configured: boolean; phoneNumber: string | null }
  }
  workerCount: number
  completed: boolean
  completedAt: string | null
}

export function getOnboarding(): Promise<OnboardingState> {
  return request<OnboardingState>('/onboarding')
}

export function saveOnboardingCompany(input: {
  companyName?: string
  employeeCount?: number | null
}): Promise<OnboardingState> {
  return request<OnboardingState>('/onboarding/company', {
    method: 'PATCH',
    body: JSON.stringify(input),
  })
}

export function skipOnboardingStep(step: OnboardingStepId): Promise<OnboardingState> {
  return request<OnboardingState>(`/onboarding/steps/${encodeURIComponent(step)}/skip`, {
    method: 'POST',
    body: JSON.stringify({}),
  })
}

export function connectWhatsApp(input: { phoneNumber?: string } = {}): Promise<OnboardingState> {
  return request<OnboardingState>('/onboarding/steps/whatsapp/connect', {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

export function completeOnboarding(): Promise<OnboardingState> {
  return request<OnboardingState>('/onboarding/complete', {
    method: 'POST',
    body: JSON.stringify({}),
  })
}

export type AlertType =
  | 'margin_deterioration'
  | 'unmatched_expense'
  | 'missing_receipt'
  | 'unbilled_extra'
  | 'duplicate'

export type DuplicateMode = 'auto' | 'confirm'
export type WriteOffMode = 'ignore' | 'write_off'
export type BatchMode = 'manual' | 'auto_on_close'
export type ChannelKind = 'sms' | 'whatsapp'

export interface OrgSettings {
  duplicateMode: DuplicateMode
  duplicateWindowDays: number
  autoProposeEnabled: boolean
  autoProposeThreshold: number
  askThreshold: number
  unmatchedAfterHours: number
  receiptRequiredAboveCents: number
  marginDeteriorationPct: number
  quietHoursStart: string
  quietHoursEnd: string
  remindersPerDay: number
  notificationKinds: Partial<Record<AlertType, boolean>>
  writeOffMode: WriteOffMode
  writeOffRequiresReason: boolean
  batchMode: BatchMode
  defaultChannel: ChannelKind
  smsEnabled: boolean
  whatsappEnabled: boolean
  updatedBy: string | null
  updatedAt: string | null
}

export type SettingsInput = Omit<OrgSettings, 'updatedBy' | 'updatedAt'>

export function getSettings(): Promise<OrgSettings> {
  return request<OrgSettings>('/settings')
}

export function updateSettings(patch: Partial<SettingsInput>): Promise<OrgSettings> {
  return request<OrgSettings>('/settings', {
    method: 'PATCH',
    body: JSON.stringify(patch),
  })
}

/** Raw job row until the Phase 3 adapters land. */
export interface JobListResponse {
  items: JobListRow[]
  limit: number
  offset: number
}

export interface JobLabels {
  id: string
  jobNumber: string | null
  title: string | null
  displayName: string | null
  reference: string | null
  label: string
}

export type JobLabelInput = {
  displayName?: string | null
  reference?: string | null
}

export function listJobs(
  params: { q?: string; status?: string; review?: string; limit?: number; offset?: number } = {},
): Promise<JobListResponse> {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value))
  }
  const query = search.toString()
  return request<JobListResponse>(`/jobs${query ? `?${query}` : ''}`)
}

export function getJob(jobId: string): Promise<JobDetailResponse> {
  return request<JobDetailResponse>(`/jobs/${jobId}`)
}

export function renameJob(jobId: string, patch: JobLabelInput): Promise<JobLabels> {
  return request<JobLabels>(`/jobs/${jobId}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  })
}

export interface ReviewResponse {
  items: ReviewItemDto[]
  limit: number
  offset: number
}

export function listReview(
  params: { kind?: string; limit?: number; offset?: number } = {},
): Promise<ReviewResponse> {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value))
  }
  return request<ReviewResponse>(`/review${search.size > 0 ? `?${search}` : ''}`)
}

export function listMatched(limit = 50): Promise<{ items: MatchedCostDto[] }> {
  return request<{ items: MatchedCostDto[] }>(`/matched?limit=${limit}`)
}

export interface CostAllocationInput {
  jobId: string
  amountCents: number
}

export interface OutboundMessage {
  id: string
  workerId: string
  channel: ChannelKind
  delivery: 'sent' | 'logged' | 'failed'
  body: string
  at: string
  error: string | null
}

export function allocateCost(
  costRecordId: string,
  allocations: CostAllocationInput[],
  note?: string,
): Promise<unknown> {
  return request(`/cost-records/${encodeURIComponent(costRecordId)}/allocate`, {
    method: 'POST',
    body: JSON.stringify({ allocations, ...(note ? { note } : {}) }),
  })
}

export interface CostCorrectionInput {
  vendor?: string
  amountCents?: number
  incurredOn?: string
}

export function correctCost(
  costRecordId: string,
  patch: CostCorrectionInput,
): Promise<{
  id: string
  vendor: string | null
  amountCents: number
  allocatedCents: number
  incurredOn: string
  status: string
}> {
  return request(`/cost-records/${encodeURIComponent(costRecordId)}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  })
}

export function writeOffCost(
  costRecordId: string,
  reason?: string,
): Promise<{ id: string; status: string; mode: string; reason: string | null }> {
  return request(`/cost-records/${encodeURIComponent(costRecordId)}/write-off`, {
    method: 'POST',
    body: JSON.stringify(reason ? { reason } : {}),
  })
}

export function confirmDuplicate(
  costRecordId: string,
): Promise<{ duplicateCostRecordId: string; primaryCostRecordId: string; action: string }> {
  return request(`/cost-records/${encodeURIComponent(costRecordId)}/duplicate/confirm`, {
    method: 'POST',
    body: JSON.stringify({}),
  })
}

export function rejectDuplicate(
  costRecordId: string,
  jobId?: string | null,
  amountCents?: number,
): Promise<unknown> {
  return request(`/cost-records/${encodeURIComponent(costRecordId)}/duplicate/reject`, {
    method: 'POST',
    body: JSON.stringify({
      ...(jobId ? { jobId } : {}),
      ...(amountCents === undefined ? {} : { amountCents }),
    }),
  })
}

export function allocateTimeEntry(timeEntryId: string, jobId: string): Promise<unknown> {
  return request(`/time-entries/${encodeURIComponent(timeEntryId)}/allocate`, {
    method: 'POST',
    body: JSON.stringify({ jobId }),
  })
}

export function dismissTimeEntry(timeEntryId: string, reason?: string): Promise<unknown> {
  return request(`/time-entries/${encodeURIComponent(timeEntryId)}/dismiss`, {
    method: 'POST',
    body: JSON.stringify(reason ? { reason } : {}),
  })
}

export function disputeTimeEntry(timeEntryId: string, reason?: string): Promise<unknown> {
  return request(`/time-entries/${encodeURIComponent(timeEntryId)}/dispute`, {
    method: 'POST',
    body: JSON.stringify(reason ? { reason } : {}),
  })
}

export function writeOffTimeEntry(timeEntryId: string, reason?: string): Promise<unknown> {
  return request(`/time-entries/${encodeURIComponent(timeEntryId)}/write-off`, {
    method: 'POST',
    body: JSON.stringify(reason ? { reason } : {}),
  })
}

export function nudgeCost(costRecordId: string): Promise<OutboundMessage> {
  return request(`/cost-records/${encodeURIComponent(costRecordId)}/nudge`, {
    method: 'POST',
    body: JSON.stringify({}),
  })
}

export function sendThreadMessage(
  threadId: string,
  text: string,
  template?: string,
): Promise<OutboundMessage> {
  return request(`/threads/${encodeURIComponent(threadId)}/messages`, {
    method: 'POST',
    body: JSON.stringify({ text, ...(template ? { template } : {}) }),
  })
}

export function listOwnerFlags(): Promise<OwnerFlagDto[]> {
  return request<OwnerFlagDto[]>('/jobs/owner-flags')
}

export function addOwnerFlag(jobId: string, text: string): Promise<OwnerFlagDto> {
  return request<OwnerFlagDto>(`/jobs/${encodeURIComponent(jobId)}/flags`, {
    method: 'POST',
    body: JSON.stringify({ text }),
  })
}

export function dismissCost(costRecordId: string, reason?: string): Promise<unknown> {
  return request(`/cost-records/${encodeURIComponent(costRecordId)}/dismiss`, {
    method: 'POST',
    body: JSON.stringify(reason ? { reason } : {}),
  })
}

export function disputeCost(costRecordId: string, reason?: string): Promise<unknown> {
  return request(`/cost-records/${encodeURIComponent(costRecordId)}/dispute`, {
    method: 'POST',
    body: JSON.stringify(reason ? { reason } : {}),
  })
}

export function listWorkers(): Promise<WorkerDto[]> {
  return request<WorkerDto[]>('/workers')
}

export interface InviteWorkerInput {
  name: string
  phone: string
  channel: 'sms' | 'whatsapp'
}

export interface WorkerInviteDto {
  id: string
  workerId: string
  channel: ChannelKind
  delivery: 'sent' | 'logged' | 'failed'
  body: string
  at: string
  error: string | null
}

export interface InviteWorkerResult {
  worker: {
    id: string
    name: string
    phone: string
    channel: ChannelKind
    status: 'invited'
  }
  invite: WorkerInviteDto | null
  inviteError: string | null
}

export function inviteWorker(input: InviteWorkerInput): Promise<InviteWorkerResult> {
  return request<InviteWorkerResult>('/workers', {
    method: 'POST',
    body: JSON.stringify(input),
  })
}

export function resendWorkerInvite(
  workerId: string,
  channel?: ChannelKind,
): Promise<WorkerInviteDto> {
  return request<WorkerInviteDto>(`/workers/${encodeURIComponent(workerId)}/invite`, {
    method: 'POST',
    body: JSON.stringify(channel ? { channel } : {}),
  })
}

export function listThreads(): Promise<ThreadDto[]> {
  return request<ThreadDto[]>('/threads')
}

export function getThread(threadId: string): Promise<ThreadDto> {
  return request<ThreadDto>(`/threads/${encodeURIComponent(threadId)}`)
}

export function listAlerts(state = 'open'): Promise<AlertDto[]> {
  return request<AlertDto[]>(`/alerts?state=${encodeURIComponent(state)}`)
}

export function getConnectionHealth(): Promise<ConnectionHealthDto[]> {
  return request<ConnectionHealthDto[]>('/connections/health')
}

export function authorizeJobber(returnTo = '/app/connections'): Promise<{ url: string; state: string }> {
  return request<{ url: string; state: string }>('/connections/jobber/authorize', {
    method: 'POST',
    body: JSON.stringify({ returnTo }),
  })
}

export function authorizeQuickBooks(
  returnTo = '/app/connections',
): Promise<{ url: string; state: string }> {
  return request<{ url: string; state: string }>('/connections/quickbooks/authorize', {
    method: 'POST',
    body: JSON.stringify({ returnTo }),
  })
}

export function attachmentUrl(attachmentId: string): string {
  return `${API_URL}/api/attachments/${encodeURIComponent(attachmentId)}`
}

export function attachmentIdFromUrl(url: string): string | null {
  const match = url.match(/\/api\/attachments\/([0-9a-f-]{36})(?:$|[?#])/i)
  return match?.[1] ?? null
}

export async function fetchAttachment(attachmentId: string, signal?: AbortSignal): Promise<Blob> {
  const response = await fetch(attachmentUrl(attachmentId), {
    credentials: 'include',
    signal,
  })
  if (!response.ok) throw new ApiError('Attachment could not be loaded', response.status)
  return response.blob()
}

/* ── Phase 7: QuickBooks reconciliation, batches and month export ───────── */

export interface QuickBooksStatusDto {
  connected: boolean
  connectionId: string
  realmId: string
  displayName: string | null
  status: string
  lastSyncAt: string | null
  liveEnabled: boolean
  mode: 'live' | 'seeded'
  capabilities: {
    readPurchases: boolean
    writeExpenses: boolean
    attachReceipts: boolean
  }
}

export interface QuickBooksReconciliationItemDto {
  id: string
  externalId: string | null
  amountCents: number
  allocatedCents: number
  incurredOn: string
  status: string
  vendor: string | null
  vendorLinked: boolean
  qboVendorId: string | null
  description: string | null
  hasReceipt: boolean
  jobId: string | null
  jobLabel: string | null
  jobNumber: string | null
  jobReference: string | null
  writeBackStatus: string | null
  writeBackExternalId: string | null
}

export interface QuickBooksReconciliationDto {
  connectionId: string
  realmId: string
  liveEnabled: boolean
  mode: 'live' | 'seeded'
  generatedAt: string
  summary: {
    purchases: number
    matchedToJob: number
    unmatched: number
    missingReceipts: number
    vendors: number
    vendorLinked: number
  }
  lastSync: {
    resource: string
    status: string
    startedAt: string
    finishedAt: string | null
    stats: Record<string, unknown>
    error: string | null
  } | null
  items: QuickBooksReconciliationItemDto[]
}

export interface QuickBooksBatchItemDto {
  writeBackId: string
  costRecordId: string
  costRecordStatus: string | null
  writeBackStatus: string
  outboxStatus: string
  externalId: string | null
  amountCents: number | null
  vendor: string | null
  incurredOn: string | null
  lastError: string | null
  attempts: number
}

export interface QuickBooksBatchDto {
  batchId: string
  trigger: string | null
  status: 'empty' | 'queued' | 'in_progress' | 'succeeded' | 'needs_attention'
  entries: number
  pending: number
  approved: number
  sent: number
  succeeded: number
  failed: number
  needsManual: number
  totalCents: number
  succeededCents: number
  quickBooksIds: string[]
  createdAt: string | null
  items: QuickBooksBatchItemDto[]
}

export interface QuickBooksBatchResponse {
  batchId: string | null
  trigger: 'manual' | 'auto_on_close'
  approved: number
  skipped: number
  capability: {
    live: boolean
    writeExpenses: boolean
    attachReceipts: boolean
  }
  items: Array<{ writeBackId: string; costRecordId: string; status: string }>
  batch: QuickBooksBatchDto | null
  processed: {
    claimed: number
    succeeded: number
    retrying: number
    failed: number
    needsManual: number
    skipped: number
  } | null
}

export interface MonthExportDto {
  month: string
  period: { start: string; end: string }
  generatedAt: string
  summary: {
    costRecords: number
    allocatedCents: number
    writtenOff: number
    writtenOffCents: number
    closedJobs: number
    batches: number
    succeededCents: number
    missingBatches: boolean
  }
  costs: Array<{
    id: string
    incurredOn: string
    amountCents: number
    allocatedCents: number
    vendor: string | null
    description: string | null
    status: string
    source: string | null
    sourceProvider: string | null
    sourceExternalId: string | null
    jobId: string | null
    jobLabel: string | null
    jobNumber: string | null
    reference: string | null
    writeBackStatus: string | null
    quickBooksId: string | null
    reason: string | null
  }>
  writtenOff: Array<{
    id: string
    incurredOn: string
    amountCents: number
    vendor: string | null
    description: string | null
    reason: string | null
  }>
  closedJobs: Array<{
    id: string
    jobNumber: string | null
    reference: string | null
    label: string
    status: string
    completedOn: string | null
    budgetCents: number
    knownCents: number
    varianceCents: number
    marginPct: number | null
  }>
  batches: Array<{
    batchId: string
    trigger: string | null
    createdAt: string
    entries: number
    succeeded: number
    needsAttention: number
    totalCents: number
    succeededCents: number
    quickBooksIds: string[]
  }>
}

export function getQuickBooksStatus(): Promise<QuickBooksStatusDto> {
  return request<QuickBooksStatusDto>('/quickbooks/status')
}

export function runQuickBooksSync(
  mode: 'backfill' | 'incremental' | 'reconcile' | 'webhook' = 'backfill',
): Promise<unknown> {
  return request('/quickbooks/sync', {
    method: 'POST',
    body: JSON.stringify({ mode }),
  })
}

export function getQuickBooksReconciliation(): Promise<QuickBooksReconciliationDto> {
  return request<QuickBooksReconciliationDto>('/quickbooks/reconciliation')
}

export function sendQuickBooksBatch(
  options: { jobId?: string; costRecordIds?: string[]; process?: boolean } = {},
): Promise<QuickBooksBatchResponse> {
  return request<QuickBooksBatchResponse>('/write-back/batches', {
    method: 'POST',
    body: JSON.stringify({
      ...(options.jobId ? { jobId: options.jobId } : {}),
      ...(options.costRecordIds ? { costRecordIds: options.costRecordIds } : {}),
      ...(options.process === false ? { process: false } : {}),
    }),
  })
}

export function processOutbox(limit = 25): Promise<{
  claimed: number
  succeeded: number
  retrying: number
  failed: number
  needsManual: number
  skipped: number
}> {
  return request('/outbox/process', {
    method: 'POST',
    body: JSON.stringify({ limit }),
  })
}

export function closeJob(jobId: string): Promise<{
  job: { id: string; status: string; completedAt: string | null }
  batchMode: 'manual' | 'auto_on_close'
  batchId: string | null
  batch: QuickBooksBatchDto | null
  batchError: string | null
}> {
  return request(`/jobs/${encodeURIComponent(jobId)}/close`, {
    method: 'POST',
    body: JSON.stringify({}),
  })
}

export function getMonthExport(month: string): Promise<MonthExportDto> {
  return request<MonthExportDto>(`/exports/month?month=${encodeURIComponent(month)}`)
}

export async function downloadMonthExportCsv(month: string): Promise<Blob> {
  const response = await fetch(`${API_URL}/api/exports/month?month=${encodeURIComponent(month)}&format=csv`, {
    credentials: 'include',
    cache: 'no-store',
  })
  if (!response.ok) {
    const payload = await response.json().catch(() => null)
    const message =
      payload && typeof payload.message === 'string' ? payload.message : `Export failed with ${response.status}`
    throw new ApiError(message, response.status)
  }
  return response.blob()
}
