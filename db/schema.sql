-- TradeLedger canonical schema (PostgreSQL 15+)
-- Baseline migration. Money is stored in minor units (cents) as bigint.
-- Every tenant-owned table carries org_id so row level security can be applied uniformly.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------

create type provider as enum (
  'jobber', 'housecall_pro', 'servicetitan', 'quickbooks', 'capture', 'manual'
);

create type connection_status as enum (
  'pending', 'active', 'needs_reauth', 'revoked', 'error'
);

create type cost_source as enum ('fsm', 'qbo', 'capture', 'manual');

create type cost_type as enum ('material', 'labour', 'subcontractor', 'equipment', 'other');

create type cost_status as enum ('unmatched', 'proposed', 'matched', 'disputed', 'ignored', 'superseded');

create type estimate_line_type as enum ('material', 'labour', 'other');

create type change_order_status as enum ('draft', 'sent', 'approved', 'declined');

create type job_status as enum (
  'unscheduled', 'scheduled', 'in_progress', 'completed', 'cancelled', 'archived'
);

create type match_action as enum (
  'auto_propose', 'confirm', 'reassign', 'split', 'dismiss', 'reject'
);

create type alert_type as enum (
  'unmatched_expense', 'missing_receipt', 'margin_deterioration', 'unbilled_extra', 'duplicate'
);

create type alert_state as enum ('open', 'acknowledged', 'resolved', 'snoozed');

create type alert_severity as enum ('low', 'medium', 'high');

create type attachment_status as enum ('uploaded', 'extracting', 'extracted', 'failed');

create type writeback_status as enum (
  'pending', 'approved', 'sent', 'succeeded', 'failed', 'needs_manual'
);

create type webhook_status as enum ('received', 'queued', 'processed', 'failed', 'ignored');

create type sync_mode as enum ('backfill', 'incremental', 'reconcile', 'webhook');

create type member_role as enum ('owner', 'office', 'bookkeeper', 'technician');

create type cost_link_type as enum ('same_expense', 'refund_of');
create type cost_link_state as enum ('proposed', 'confirmed', 'rejected');

create type channel_kind as enum ('sms', 'whatsapp');

create type duplicate_mode as enum ('auto', 'confirm');

create type write_off_mode as enum ('ignore', 'write_off');

create type batch_mode as enum ('manual', 'auto_on_close');

-- ---------------------------------------------------------------------------
-- Tenancy and identity
-- ---------------------------------------------------------------------------

create table org (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  timezone text not null default 'America/New_York',
  currency char(3) not null default 'USD',
  plan text,
  -- Default fully loaded hourly labour cost. Providers rarely supply one, so
  -- this is the fallback behind worker and time entry rates.
  loaded_rate_cents int check (loaded_rate_cents > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table app_user (
  id uuid primary key default gen_random_uuid(),
  email text not null unique,
  name text not null,
  -- scrypt hash: scrypt$N$r$p$salt$hash (base64url). Never store the password.
  password_hash text not null,
  created_at timestamptz not null default now()
);

create unique index app_user_email_lower_idx on app_user (lower(email));

create table membership (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references org (id) on delete cascade,
  user_id uuid not null references app_user (id) on delete cascade,
  role member_role not null,
  created_at timestamptz not null default now(),
  unique (org_id, user_id)
);

-- Opaque browser sessions. The cookie holds a random token; only its SHA-256
-- hash is stored. A session is pinned to one active org; switching orgs
-- rotates the token. auth_session is tenant-scoped for RLS, with an explicit
-- lookup policy so the token can be resolved before the org is known.
create table auth_session (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references org (id) on delete cascade,
  user_id uuid not null references app_user (id) on delete cascade,
  token_hash text not null unique,
  user_agent text,
  ip text,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz
);

create index auth_session_user_idx on auth_session (user_id, revoked_at);
create index auth_session_expiry_idx on auth_session (expires_at);

-- First-run checklist. Signup creates a pending row; orgs that predate
-- onboarding have no row and are treated as already complete.
create table org_onboarding (
  org_id uuid primary key references org (id) on delete cascade,
  employee_count int check (employee_count is null or (employee_count > 0 and employee_count <= 100000)),
  company_status text not null default 'pending'
    check (company_status in ('pending', 'completed', 'skipped')),
  company_completed_at timestamptz,
  jobber_status text not null default 'pending'
    check (jobber_status in ('pending', 'completed', 'skipped')),
  quickbooks_status text not null default 'pending'
    check (quickbooks_status in ('pending', 'completed', 'skipped')),
  whatsapp_status text not null default 'pending'
    check (whatsapp_status in ('pending', 'completed', 'skipped')),
  whatsapp_number text,
  team_status text not null default 'pending'
    check (team_status in ('pending', 'completed', 'skipped')),
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Integrations
-- ---------------------------------------------------------------------------

create table connection (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references org (id) on delete cascade,
  provider provider not null,
  external_account_id text not null,
  display_name text,
  status connection_status not null default 'pending',
  scopes text[] not null default '{}',
  api_version text,
  -- Capability probe results, e.g. {"write_expense": false, "attach_receipt": false}
  capabilities jsonb not null default '{}'::jsonb,
  connected_at timestamptz,
  last_synced_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, provider, external_account_id)
);

create table connection_credential (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references org (id) on delete cascade,
  connection_id uuid not null references connection (id) on delete cascade,
  key_version int not null,
  access_token_ciphertext bytea not null,
  refresh_token_ciphertext bytea,
  access_token_expires_at timestamptz,
  refresh_token_expires_at timestamptz,
  rotated_at timestamptz,
  created_at timestamptz not null default now(),
  unique (connection_id)
);

create table sync_cursor (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references org (id) on delete cascade,
  connection_id uuid not null references connection (id) on delete cascade,
  resource text not null,
  cursor jsonb not null default '{}'::jsonb,
  last_run_at timestamptz,
  last_success_at timestamptz,
  status text not null default 'idle',
  unique (connection_id, resource)
);

create table sync_run (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references org (id) on delete cascade,
  connection_id uuid not null references connection (id) on delete cascade,
  resource text not null,
  mode sync_mode not null,
  status text not null default 'running',
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  stats jsonb not null default '{}'::jsonb,
  error text
);

-- PKCE state for an in-flight OAuth authorization. Short lived, single use.
create table oauth_state (
  state text primary key,
  org_id uuid not null references org (id) on delete cascade,
  provider provider not null,
  code_verifier text not null,
  redirect_uri text not null,
  -- Where the browser returns after the callback. Always an app-relative path.
  return_to text not null default '/app/connections',
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '10 minutes'
);

create index oauth_state_expiry_idx on oauth_state (expires_at);

-- Inbox for provider webhooks. Intake is service-role only, so org_id may be
-- null for a short window until the connection is resolved.
create table webhook_event (
  id uuid primary key default gen_random_uuid(),
  org_id uuid references org (id) on delete cascade,
  connection_id uuid references connection (id) on delete set null,
  provider provider not null,
  topic text not null,
  external_item_id text,
  occurred_at timestamptz,
  dedupe_key text not null,
  signature_valid boolean not null,
  payload jsonb not null,
  status webhook_status not null default 'received',
  attempts int not null default 0,
  last_error text,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  unique (provider, dedupe_key)
);

-- Last payload seen per external object: replay and adapter debugging.
create table provider_payload (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references org (id) on delete cascade,
  provider provider not null,
  object_type text not null,
  external_id text not null,
  payload jsonb not null,
  fetched_at timestamptz not null default now(),
  unique (org_id, provider, object_type, external_id)
);

-- ---------------------------------------------------------------------------
-- Domain
-- ---------------------------------------------------------------------------

create table customer (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references org (id) on delete cascade,
  source_provider provider not null,
  source_external_id text not null,
  display_name text not null,
  email text,
  phone text,
  qbo_customer_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, source_provider, source_external_id)
);

create table property (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references org (id) on delete cascade,
  source_provider provider not null,
  source_external_id text not null,
  customer_id uuid references customer (id) on delete set null,
  line1 text,
  line2 text,
  city text,
  region text,
  postal_code text,
  country char(2),
  latitude numeric(9, 6),
  longitude numeric(9, 6),
  unique (org_id, source_provider, source_external_id)
);

create table worker (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references org (id) on delete cascade,
  source_provider provider not null,
  source_external_id text not null,
  display_name text not null,
  is_active boolean not null default true,
  -- Fully loaded hourly cost used to price labour records.
  loaded_rate_cents int check (loaded_rate_cents > 0),
  qbo_employee_id text,
  -- E.164 number used to identify the sender on SMS and WhatsApp.
  phone_e164 text,
  -- Channel the office prefers for invites and reminders.
  preferred_channel channel_kind not null default 'sms',
  unique (org_id, source_provider, source_external_id)
);

create unique index worker_phone_uidx on worker (org_id, phone_e164)
  where phone_e164 is not null;

create table job (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references org (id) on delete cascade,
  source_provider provider not null,
  source_external_id text not null,
  job_number text,
  title text,
  -- User-editable label and short reference. The provider title and job number
  -- stay untouched; the UI resolves display_name -> title -> job_number.
  display_name text,
  reference text,
  status job_status not null default 'scheduled',
  raw_status text,
  job_type text,
  customer_id uuid references customer (id) on delete set null,
  property_id uuid references property (id) on delete set null,
  start_at timestamptz,
  end_at timestamptz,
  completed_at timestamptz,
  quoted_total_cents bigint,
  invoiced_total_cents bigint not null default 0,
  currency char(3) not null default 'USD',
  qbo_project_id text,
  source_updated_at timestamptz,
  synced_at timestamptz not null default now(),
  data_hash text,
  raw jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, org_id),
  unique (org_id, source_provider, source_external_id)
);

-- A short owner note pinned to a job. These are operational flags, not alerts:
-- they stay visible until the office resolves them.
create table owner_flag (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references org (id) on delete cascade,
  job_id uuid not null,
  body text not null check (char_length(btrim(body)) between 1 and 500),
  created_by uuid references app_user (id) on delete set null,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  foreign key (job_id, org_id) references job (id, org_id) on delete cascade
);

create table job_visit (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references org (id) on delete cascade,
  job_id uuid not null,
  source_provider provider not null,
  source_external_id text not null,
  start_at timestamptz,
  end_at timestamptz,
  status text,
  property_id uuid references property (id) on delete set null,
  unique (id, org_id),
  unique (org_id, source_provider, source_external_id),
  foreign key (job_id, org_id) references job (id, org_id) on delete cascade
);

create table visit_assignment (
  visit_id uuid not null references job_visit (id) on delete cascade,
  worker_id uuid not null references worker (id) on delete cascade,
  org_id uuid not null references org (id) on delete cascade,
  primary key (visit_id, worker_id)
);

-- Precomputed "who was on which job on which day" used by the matcher.
create table job_worker_day (
  org_id uuid not null references org (id) on delete cascade,
  job_id uuid not null,
  worker_id uuid not null references worker (id) on delete cascade,
  work_date date not null,
  minutes int not null default 0,
  source text not null default 'visit',
  primary key (job_id, worker_id, work_date),
  foreign key (job_id, org_id) references job (id, org_id) on delete cascade
);

create table estimate_line (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references org (id) on delete cascade,
  job_id uuid not null,
  source_provider provider not null,
  source_external_id text,
  line_type estimate_line_type not null,
  description text,
  quantity numeric(12, 3),
  unit text,
  unit_cost_cents bigint,
  unit_price_cents bigint,
  total_cents bigint not null default 0,
  category text,
  item_external_id text,
  foreign key (job_id, org_id) references job (id, org_id) on delete cascade
);

create table change_order (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references org (id) on delete cascade,
  job_id uuid not null,
  source_provider provider,
  source_external_id text,
  number text,
  description text,
  amount_cents bigint not null default 0,
  status change_order_status not null default 'draft',
  approved_at timestamptz,
  raw jsonb,
  created_at timestamptz not null default now(),
  foreign key (job_id, org_id) references job (id, org_id) on delete cascade
);

create table vendor (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references org (id) on delete cascade,
  name text not null,
  normalized_name text not null,
  default_cost_type cost_type not null default 'material',
  qbo_vendor_id text,
  unique (org_id, normalized_name)
);

-- Labour. Kept separate from cost_record because its natural key and pricing
-- model differ (minutes x loaded rate, not a receipt total).
create table time_entry (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references org (id) on delete cascade,
  job_id uuid,
  worker_id uuid references worker (id) on delete set null,
  source_provider provider,
  source_external_id text,
  work_date date not null,
  started_at timestamptz,
  ended_at timestamptz,
  minutes int not null check (minutes >= 0),
  bill_rate_cents int,
  loaded_rate_cents int,
  currency char(3) not null default 'USD',
  status cost_status not null default 'unmatched',
  confidence numeric(4, 3) check (confidence between 0 and 1),
  ingest_key text not null,
  raw jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, ingest_key),
  foreign key (job_id, org_id) references job (id, org_id) on delete restrict
);

-- ---------------------------------------------------------------------------
-- Costs
-- ---------------------------------------------------------------------------

create table cost_record (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references org (id) on delete cascade,
  source cost_source not null,
  source_provider provider,
  source_external_id text,
  cost_type cost_type not null default 'material',
  status cost_status not null default 'unmatched',
  amount_cents bigint not null check (amount_cents >= 0),
  allocated_cents bigint not null default 0 check (allocated_cents >= 0),
  currency char(3) not null default 'USD',
  vendor_id uuid references vendor (id) on delete set null,
  vendor_name_raw text,
  description text,
  incurred_on date not null,
  confidence numeric(4, 3) check (confidence between 0 and 1),
  match_method text,
  -- Set when this record is the weaker half of a confirmed duplicate pair.
  superseded_by_id uuid references cost_record (id) on delete set null,
  -- Idempotency key for ingestion (provider id, or receipt sha256). Not a
  -- business duplicate key: identical purchases from two sources must both land.
  ingest_key text not null,
  created_by uuid references app_user (id) on delete set null,
  raw jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, org_id),
  unique (org_id, ingest_key),
  check (allocated_cents <= amount_cents)
);

create unique index cost_record_source_uidx
  on cost_record (org_id, source_provider, source_external_id)
  where source_external_id is not null;

create table cost_record_line (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references org (id) on delete cascade,
  cost_record_id uuid not null references cost_record (id) on delete cascade,
  line_no int not null default 1,
  description text,
  quantity numeric(12, 3),
  unit text,
  unit_price_cents bigint,
  amount_cents bigint not null default 0,
  category text,
  item_external_id text
);

create table attachment (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references org (id) on delete cascade,
  cost_record_id uuid references cost_record (id) on delete set null,
  source cost_source not null default 'capture',
  storage_key text not null,
  content_type text not null,
  size_bytes bigint not null check (size_bytes >= 0),
  sha256 char(64) not null,
  extraction_status attachment_status not null default 'uploaded',
  extracted jsonb,
  extraction_model text,
  extracted_at timestamptz,
  uploaded_by uuid references app_user (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (org_id, sha256)
);

-- Allocation is the only link between a cost and a job. One row for the common
-- single-job confirm, several rows when the office splits a purchase.
create table cost_allocation (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references org (id) on delete cascade,
  cost_record_id uuid not null,
  job_id uuid not null,
  amount_cents bigint not null check (amount_cents > 0),
  created_by uuid references app_user (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (org_id, cost_record_id, job_id),
  foreign key (cost_record_id, org_id) references cost_record (id, org_id) on delete cascade,
  foreign key (job_id, org_id) references job (id, org_id) on delete restrict
);

-- Two records that describe the same real expense (a Jobber expense and the
-- QuickBooks purchase for the same supply run). The weaker record is superseded
-- so aggregates count the money once.
create table cost_record_link (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references org (id) on delete cascade,
  primary_cost_record_id uuid not null,
  duplicate_cost_record_id uuid not null,
  link_type cost_link_type not null default 'same_expense',
  state cost_link_state not null default 'confirmed',
  confidence numeric(4, 3) check (confidence between 0 and 1),
  detected_by text not null check (detected_by in ('auto', 'user')),
  decided_by uuid references app_user (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (org_id, primary_cost_record_id, duplicate_cost_record_id),
  check (primary_cost_record_id <> duplicate_cost_record_id),
  foreign key (primary_cost_record_id, org_id) references cost_record (id, org_id) on delete cascade,
  foreign key (duplicate_cost_record_id, org_id) references cost_record (id, org_id) on delete cascade
);

-- ---------------------------------------------------------------------------
-- Channels: SMS and WhatsApp capture
-- ---------------------------------------------------------------------------

create table channel_message (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references org (id) on delete cascade,
  channel channel_kind not null,
  direction text not null check (direction in ('inbound', 'outbound')),
  external_id text,
  worker_id uuid references worker (id) on delete set null,
  from_number text,
  to_number text,
  body text,
  media_count int not null default 0,
  media_refs jsonb not null default '[]'::jsonb,
  cost_record_id uuid references cost_record (id) on delete set null,
  status text not null default 'received'
    check (status in ('received', 'processed', 'rejected', 'failed')),
  error text,
  payload jsonb,
  received_at timestamptz not null default now(),
  unique (channel, external_id)
);

-- One open question per number. Kept in the database so a restart does not
-- lose the "reply Y" context.
create table channel_pending_confirm (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references org (id) on delete cascade,
  channel channel_kind not null,
  worker_id uuid references worker (id) on delete cascade,
  phone_e164 text not null,
  cost_record_id uuid not null references cost_record (id) on delete cascade,
  state text not null default 'awaiting_job'
    check (state in ('awaiting_amount', 'awaiting_job')),
  candidates jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '2 hours',
  unique (channel, phone_e164)
);

-- ---------------------------------------------------------------------------
-- Matching
-- ---------------------------------------------------------------------------

create table match_candidate (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references org (id) on delete cascade,
  cost_record_id uuid not null references cost_record (id) on delete cascade,
  job_id uuid not null references job (id) on delete cascade,
  rank int not null,
  score numeric(5, 4) not null check (score between 0 and 1),
  signals jsonb not null default '{}'::jsonb,
  model_version text not null,
  created_at timestamptz not null default now(),
  unique (cost_record_id, job_id, model_version)
);

create table match_decision (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references org (id) on delete cascade,
  cost_record_id uuid not null references cost_record (id) on delete cascade,
  action match_action not null,
  chosen_job_id uuid references job (id) on delete set null,
  allocations jsonb,
  candidate_snapshot jsonb not null default '[]'::jsonb,
  features jsonb not null default '{}'::jsonb,
  model_version text,
  decided_by_type text not null check (decided_by_type in ('user', 'technician', 'system')),
  decided_by uuid references app_user (id) on delete set null,
  decided_at timestamptz not null default now(),
  supersedes_id uuid references match_decision (id) on delete set null
);

-- ---------------------------------------------------------------------------
-- Alerts
-- ---------------------------------------------------------------------------

-- One settings row per org. Options live here so the office can choose the
-- behaviour it wants instead of the code hard-coding it.
create table org_settings (
  org_id uuid primary key references org (id) on delete cascade,
  -- duplicates
  duplicate_mode duplicate_mode not null default 'confirm',
  duplicate_window_days int not null default 3,
  -- matching
  auto_propose_enabled boolean not null default true,
  auto_propose_threshold numeric(4, 3) not null default 0.900,
  ask_threshold numeric(4, 3) not null default 0.550,
  -- alerts and reminders
  unmatched_after_hours int not null default 24,
  receipt_required_above_cents bigint not null default 5000,
  margin_deterioration_pct numeric(5, 2) not null default 80,
  quiet_hours_start time not null default '19:00',
  quiet_hours_end time not null default '07:00',
  reminders_per_day int not null default 1,
  notification_kinds jsonb not null default '{}'::jsonb,
  -- write-off and close
  write_off_mode write_off_mode not null default 'write_off',
  write_off_requires_reason boolean not null default true,
  batch_mode batch_mode not null default 'manual',
  -- channels
  default_channel channel_kind not null default 'sms',
  sms_enabled boolean not null default true,
  whatsapp_enabled boolean not null default true,
  updated_by uuid references app_user (id) on delete set null,
  updated_at timestamptz not null default now(),
  check (ask_threshold <= auto_propose_threshold),
  check (reminders_per_day >= 0)
);

create table alert (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references org (id) on delete cascade,
  type alert_type not null,
  severity alert_severity not null default 'medium',
  state alert_state not null default 'open',
  job_id uuid references job (id) on delete cascade,
  cost_record_id uuid references cost_record (id) on delete cascade,
  time_entry_id uuid references time_entry (id) on delete cascade,
  dedupe_key text not null,
  title text not null,
  detail jsonb not null default '{}'::jsonb,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  acknowledged_by uuid references app_user (id) on delete set null,
  acknowledged_at timestamptz,
  resolved_at timestamptz,
  unique (org_id, dedupe_key)
);

-- ---------------------------------------------------------------------------
-- Write-back and outbox
-- ---------------------------------------------------------------------------

create table write_back (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references org (id) on delete cascade,
  cost_record_id uuid not null references cost_record (id) on delete cascade,
  target_provider provider not null,
  operation text not null,
  idempotency_key text not null,
  request jsonb,
  status writeback_status not null default 'pending',
  external_id text,
  external_sync_token text,
  attempts int not null default 0,
  last_error text,
  approved_by uuid references app_user (id) on delete set null,
  approved_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (org_id, idempotency_key)
);

create table outbox (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references org (id) on delete cascade,
  aggregate_type text not null,
  aggregate_id uuid not null,
  event_type text not null,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'pending' check (status in ('pending', 'dispatched', 'failed')),
  attempts int not null default 0,
  available_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  dispatched_at timestamptz,
  last_error text
);

-- ---------------------------------------------------------------------------
-- Audit
-- ---------------------------------------------------------------------------

create table audit_log (
  id bigint generated always as identity primary key,
  org_id uuid not null references org (id) on delete cascade,
  actor_type text not null check (actor_type in ('user', 'technician', 'system', 'integration')),
  actor_id uuid,
  action text not null,
  entity_type text not null,
  entity_id uuid,
  before jsonb,
  after jsonb,
  request_id text,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Indexes for the hot paths
-- ---------------------------------------------------------------------------

create index cost_record_queue_idx
  on cost_record (org_id, status, incurred_on desc)
  where status in ('unmatched', 'proposed');

create index cost_record_vendor_idx on cost_record (org_id, vendor_id, incurred_on desc);
create index cost_record_duplicate_idx on cost_record (org_id, amount_cents, incurred_on)
  where superseded_by_id is null;
create index cost_record_link_duplicate_idx on cost_record_link (duplicate_cost_record_id);
create index channel_message_worker_idx on channel_message (org_id, worker_id, received_at desc);
create index channel_pending_expiry_idx on channel_pending_confirm (expires_at);
create index cost_record_type_idx on cost_record (org_id, cost_type, incurred_on desc);

create index time_entry_queue_idx
  on time_entry (org_id, status, work_date desc)
  where status in ('unmatched', 'proposed');

create index time_entry_job_idx on time_entry (job_id, work_date);

create index cost_allocation_job_idx on cost_allocation (job_id);
create index cost_record_line_record_idx on cost_record_line (cost_record_id);
create index estimate_line_job_idx on estimate_line (job_id, line_type);
create index change_order_job_idx on change_order (job_id, status);
create index owner_flag_job_idx on owner_flag (org_id, job_id, created_at desc);
create index job_visit_job_idx on job_visit (job_id, start_at);
create index job_open_idx on job (org_id, status) where status in ('scheduled', 'in_progress');
create index job_completed_idx on job (org_id, completed_at desc);
-- A user-chosen short reference must be unique within the org when set.
create unique index job_reference_uidx on job (org_id, reference)
  where reference is not null;
create index job_worker_day_lookup_idx on job_worker_day (org_id, worker_id, work_date);

create index webhook_event_backlog_idx
  on webhook_event (received_at)
  where status in ('received', 'failed');

create index webhook_event_connection_idx on webhook_event (connection_id, received_at desc);
create index alert_open_idx on alert (org_id, state, severity) where state = 'open';
create index outbox_pending_idx on outbox (available_at) where status = 'pending';
create index write_back_pending_idx on write_back (org_id, status) where status in ('pending', 'approved');
create index audit_log_entity_idx on audit_log (org_id, entity_type, entity_id, created_at desc);
create index match_candidate_record_idx on match_candidate (cost_record_id, rank);
create index match_decision_record_idx on match_decision (cost_record_id, decided_at desc);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create function set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end
$$;

create trigger org_set_updated_at before update on org
  for each row execute function set_updated_at();
create trigger customer_set_updated_at before update on customer
  for each row execute function set_updated_at();
create trigger job_set_updated_at before update on job
  for each row execute function set_updated_at();
create trigger time_entry_set_updated_at before update on time_entry
  for each row execute function set_updated_at();
create trigger cost_record_set_updated_at before update on cost_record
  for each row execute function set_updated_at();
create trigger connection_set_updated_at before update on connection
  for each row execute function set_updated_at();
create trigger org_settings_set_updated_at before update on org_settings
  for each row execute function set_updated_at();
create trigger org_onboarding_set_updated_at before update on org_onboarding
  for each row execute function set_updated_at();

create function app_current_org() returns uuid
language sql stable as $$
  select nullif(current_setting('app.org_id', true), '')::uuid
$$;

create function forbid_mutation() returns trigger
language plpgsql as $$
begin
  raise exception '% is append-only', tg_table_name;
end
$$;

create trigger audit_log_append_only before update or delete on audit_log
  for each row execute function forbid_mutation();
create trigger match_decision_append_only before update or delete on match_decision
  for each row execute function forbid_mutation();

-- ---------------------------------------------------------------------------
-- Cost allocation invariants
--   * allocated_cents tracks the sum of allocations
--   * status follows the allocation state unless a human set disputed/ignored
--   * over-allocation is rejected
--   * the affected job's summary is refreshed
-- ---------------------------------------------------------------------------

create function sync_cost_record_allocation() returns trigger
language plpgsql as $$
declare
  v_cost_id uuid;
  v_allocated bigint;
  v_amount bigint;
  v_status cost_status;
begin
  v_cost_id := coalesce(new.cost_record_id, old.cost_record_id);

  select coalesce(sum(amount_cents), 0) into v_allocated
  from cost_allocation where cost_record_id = v_cost_id;

  select amount_cents, status into v_amount, v_status
  from cost_record where id = v_cost_id for update;

  if v_allocated > v_amount then
    raise exception 'allocation of % exceeds cost record amount % for %',
      v_allocated, v_amount, v_cost_id;
  end if;

  update cost_record
     set allocated_cents = v_allocated,
         status = case
           when v_status in ('disputed', 'ignored', 'superseded') then v_status
           when v_allocated = v_amount then 'matched'::cost_status
           when v_allocated > 0 then 'proposed'::cost_status
           else 'unmatched'::cost_status
         end,
         updated_at = now()
   where id = v_cost_id;

  if tg_op = 'DELETE' then
    perform recompute_job_cost_summary(old.job_id);
  else
    perform recompute_job_cost_summary(new.job_id);
    if tg_op = 'UPDATE' and old.job_id is distinct from new.job_id then
      perform recompute_job_cost_summary(old.job_id);
    end if;
  end if;

  return null;
end
$$;

create trigger cost_allocation_sync
  after insert or update or delete on cost_allocation
  for each row execute function sync_cost_record_allocation();

-- ---------------------------------------------------------------------------
-- Duplicate linking
--   A proposed link waits for a person. A confirmed link supersedes the weaker
--   record so the money is counted once, and job attribution moves to the
--   survivor when it has none of its own. Rejected links stay as history and
--   never supersede anything.
-- ---------------------------------------------------------------------------

create function supersede_cost_record(v_primary uuid, v_duplicate uuid) returns void
language plpgsql as $$
declare
  v_primary_superseded uuid;
begin
  select superseded_by_id into v_primary_superseded from cost_record where id = v_primary;
  if v_primary_superseded is not null then
    raise exception 'cost record % is superseded by % and cannot be primary',
      v_primary, v_primary_superseded;
  end if;

  if exists (select 1 from cost_allocation where cost_record_id = v_duplicate)
     and not exists (select 1 from cost_allocation where cost_record_id = v_primary) then
    update cost_allocation set cost_record_id = v_primary
    where cost_record_id = v_duplicate;
  end if;

  update cost_record
     set superseded_by_id = v_primary,
         status = 'superseded'
   where id = v_duplicate;

  perform recompute_job_cost_summary(ca.job_id)
  from cost_allocation ca where ca.cost_record_id in (v_primary, v_duplicate);
end
$$;

create function restore_superseded_cost_record(v_duplicate uuid) returns void
language plpgsql as $$
begin
  update cost_record
     set superseded_by_id = null,
         status = case
           when allocated_cents = amount_cents and amount_cents > 0 then 'matched'::cost_status
           when allocated_cents > 0 then 'proposed'::cost_status
           else 'unmatched'::cost_status
         end
   where id = v_duplicate and status = 'superseded';

  perform recompute_job_cost_summary(ca.job_id)
  from cost_allocation ca where ca.cost_record_id = v_duplicate;
end
$$;

create function apply_cost_record_link() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    if old.state = 'confirmed' then
      perform restore_superseded_cost_record(old.duplicate_cost_record_id);
    end if;
    return null;
  end if;

  if tg_op = 'UPDATE' then
    if old.primary_cost_record_id is distinct from new.primary_cost_record_id
       or old.duplicate_cost_record_id is distinct from new.duplicate_cost_record_id then
      raise exception 'cost record links are immutable except for state';
    end if;

    if old.state = 'confirmed' and new.state <> 'confirmed' then
      perform restore_superseded_cost_record(old.duplicate_cost_record_id);
    elsif old.state <> 'confirmed' and new.state = 'confirmed' then
      perform supersede_cost_record(new.primary_cost_record_id, new.duplicate_cost_record_id);
    end if;
    return null;
  end if;

  if new.state = 'confirmed' then
    perform supersede_cost_record(new.primary_cost_record_id, new.duplicate_cost_record_id);
  end if;
  return null;
end
$$;

create trigger cost_record_link_apply
  after insert or update or delete on cost_record_link
  for each row execute function apply_cost_record_link();

-- ---------------------------------------------------------------------------
-- Job cost summary
-- ---------------------------------------------------------------------------

create table job_cost_summary (
  job_id uuid primary key references job (id) on delete cascade,
  org_id uuid not null references org (id) on delete cascade,
  estimated_material_cents bigint not null default 0,
  estimated_labour_cents bigint not null default 0,
  known_material_cents bigint not null default 0,
  known_labour_cents bigint not null default 0,
  proposed_cents bigint not null default 0,
  approved_change_order_cents bigint not null default 0,
  variance_cents bigint not null default 0,
  margin_pct numeric(6, 2),
  review_status text not null default 'needs_review'
    check (review_status in ('complete', 'needs_review', 'in_progress')),
  computed_at timestamptz not null default now()
);

-- Every cost line attributable to a job, materials and labour in one shape.
create view job_cost_line with (security_invoker = true) as
  select
    ca.org_id,
    ca.job_id,
    cr.id as cost_record_id,
    null::uuid as time_entry_id,
    cr.cost_type,
    ca.amount_cents,
    cr.currency,
    cr.incurred_on,
    cr.status
  from cost_allocation ca
  join cost_record cr on cr.id = ca.cost_record_id
  where cr.superseded_by_id is null
  union all
  select
    te.org_id,
    te.job_id,
    null::uuid,
    te.id,
    'labour'::cost_type,
    -- Rate precedence: the entry, then the worker, then the org default.
    (round(
      te.minutes::numeric
      * coalesce(te.loaded_rate_cents, w.loaded_rate_cents, o.loaded_rate_cents, 0) / 60
    ))::bigint,
    te.currency,
    te.work_date,
    te.status
  from time_entry te
  join org o on o.id = te.org_id
  left join worker w on w.id = te.worker_id
  where te.job_id is not null;

create function recompute_job_cost_summary(p_job_id uuid) returns void
language plpgsql as $$
declare
  v_org uuid;
  v_job_status job_status;
  v_est_material bigint;
  v_est_labour bigint;
  v_known_material bigint;
  v_known_labour bigint;
  v_proposed bigint;
  v_change_orders bigint;
  v_estimated_total bigint;
  v_known_total bigint;
  v_variance bigint;
  v_margin numeric(6, 2);
  v_review text;
begin
  select org_id, status into v_org, v_job_status from job where id = p_job_id;
  if v_org is null then
    return;
  end if;

  select
    coalesce(sum(total_cents) filter (where line_type = 'material'), 0),
    coalesce(sum(total_cents) filter (where line_type = 'labour'), 0)
  into v_est_material, v_est_labour
  from estimate_line where job_id = p_job_id;

  select
    coalesce(sum(amount_cents) filter (where cost_type = 'material'), 0),
    coalesce(sum(amount_cents) filter (where cost_type = 'labour'), 0)
  into v_known_material, v_known_labour
  from job_cost_line where job_id = p_job_id and status = 'matched';

  -- Costs the matcher believes belong here but nobody has confirmed yet.
  select coalesce(sum(cr.amount_cents), 0) into v_proposed
  from cost_record cr
  join match_candidate mc on mc.cost_record_id = cr.id and mc.rank = 1
  where cr.org_id = v_org
    and cr.status = 'proposed'
    and mc.job_id = p_job_id;

  select coalesce(sum(amount_cents), 0) into v_change_orders
  from change_order where job_id = p_job_id and status = 'approved';

  v_estimated_total := v_est_material + v_est_labour + v_change_orders;
  v_known_total := v_known_material + v_known_labour;
  v_variance := v_estimated_total - v_known_total;
  v_margin := case
    when v_estimated_total > 0 then
      round(((v_estimated_total - v_known_total)::numeric * 100) / v_estimated_total, 2)
    else null
  end;

  v_review := case
    when v_proposed > 0 then 'needs_review'
    when v_job_status = 'completed' and v_known_total > 0 then 'complete'
    else 'in_progress'
  end;

  insert into job_cost_summary (
    job_id, org_id, estimated_material_cents, estimated_labour_cents,
    known_material_cents, known_labour_cents, proposed_cents,
    approved_change_order_cents, variance_cents, margin_pct, review_status, computed_at
  ) values (
    p_job_id, v_org, v_est_material, v_est_labour,
    v_known_material, v_known_labour, v_proposed,
    v_change_orders, v_variance, v_margin, v_review, now()
  )
  on conflict (job_id) do update set
    estimated_material_cents = excluded.estimated_material_cents,
    estimated_labour_cents = excluded.estimated_labour_cents,
    known_material_cents = excluded.known_material_cents,
    known_labour_cents = excluded.known_labour_cents,
    proposed_cents = excluded.proposed_cents,
    approved_change_order_cents = excluded.approved_change_order_cents,
    variance_cents = excluded.variance_cents,
    margin_pct = excluded.margin_pct,
    review_status = excluded.review_status,
    computed_at = excluded.computed_at;
end
$$;

create function time_entry_touch_job_summary() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    perform recompute_job_cost_summary(old.job_id);
  else
    perform recompute_job_cost_summary(new.job_id);
    if tg_op = 'UPDATE' and old.job_id is distinct from new.job_id then
      perform recompute_job_cost_summary(old.job_id);
    end if;
  end if;
  return null;
end
$$;

create trigger time_entry_job_summary
  after insert or update or delete on time_entry
  for each row execute function time_entry_touch_job_summary();

-- A rate change reprices every job the worker touched.
create function worker_rate_touch_job_summary() returns trigger
language plpgsql as $$
declare
  r record;
begin
  if new.loaded_rate_cents is not distinct from old.loaded_rate_cents then
    return null;
  end if;
  for r in
    select distinct job_id from time_entry
    where worker_id = new.id and job_id is not null
  loop
    perform recompute_job_cost_summary(r.job_id);
  end loop;
  return null;
end
$$;

create trigger worker_rate_job_summary
  after update on worker
  for each row execute function worker_rate_touch_job_summary();

-- Org-wide default rate changes are rare, so the settings path calls this
-- instead of a trigger fanning out over every job.
create function recompute_org_job_summaries(p_org_id uuid) returns void
language plpgsql as $$
declare
  r record;
begin
  for r in select id from job where org_id = p_org_id loop
    perform recompute_job_cost_summary(r.id);
  end loop;
end
$$;

create function estimate_change_touch_job_summary() returns trigger
language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    perform recompute_job_cost_summary(old.job_id);
  else
    perform recompute_job_cost_summary(new.job_id);
  end if;
  return null;
end
$$;

create trigger estimate_line_job_summary
  after insert or update or delete on estimate_line
  for each row execute function estimate_change_touch_job_summary();

create trigger change_order_job_summary
  after insert or update or delete on change_order
  for each row execute function estimate_change_touch_job_summary();

-- ---------------------------------------------------------------------------
-- Review queue: one shape for materials and labour
-- ---------------------------------------------------------------------------

create view review_item with (security_invoker = true) as
  select
    cr.org_id,
    'cost_record'::text as item_kind,
    cr.id as item_id,
    cr.status,
    cr.cost_type,
    cr.amount_cents,
    cr.currency,
    cr.incurred_on,
    cr.vendor_name_raw as vendor,
    cr.description,
    cr.source_provider,
    cr.confidence,
    cr.created_at
  from cost_record cr
  where cr.status in ('unmatched', 'proposed')
  union all
  select
    te.org_id,
    'time_entry',
    te.id,
    te.status,
    'labour'::cost_type,
    (round(
      te.minutes::numeric
      * coalesce(te.loaded_rate_cents, w.loaded_rate_cents, o.loaded_rate_cents, 0) / 60
    ))::bigint,
    te.currency,
    te.work_date,
    w.display_name,
    'Labour ' || te.minutes || ' min',
    te.source_provider,
    te.confidence,
    te.created_at
  from time_entry te
  join org o on o.id = te.org_id
  left join worker w on w.id = te.worker_id
  where te.status in ('unmatched', 'proposed');

-- ---------------------------------------------------------------------------
-- Row level security
--   The API connects as a non-owner role and sets app.org_id per transaction.
--   FORCE keeps the owner subject to policies too.
-- ---------------------------------------------------------------------------

do $$
declare
  t record;
begin
  for t in
    select c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    join pg_attribute a on a.attrelid = c.oid
    where n.nspname = 'public'
      and c.relkind = 'r'
      and a.attname = 'org_id'
      and not a.attisdropped
  loop
    execute format('alter table %I enable row level security', t.relname);
    execute format('alter table %I force row level security', t.relname);
    execute format('drop policy if exists tenant_isolation on %I', t.relname);
    execute format(
      'create policy tenant_isolation on %I for all using (org_id = app_current_org()) with check (org_id = app_current_org())',
      t.relname
    );
  end loop;
end
$$;

alter table org enable row level security;
alter table org force row level security;
create policy tenant_isolation on org
  for all using (id = app_current_org()) with check (id = app_current_org());

-- A webhook only carries a phone number, so sender resolution happens before
-- the tenant is known. This narrow read-only policy is the single deliberate
-- cross-tenant exception; the API sets app.channel_lookup for that one query.
create policy channel_sender_lookup on worker
  for select using (current_setting('app.channel_lookup', true) = 'on');

-- A webhook arrives before the tenant is known: it carries a provider account
-- id and nothing else. Intake resolves the connection through this read-only
-- policy, then does all writes inside the tenant transaction.
create policy webhook_intake on connection
  for select using (current_setting('app.webhook_intake', true) = 'on');

-- Session resolution happens before the active org is known. AuthService sets
-- app.session_lookup inside a single transaction, reads the session by token
-- hash, then sets app.org_id before any tenant query. These policies are
-- select-only; they never grant writes.
create policy auth_session_lookup on auth_session
  for select using (current_setting('app.session_lookup', true) = 'on');

create policy auth_org_lookup on org
  for select using (current_setting('app.session_lookup', true) = 'on');

create policy auth_membership_lookup on membership
  for select using (current_setting('app.session_lookup', true) = 'on');
