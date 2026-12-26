export interface JobListRow {
  id: string;
  job_number: string | null;
  title: string | null;
  display_name: string | null;
  reference: string | null;
  label: string;
  status: string;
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
}

export interface JobDetailRow extends JobListRow {
  line1: string | null;
  city: string | null;
  region: string | null;
  approved_change_order_cents: number | null;
  review_status: string | null;
}

export interface EstimateLineDto {
  id: string;
  line_type: 'material' | 'labour' | 'other';
  description: string | null;
  quantity: string | null;
  unit: string | null;
  unit_cost_cents: number | null;
  unit_price_cents: number | null;
  total_cents: number;
  category: string | null;
}

export interface CrewOnSiteDto {
  workerId: string;
  name: string;
  minutes: number;
  since: string | null;
}

export interface JobScheduleDto {
  visitCount: number;
  visitsNote: string;
  schedulePct: number;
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
    crew: { workerId: string; name: string; minutes: number; since: string | null }[];
  }[];
  estimateLines: EstimateLineDto[];
  crewOnSite: CrewOnSiteDto[];
  schedule: JobScheduleDto;
}

export interface CandidateDto {
  jobId: string;
  label: string;
  reference: string | null;
  jobNumber: string | null;
  customer: string | null;
  rank: number;
  score: number;
  confidence: 'strong' | 'medium' | 'weak';
  reasons: string[];
  counter?: string;
}

export interface ReviewItemDto {
  kind: 'cost_record' | 'time_entry';
  id: string;
  status: 'needs_you' | 'waiting_worker' | 'duplicate';
  source: 'sms' | 'whatsapp' | 'qbo' | 'jobber' | 'voice';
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
  candidates: CandidateDto[];
  attachments: { id: string; contentType: string; sizeBytes: number }[];
  sender: { workerId: string; name: string; channel: 'sms' | 'whatsapp'; at: string } | null;
  message: string | null;
  media?: { url: string; contentType: string }[];
  waitingOn: {
    workerId: string;
    workerName: string;
    channel: 'sms' | 'whatsapp';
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

export interface MatchedCostDto {
  id: string;
  vendor: string;
  amountCents: number;
  source: string;
  incurredOn: string;
  updatedAt: string;
  jobId: string;
  jobLabel: string;
  jobNumber: string | null;
  reference: string | null;
}

export interface OwnerFlagDto {
  id: string;
  jobId: string;
  text: string;
  at: string;
  author: string | null;
}

export interface WorkerDto {
  id: string;
  name: string;
  initials: string;
  role: string;
  channel: 'sms' | 'whatsapp';
  phone: string | null;
  status: 'connected' | 'invited' | 'opened' | 'failed' | 'opted_out';
  statusLabel: string;
  active: boolean;
  firstCaptureAt: string | null;
  todayCaptures: number;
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

export interface ThreadCostDto {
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

export interface ThreadMessageDto {
  id: string;
  from: 'worker' | 'office';
  at: string;
  text: string | null;
  media: { url: string; contentType: string }[];
  cost: ThreadCostDto | null;
}

export interface ThreadDto {
  id: string;
  workerId: string | null;
  name: string;
  channel: 'sms' | 'whatsapp' | 'unknown';
  status: 'done' | 'waiting' | 'needs_reply' | 'quarantine';
  lastAt: string;
  preview: string;
  amountCents: number | null;
  windowNote: string;
  messages: ThreadMessageDto[];
}

export interface AlertDto {
  id: string;
  type: 'margin_deterioration' | 'unmatched_expense' | 'missing_receipt' | 'unbilled_extra' | 'duplicate';
  severity: 'low' | 'medium' | 'high';
  state: string;
  title: string;
  detail: { summary?: string; evidence?: string[]; action?: string };
  jobId: string | null;
  costRecordId: string | null;
  jobLabel: string | null;
  jobNumber: string | null;
  reference: string | null;
  firstSeenAt: string;
  lastSeenAt: string;
}

export interface ConnectionHealthDto {
  id: string;
  name: string;
  role: string;
  permission: string;
  status: string;
  connectionId: string | null;
  lastSyncAt: string | null;
  probes: { label: string; result: string; ok: boolean }[];
}
