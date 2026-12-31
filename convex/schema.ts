import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';

const iso = v.string();
const nullableIso = v.nullable(v.string());
const nullableString = v.nullable(v.string());
const nullableNumber = v.nullable(v.number());
const any = v.any();

const org = defineTable({
  id: v.string(),
  name: v.string(),
  timezone: v.string(),
  currency: v.string(),
  plan: nullableString,
  loaded_rate_cents: nullableNumber,
  created_at: iso,
  updated_at: iso,
}).index('by_uuid', ['id']);

const appUser = defineTable({
  id: v.string(),
  email: v.string(),
  email_lower: v.string(),
  name: v.string(),
  password_hash: v.string(),
  email_verified_at: v.optional(nullableIso),
  created_at: iso,
})
  .index('by_uuid', ['id'])
  .index('by_email_lower', ['email_lower']);

const membership = defineTable({
  id: v.string(),
  org_id: v.string(),
  user_id: v.string(),
  role: v.string(),
  created_at: iso,
})
  .index('by_org', ['org_id'])
  .index('by_user', ['user_id'])
  .index('by_org_user', ['org_id', 'user_id']);

const authSession = defineTable({
  id: v.string(),
  org_id: v.string(),
  user_id: v.string(),
  token_hash: v.string(),
  user_agent: nullableString,
  ip: nullableString,
  created_at: iso,
  last_seen_at: iso,
  expires_at: iso,
  revoked_at: nullableIso,
})
  .index('by_token_hash', ['token_hash'])
  .index('by_uuid', ['id'])
  .index('by_org', ['org_id'])
  .index('by_user', ['user_id']);

const orgOnboarding = defineTable({
  org_id: v.string(),
  employee_count: nullableNumber,
  company_status: v.string(),
  company_completed_at: nullableIso,
  jobber_status: v.string(),
  quickbooks_status: v.string(),
  whatsapp_status: v.string(),
  whatsapp_number: nullableString,
  team_status: v.string(),
  completed_at: nullableIso,
  created_at: iso,
  updated_at: iso,
}).index('by_org', ['org_id']);

const connection = defineTable({
  id: v.string(),
  org_id: v.string(),
  provider: v.string(),
  external_account_id: v.string(),
  display_name: nullableString,
  status: v.string(),
  scopes: v.array(v.string()),
  api_version: nullableString,
  capabilities: any,
  connected_at: nullableIso,
  last_synced_at: nullableIso,
  created_at: iso,
  updated_at: iso,
})
  .index('by_uuid', ['id'])
  .index('by_org', ['org_id'])
  .index('by_org_provider_account', ['org_id', 'provider', 'external_account_id'])
  .index('by_provider_account', ['provider', 'external_account_id']);

const connectionCredential = defineTable({
  id: v.string(),
  org_id: v.string(),
  connection_id: v.string(),
  key_version: v.number(),
  access_token_ciphertext: v.string(),
  refresh_token_ciphertext: nullableString,
  access_token_expires_at: nullableIso,
  refresh_token_expires_at: nullableIso,
  rotated_at: nullableIso,
  created_at: iso,
})
  .index('by_connection', ['connection_id'])
  .index('by_org', ['org_id']);

const syncCursor = defineTable({
  id: v.string(),
  org_id: v.string(),
  connection_id: v.string(),
  resource: v.string(),
  cursor: any,
  last_run_at: nullableIso,
  last_success_at: nullableIso,
  status: v.string(),
})
  .index('by_connection_resource', ['connection_id', 'resource'])
  .index('by_org', ['org_id']);

const syncRun = defineTable({
  id: v.string(),
  org_id: v.string(),
  connection_id: v.string(),
  resource: v.string(),
  mode: v.string(),
  status: v.string(),
  started_at: iso,
  finished_at: nullableIso,
  stats: any,
  error: nullableString,
})
  .index('by_uuid', ['id'])
  .index('by_org', ['org_id'])
  .index('by_connection', ['connection_id']);

const oauthState = defineTable({
  state: v.string(),
  org_id: v.string(),
  provider: v.string(),
  code_verifier: v.string(),
  redirect_uri: v.string(),
  return_to: v.string(),
  created_at: iso,
  expires_at: iso,
})
  .index('by_state', ['state'])
  .index('by_org', ['org_id'])
  .index('by_expiry', ['expires_at']);

const webhookEvent = defineTable({
  id: v.string(),
  org_id: nullableString,
  connection_id: nullableString,
  provider: v.string(),
  topic: v.string(),
  external_item_id: nullableString,
  occurred_at: nullableIso,
  dedupe_key: v.string(),
  signature_valid: v.boolean(),
  payload: any,
  status: v.string(),
  attempts: v.number(),
  last_error: nullableString,
  received_at: iso,
  processed_at: nullableIso,
})
  .index('by_provider_dedupe', ['provider', 'dedupe_key'])
  .index('by_org', ['org_id'])
  .index('by_connection', ['connection_id']);

const providerPayload = defineTable({
  id: v.string(),
  org_id: v.string(),
  provider: v.string(),
  object_type: v.string(),
  external_id: v.string(),
  payload: any,
  fetched_at: iso,
}).index('by_org_provider_object', ['org_id', 'provider', 'object_type', 'external_id'])
  .index('by_org', ['org_id']);

const customer = defineTable({
  id: v.string(),
  org_id: v.string(),
  source_provider: v.string(),
  source_external_id: v.string(),
  display_name: v.string(),
  email: nullableString,
  phone: nullableString,
  qbo_customer_id: nullableString,
  created_at: iso,
  updated_at: iso,
})
  .index('by_uuid', ['id'])
  .index('by_org', ['org_id'])
  .index('by_org_source', ['org_id', 'source_provider', 'source_external_id']);

const property = defineTable({
  id: v.string(),
  org_id: v.string(),
  source_provider: v.string(),
  source_external_id: v.string(),
  customer_id: nullableString,
  line1: nullableString,
  line2: nullableString,
  city: nullableString,
  region: nullableString,
  postal_code: nullableString,
  country: nullableString,
  latitude: nullableNumber,
  longitude: nullableNumber,
})
  .index('by_uuid', ['id'])
  .index('by_org', ['org_id'])
  .index('by_org_source', ['org_id', 'source_provider', 'source_external_id']);

const worker = defineTable({
  id: v.string(),
  org_id: v.string(),
  source_provider: v.string(),
  source_external_id: v.string(),
  display_name: v.string(),
  is_active: v.boolean(),
  loaded_rate_cents: nullableNumber,
  qbo_employee_id: nullableString,
  phone_e164: nullableString,
  preferred_channel: v.string(),
})
  .index('by_uuid', ['id'])
  .index('by_org', ['org_id'])
  .index('by_org_source', ['org_id', 'source_provider', 'source_external_id'])
  .index('by_org_phone', ['org_id', 'phone_e164'])
  .index('by_phone', ['phone_e164']);

const job = defineTable({
  id: v.string(),
  org_id: v.string(),
  source_provider: v.string(),
  source_external_id: v.string(),
  job_number: nullableString,
  title: nullableString,
  display_name: nullableString,
  reference: nullableString,
  status: v.string(),
  raw_status: nullableString,
  job_type: nullableString,
  customer_id: nullableString,
  property_id: nullableString,
  start_at: nullableIso,
  end_at: nullableIso,
  completed_at: nullableIso,
  quoted_total_cents: nullableNumber,
  invoiced_total_cents: v.number(),
  currency: v.string(),
  qbo_project_id: nullableString,
  source_updated_at: nullableIso,
  synced_at: iso,
  data_hash: nullableString,
  raw: any,
  created_at: iso,
  updated_at: iso,
})
  .index('by_uuid', ['id'])
  .index('by_org', ['org_id'])
  .index('by_org_source', ['org_id', 'source_provider', 'source_external_id'])
  .index('by_org_reference', ['org_id', 'reference']);

const ownerFlag = defineTable({
  id: v.string(),
  org_id: v.string(),
  job_id: v.string(),
  body: v.string(),
  created_by: nullableString,
  created_at: iso,
  resolved_at: nullableIso,
})
  .index('by_uuid', ['id'])
  .index('by_org', ['org_id'])
  .index('by_job', ['job_id']);

const jobVisit = defineTable({
  id: v.string(),
  org_id: v.string(),
  job_id: v.string(),
  source_provider: v.string(),
  source_external_id: v.string(),
  start_at: nullableIso,
  end_at: nullableIso,
  status: nullableString,
  property_id: nullableString,
})
  .index('by_uuid', ['id'])
  .index('by_org', ['org_id'])
  .index('by_job', ['job_id'])
  .index('by_org_source', ['org_id', 'source_provider', 'source_external_id']);

const visitAssignment = defineTable({
  id: v.string(),
  org_id: v.string(),
  visit_id: v.string(),
  worker_id: v.string(),
})
  .index('by_org', ['org_id'])
  .index('by_visit', ['visit_id'])
  .index('by_worker', ['worker_id'])
  .index('by_visit_worker', ['visit_id', 'worker_id']);

const jobWorkerDay = defineTable({
  id: v.string(),
  org_id: v.string(),
  job_id: v.string(),
  worker_id: v.string(),
  work_date: v.string(),
  minutes: v.number(),
  source: v.string(),
})
  .index('by_org', ['org_id'])
  .index('by_job', ['job_id'])
  .index('by_worker', ['worker_id'])
  .index('by_org_worker_date', ['org_id', 'worker_id', 'work_date'])
  .index('by_job_worker_date', ['job_id', 'worker_id', 'work_date']);

const estimateLine = defineTable({
  id: v.string(),
  org_id: v.string(),
  job_id: v.string(),
  source_provider: v.string(),
  source_external_id: nullableString,
  line_type: v.string(),
  description: nullableString,
  quantity: nullableNumber,
  unit: nullableString,
  unit_cost_cents: nullableNumber,
  unit_price_cents: nullableNumber,
  total_cents: v.number(),
  category: nullableString,
  item_external_id: nullableString,
})
  .index('by_org', ['org_id'])
  .index('by_job', ['job_id']);

const changeOrder = defineTable({
  id: v.string(),
  org_id: v.string(),
  job_id: v.string(),
  source_provider: nullableString,
  source_external_id: nullableString,
  number: nullableString,
  description: nullableString,
  amount_cents: v.number(),
  status: v.string(),
  approved_at: nullableIso,
  raw: any,
  created_at: iso,
})
  .index('by_uuid', ['id'])
  .index('by_org', ['org_id'])
  .index('by_job', ['job_id']);

const vendor = defineTable({
  id: v.string(),
  org_id: v.string(),
  name: v.string(),
  normalized_name: v.string(),
  default_cost_type: v.string(),
  qbo_vendor_id: nullableString,
})
  .index('by_org', ['org_id'])
  .index('by_org_normalized', ['org_id', 'normalized_name'])
  .index('by_org_qbo', ['org_id', 'qbo_vendor_id']);

const timeEntry = defineTable({
  id: v.string(),
  org_id: v.string(),
  job_id: nullableString,
  worker_id: nullableString,
  source_provider: nullableString,
  source_external_id: nullableString,
  work_date: v.string(),
  started_at: nullableIso,
  ended_at: nullableIso,
  minutes: v.number(),
  bill_rate_cents: nullableNumber,
  loaded_rate_cents: nullableNumber,
  currency: v.string(),
  status: v.string(),
  approved: v.optional(v.union(v.boolean(), v.null())),
  payable: v.optional(v.union(v.boolean(), v.null())),
  confidence: nullableNumber,
  ingest_key: v.string(),
  raw: any,
  created_at: iso,
  updated_at: iso,
})
  .index('by_uuid', ['id'])
  .index('by_org', ['org_id'])
  .index('by_org_ingest', ['org_id', 'ingest_key'])
  .index('by_job', ['job_id'])
  .index('by_worker', ['worker_id']);

const costRecord = defineTable({
  id: v.string(),
  org_id: v.string(),
  source: v.string(),
  source_provider: nullableString,
  source_external_id: nullableString,
  cost_type: v.string(),
  status: v.string(),
  amount_cents: v.number(),
  allocated_cents: v.number(),
  currency: v.string(),
  vendor_id: nullableString,
  vendor_name_raw: nullableString,
  description: nullableString,
  incurred_on: v.string(),
  confidence: nullableNumber,
  match_method: nullableString,
  superseded_by_id: nullableString,
  receipt_waived_at: v.optional(nullableIso),
  ingest_key: v.string(),
  created_by: nullableString,
  raw: any,
  created_at: iso,
  updated_at: iso,
})
  .index('by_uuid', ['id'])
  .index('by_org', ['org_id'])
  .index('by_org_ingest', ['org_id', 'ingest_key'])
  .index('by_org_source', ['org_id', 'source_provider', 'source_external_id'])
  .index('by_org_status', ['org_id', 'status']);

const costRecordLine = defineTable({
  id: v.string(),
  org_id: v.string(),
  cost_record_id: v.string(),
  line_no: v.number(),
  description: nullableString,
  quantity: nullableNumber,
  unit: nullableString,
  unit_price_cents: nullableNumber,
  amount_cents: v.number(),
  category: nullableString,
  item_external_id: nullableString,
})
  .index('by_org', ['org_id'])
  .index('by_record', ['cost_record_id']);

const attachment = defineTable({
  id: v.string(),
  org_id: v.string(),
  cost_record_id: nullableString,
  source: v.string(),
  storage_key: v.string(),
  content_type: v.string(),
  size_bytes: v.number(),
  sha256: v.string(),
  extraction_status: v.string(),
  extracted: any,
  extraction_model: nullableString,
  extracted_at: nullableIso,
  uploaded_by: nullableString,
  created_at: iso,
})
  .index('by_uuid', ['id'])
  .index('by_org', ['org_id'])
  .index('by_org_sha', ['org_id', 'sha256'])
  .index('by_record', ['cost_record_id']);

const costAllocation = defineTable({
  id: v.string(),
  org_id: v.string(),
  cost_record_id: v.string(),
  job_id: v.string(),
  amount_cents: v.number(),
  source: v.optional(v.string()),
  created_by: nullableString,
  created_at: iso,
})
  .index('by_uuid', ['id'])
  .index('by_org', ['org_id'])
  .index('by_record', ['cost_record_id'])
  .index('by_job', ['job_id'])
  .index('by_org_record_job', ['org_id', 'cost_record_id', 'job_id']);

const costRecordLink = defineTable({
  id: v.string(),
  org_id: v.string(),
  primary_cost_record_id: v.string(),
  duplicate_cost_record_id: v.string(),
  link_type: v.string(),
  state: v.string(),
  confidence: nullableNumber,
  detected_by: v.string(),
  decided_by: nullableString,
  created_at: iso,
})
  .index('by_uuid', ['id'])
  .index('by_org', ['org_id'])
  .index('by_org_primary_duplicate', [
    'org_id',
    'primary_cost_record_id',
    'duplicate_cost_record_id',
  ])
  .index('by_primary', ['primary_cost_record_id'])
  .index('by_duplicate', ['duplicate_cost_record_id']);

const channelMessage = defineTable({
  id: v.string(),
  org_id: v.string(),
  channel: v.string(),
  direction: v.string(),
  external_id: nullableString,
  worker_id: nullableString,
  from_number: nullableString,
  to_number: nullableString,
  body: nullableString,
  media_count: v.number(),
  media_refs: any,
  cost_record_id: nullableString,
  status: v.string(),
  error: nullableString,
  payload: any,
  received_at: iso,
})
  .index('by_uuid', ['id'])
  .index('by_org', ['org_id'])
  .index('by_channel_external', ['channel', 'external_id'])
  .index('by_worker', ['worker_id'])
  .index('by_org_worker', ['org_id', 'worker_id'])
  .index('by_cost', ['cost_record_id']);

const channelPendingConfirm = defineTable({
  id: v.string(),
  org_id: v.string(),
  channel: v.string(),
  worker_id: nullableString,
  phone_e164: v.string(),
  cost_record_id: v.string(),
  state: v.string(),
  candidates: any,
  model_version: v.optional(v.string()),
  created_at: iso,
  expires_at: iso,
})
  .index('by_uuid', ['id'])
  .index('by_org', ['org_id'])
  .index('by_channel_phone', ['channel', 'phone_e164'])
  .index('by_org_channel_phone', ['org_id', 'channel', 'phone_e164'])
  .index('by_worker', ['worker_id'])
  .index('by_cost', ['cost_record_id']);

const matchCandidate = defineTable({
  id: v.string(),
  org_id: v.string(),
  cost_record_id: v.string(),
  job_id: v.string(),
  rank: v.number(),
  score: v.number(),
  signals: any,
  model_version: v.string(),
  created_at: iso,
})
  .index('by_org', ['org_id'])
  .index('by_record_model', ['cost_record_id', 'model_version'])
  .index('by_record_job_model', ['cost_record_id', 'job_id', 'model_version']);

const matchDecision = defineTable({
  id: v.string(),
  org_id: v.string(),
  cost_record_id: v.string(),
  action: v.string(),
  chosen_job_id: nullableString,
  allocations: any,
  candidate_snapshot: any,
  features: any,
  model_version: nullableString,
  decided_by_type: v.string(),
  decided_by: nullableString,
  decided_at: iso,
  supersedes_id: nullableString,
})
  .index('by_uuid', ['id'])
  .index('by_org', ['org_id'])
  .index('by_cost', ['cost_record_id']);

const orgSettings = defineTable({
  org_id: v.string(),
  duplicate_mode: v.string(),
  duplicate_window_days: v.number(),
  auto_propose_enabled: v.boolean(),
  auto_propose_threshold: v.number(),
  ask_threshold: v.number(),
  unmatched_after_hours: v.number(),
  receipt_required_above_cents: v.number(),
  margin_deterioration_pct: v.number(),
  quiet_hours_start: v.string(),
  quiet_hours_end: v.string(),
  reminders_per_day: v.number(),
  notification_kinds: any,
  write_off_mode: v.string(),
  write_off_requires_reason: v.boolean(),
  batch_mode: v.string(),
  batch_execution: v.optional(v.string()),
  receipt_follow_up: v.optional(v.string()),
  change_order_mode: v.optional(v.string()),
  default_channel: v.string(),
  sms_enabled: v.boolean(),
  whatsapp_enabled: v.boolean(),
  updated_by: nullableString,
  updated_at: iso,
}).index('by_org', ['org_id']);

const alert = defineTable({
  id: v.string(),
  org_id: v.string(),
  type: v.string(),
  severity: v.string(),
  state: v.string(),
  job_id: nullableString,
  cost_record_id: nullableString,
  time_entry_id: nullableString,
  dedupe_key: v.string(),
  title: v.string(),
  detail: any,
  first_seen_at: iso,
  last_seen_at: iso,
  acknowledged_by: nullableString,
  acknowledged_at: nullableIso,
  resolved_at: nullableIso,
})
  .index('by_uuid', ['id'])
  .index('by_org', ['org_id'])
  .index('by_org_dedupe', ['org_id', 'dedupe_key']);

const writeBack = defineTable({
  id: v.string(),
  org_id: v.string(),
  cost_record_id: v.string(),
  target_provider: v.string(),
  operation: v.string(),
  idempotency_key: v.string(),
  request: any,
  status: v.string(),
  external_id: nullableString,
  external_sync_token: nullableString,
  attempts: v.number(),
  last_error: nullableString,
  approved_by: nullableString,
  approved_at: nullableIso,
  completed_at: nullableIso,
  created_at: iso,
})
  .index('by_uuid', ['id'])
  .index('by_org', ['org_id'])
  .index('by_org_idempotency', ['org_id', 'idempotency_key'])
  .index('by_cost', ['cost_record_id']);

const outbox = defineTable({
  id: v.string(),
  org_id: v.string(),
  aggregate_type: v.string(),
  aggregate_id: v.string(),
  event_type: v.string(),
  payload: any,
  status: v.string(),
  attempts: v.number(),
  available_at: iso,
  created_at: iso,
  dispatched_at: nullableIso,
  last_error: nullableString,
})
  .index('by_uuid', ['id'])
  .index('by_org', ['org_id'])
  .index('by_org_status', ['org_id', 'status'])
  .index('by_aggregate', ['aggregate_type', 'aggregate_id']);

const auditLog = defineTable({
  id: v.string(),
  org_id: v.string(),
  actor_type: v.string(),
  actor_id: nullableString,
  action: v.string(),
  entity_type: v.string(),
  entity_id: nullableString,
  before: any,
  after: any,
  request_id: nullableString,
  created_at: iso,
}).index('by_org', ['org_id'])
  .index('by_entity', ['org_id', 'entity_type', 'entity_id']);

const jobCostSummary = defineTable({
  job_id: v.string(),
  org_id: v.string(),
  estimated_material_cents: v.number(),
  estimated_labour_cents: v.number(),
  known_material_cents: v.number(),
  known_labour_cents: v.number(),
  proposed_cents: v.number(),
  approved_change_order_cents: v.number(),
  variance_cents: v.number(),
  margin_pct: nullableNumber,
  review_status: v.string(),
  computed_at: iso,
})
  .index('by_job', ['job_id'])
  .index('by_org', ['org_id']);

const membershipInvite = defineTable({
  id: v.string(),
  org_id: v.string(),
  email: v.string(),
  email_lower: v.string(),
  role: v.string(),
  token_hash: v.string(),
  status: v.string(),
  invited_by: nullableString,
  expires_at: iso,
  accepted_at: nullableIso,
  accepted_user_id: nullableString,
  created_at: iso,
  updated_at: iso,
})
  .index('by_uuid', ['id'])
  .index('by_org', ['org_id'])
  .index('by_org_status', ['org_id', 'status'])
  .index('by_org_email', ['org_id', 'email_lower'])
  .index('by_token_hash', ['token_hash']);

const authToken = defineTable({
  id: v.string(),
  user_id: nullableString,
  email_lower: v.string(),
  type: v.string(),
  token_hash: v.string(),
  expires_at: iso,
  used_at: nullableIso,
  created_at: iso,
})
  .index('by_uuid', ['id'])
  .index('by_token_hash', ['token_hash'])
  .index('by_user_type', ['user_id', 'type'])
  .index('by_email_type', ['email_lower', 'type'])
  .index('by_expiry', ['expires_at']);

const authEvent = defineTable({
  id: v.string(),
  org_id: nullableString,
  user_id: nullableString,
  email_lower: nullableString,
  type: v.string(),
  ip: nullableString,
  user_agent: nullableString,
  detail: any,
  created_at: iso,
})
  .index('by_uuid', ['id'])
  .index('by_org', ['org_id'])
  .index('by_user', ['user_id'])
  .index('by_email', ['email_lower'])
  .index('by_created_at', ['created_at']);

const workerInvite = defineTable({
  id: v.string(),
  org_id: v.string(),
  worker_id: v.string(),
  channel: v.string(),
  phone_e164: v.string(),
  status: v.string(),
  delivery: v.string(),
  body: v.string(),
  provider_message_id: nullableString,
  attempts: v.number(),
  last_error: nullableString,
  sent_at: nullableIso,
  responded_at: nullableIso,
  created_at: iso,
  updated_at: iso,
})
  .index('by_uuid', ['id'])
  .index('by_org', ['org_id'])
  .index('by_worker', ['worker_id'])
  .index('by_org_status', ['org_id', 'status'])
  .index('by_phone', ['phone_e164']);

const notificationDelivery = defineTable({
  id: v.string(),
  org_id: nullableString,
  kind: v.string(),
  channel: v.string(),
  recipient: v.string(),
  subject: v.string(),
  body: v.string(),
  status: v.string(),
  provider: nullableString,
  provider_message_id: nullableString,
  attempts: v.number(),
  last_error: nullableString,
  scheduled_for: nullableIso,
  sent_at: nullableIso,
  dedupe_key: nullableString,
  created_at: iso,
  updated_at: iso,
})
  .index('by_uuid', ['id'])
  .index('by_org', ['org_id'])
  .index('by_status', ['status'])
  .index('by_org_dedupe', ['org_id', 'dedupe_key'])
  .index('by_created_at', ['created_at']);

const billingCustomer = defineTable({
  id: v.string(),
  org_id: v.string(),
  provider: v.string(),
  external_customer_id: nullableString,
  email: nullableString,
  status: v.string(),
  created_at: iso,
  updated_at: iso,
})
  .index('by_uuid', ['id'])
  .index('by_org', ['org_id'])
  .index('by_external', ['provider', 'external_customer_id']);

const subscription = defineTable({
  id: v.string(),
  org_id: v.string(),
  customer_id: v.string(),
  provider: v.string(),
  external_subscription_id: nullableString,
  plan: v.string(),
  status: v.string(),
  trial_ends_at: nullableIso,
  current_period_start: nullableIso,
  current_period_end: nullableIso,
  cancel_at: nullableIso,
  canceled_at: nullableIso,
  created_at: iso,
  updated_at: iso,
})
  .index('by_uuid', ['id'])
  .index('by_org', ['org_id'])
  .index('by_customer', ['customer_id'])
  .index('by_external', ['provider', 'external_subscription_id']);

const planLimit = defineTable({
  id: v.string(),
  plan: v.string(),
  feature: v.string(),
  limit_value: nullableNumber,
  unit: v.string(),
  created_at: iso,
  updated_at: iso,
})
  .index('by_uuid', ['id'])
  .index('by_plan', ['plan'])
  .index('by_plan_feature', ['plan', 'feature']);

const billingInvoice = defineTable({
  id: v.string(),
  org_id: v.string(),
  customer_id: v.string(),
  provider: v.string(),
  external_invoice_id: v.string(),
  number: nullableString,
  status: v.string(),
  amount_due_cents: v.number(),
  amount_paid_cents: v.number(),
  currency: v.string(),
  hosted_invoice_url: nullableString,
  due_at: nullableIso,
  paid_at: nullableIso,
  created_at: iso,
  updated_at: iso,
})
  .index('by_uuid', ['id'])
  .index('by_org', ['org_id'])
  .index('by_customer', ['customer_id'])
  .index('by_external', ['provider', 'external_invoice_id']);

const usageEvent = defineTable({
  id: v.string(),
  org_id: v.string(),
  feature: v.string(),
  quantity: v.number(),
  unit: v.string(),
  source: v.string(),
  metadata: any,
  occurred_at: iso,
  created_at: iso,
})
  .index('by_uuid', ['id'])
  .index('by_org', ['org_id'])
  .index('by_org_feature', ['org_id', 'feature'])
  .index('by_org_occurred', ['org_id', 'occurred_at']);

const exportJob = defineTable({
  id: v.string(),
  org_id: v.string(),
  type: v.string(),
  format: v.string(),
  period: nullableString,
  status: v.string(),
  params: any,
  row_count: nullableNumber,
  file_ref: nullableString,
  error: nullableString,
  requested_by: nullableString,
  created_at: iso,
  started_at: nullableIso,
  completed_at: nullableIso,
})
  .index('by_uuid', ['id'])
  .index('by_org', ['org_id'])
  .index('by_org_status', ['org_id', 'status'])
  .index('by_created_at', ['created_at']);

const consentRecord = defineTable({
  id: v.string(),
  org_id: nullableString,
  subject_type: v.string(),
  subject_id: v.string(),
  kind: v.string(),
  granted: v.boolean(),
  source: nullableString,
  captured_at: iso,
  revoked_at: nullableIso,
  created_at: iso,
})
  .index('by_uuid', ['id'])
  .index('by_org', ['org_id'])
  .index('by_subject', ['subject_type', 'subject_id'])
  .index('by_org_kind', ['org_id', 'kind'])
  .index('by_created_at', ['created_at']);

const dataSubjectRequest = defineTable({
  id: v.string(),
  org_id: v.string(),
  subject_type: v.string(),
  subject_id: nullableString,
  email: nullableString,
  type: v.string(),
  status: v.string(),
  notes: nullableString,
  due_at: nullableIso,
  requested_at: iso,
  completed_at: nullableIso,
  created_at: iso,
  updated_at: iso,
})
  .index('by_uuid', ['id'])
  .index('by_org', ['org_id'])
  .index('by_org_status', ['org_id', 'status'])
  .index('by_email', ['email'])
  .index('by_created_at', ['created_at']);

const closePeriod = defineTable({
  id: v.string(),
  org_id: v.string(),
  period_type: v.string(),
  period_key: v.string(),
  status: v.string(),
  totals: any,
  job_ids: v.array(v.string()),
  batch_id: nullableString,
  change_order_ids: v.array(v.string()),
  closed_by: nullableString,
  closed_at: iso,
  reopened_by: nullableString,
  reopened_at: nullableIso,
  notes: nullableString,
  created_at: iso,
  updated_at: iso,
})
  .index('by_uuid', ['id'])
  .index('by_org', ['org_id'])
  .index('by_org_period', ['org_id', 'period_type', 'period_key'])
  .index('by_org_status', ['org_id', 'status']);

const writeBackBatch = defineTable({
  id: v.string(),
  batch_id: v.string(),
  org_id: v.string(),
  trigger: v.string(),
  execution_mode: v.string(),
  status: v.string(),
  total_cents: v.number(),
  entry_count: v.number(),
  succeeded_count: v.number(),
  failed_count: v.number(),
  capability: any,
  created_by: nullableString,
  sent_at: nullableIso,
  recalled_at: nullableIso,
  created_at: iso,
  updated_at: iso,
})
  .index('by_uuid', ['id'])
  .index('by_org', ['org_id'])
  .index('by_batch_id', ['batch_id'])
  .index('by_org_status', ['org_id', 'status'])
  .index('by_created_at', ['created_at']);

const writeBackBatchItem = defineTable({
  id: v.string(),
  org_id: v.string(),
  batch_id: v.string(),
  write_back_id: nullableString,
  cost_record_id: v.string(),
  status: v.string(),
  external_id: nullableString,
  amount_cents: v.number(),
  vendor: nullableString,
  incurred_on: nullableIso,
  error: nullableString,
  created_at: iso,
  updated_at: iso,
})
  .index('by_uuid', ['id'])
  .index('by_org', ['org_id'])
  .index('by_batch', ['batch_id'])
  .index('by_write_back', ['write_back_id'])
  .index('by_cost_record', ['cost_record_id']);

const platformAdmin = defineTable({
  id: v.string(),
  email: v.string(),
  email_lower: v.string(),
  token_hash: v.string(),
  status: v.string(),
  created_at: iso,
  last_seen_at: nullableIso,
})
  .index('by_uuid', ['id'])
  .index('by_email_lower', ['email_lower'])
  .index('by_token_hash', ['token_hash']);

const landingLead = defineTable({
  id: v.string(),
  name: v.string(),
  email: v.string(),
  email_lower: v.string(),
  company: nullableString,
  phone_e164: nullableString,
  trade: nullableString,
  message: nullableString,
  source: v.string(),
  landing_path: nullableString,
  referrer: nullableString,
  utm_source: nullableString,
  utm_medium: nullableString,
  utm_campaign: nullableString,
  utm_content: nullableString,
  utm_term: nullableString,
  consent_marketing: v.boolean(),
  consent_at: nullableIso,
  status: v.string(),
  admin_notes: v.optional(nullableString),
  owner_user_id: nullableString,
  last_contacted_at: nullableIso,
  converted_org_id: nullableString,
  created_at: iso,
  updated_at: iso,
})
  .index('by_uuid', ['id'])
  .index('by_email_lower', ['email_lower'])
  .index('by_status', ['status'])
  .index('by_created_at', ['created_at']);

const landingLeadEvent = defineTable({
  id: v.string(),
  lead_id: v.string(),
  type: v.string(),
  actor_type: v.string(),
  actor_id: nullableString,
  detail: any,
  created_at: iso,
})
  .index('by_lead', ['lead_id'])
  .index('by_created_at', ['created_at']);

export default defineSchema({
  org,
  app_user: appUser,
  membership,
  auth_session: authSession,
  org_onboarding: orgOnboarding,
  connection,
  connection_credential: connectionCredential,
  sync_cursor: syncCursor,
  sync_run: syncRun,
  oauth_state: oauthState,
  webhook_event: webhookEvent,
  provider_payload: providerPayload,
  customer,
  property,
  worker,
  job,
  owner_flag: ownerFlag,
  job_visit: jobVisit,
  visit_assignment: visitAssignment,
  job_worker_day: jobWorkerDay,
  estimate_line: estimateLine,
  change_order: changeOrder,
  vendor,
  time_entry: timeEntry,
  cost_record: costRecord,
  cost_record_line: costRecordLine,
  attachment,
  cost_allocation: costAllocation,
  cost_record_link: costRecordLink,
  channel_message: channelMessage,
  channel_pending_confirm: channelPendingConfirm,
  match_candidate: matchCandidate,
  match_decision: matchDecision,
  org_settings: orgSettings,
  alert,
  write_back: writeBack,
  outbox,
  audit_log: auditLog,
  job_cost_summary: jobCostSummary,
  membership_invite: membershipInvite,
  auth_token: authToken,
  auth_event: authEvent,
  worker_invite: workerInvite,
  notification_delivery: notificationDelivery,
  billing_customer: billingCustomer,
  subscription,
  plan_limit: planLimit,
  billing_invoice: billingInvoice,
  usage_event: usageEvent,
  export_job: exportJob,
  consent_record: consentRecord,
  data_subject_request: dataSubjectRequest,
  close_period: closePeriod,
  write_back_batch: writeBackBatch,
  write_back_batch_item: writeBackBatchItem,
  platform_admin: platformAdmin,
  landing_lead: landingLead,
  landing_lead_event: landingLeadEvent,
});
