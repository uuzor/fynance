# Architecture: database and backend model

Design for the cost capture and reconciliation layer described in `idea.md`. Provider findings are in `docs/integrations.md`; the executable schema is `convex/schema.ts`.

> **Migration note:** the runtime store is Convex. The PostgreSQL, RLS and SQL sections below document the original design and remain useful for domain semantics, but `convex/` is the source of truth.

---

## 1. Constraints the research imposes

Four findings shape everything below.

1. **Jobber expenses carry no vendor, no category, no receipt and no line items.** `Expense` is `total`, `date`, `title`, optional `linkedJob`. Vendor attribution and evidence are therefore our data, not something we can mirror. Any model that treats the FSM as the source of cost detail is wrong.
2. **Jobber webhooks are thin and bursty.** The payload has `topic`, `accountId`, `itemId`, `occurredAt` only, delivery is at-least-once, one user action can fire the same topic twice, and the endpoint must answer within one second. Ingestion must be "persist, acknowledge, fetch by id, dedupe".
3. **QuickBooks is the only place we can write a complete cost with evidence.** `Purchase` gives us vendor, account, project and payment type; `Attachable` gives us a receipt with `Category: Receipt`. Write-back goes there first.
4. **Both providers are rate limited in different currencies.** Jobber charges query cost points (10,000 budget, 500/sec restore), QuickBooks charges requests per realm, Housecall Pro returns 429 with `RateLimit-Reset`. The scheduler needs a per-connection budget, not a global concurrency setting.

## 2. System shape

```text
            ┌───────────────────────────┐
 Jobber ───▶│                           │
 QuickBooks │   API (NestJS)            │───┐
 Housecall  │   webhooks + product API  │   │ outbox → queue
            └───────────────────────────┘   │
                                            ▼
            ┌───────────────────────────┐
 PWA ──────▶│   Workers (BullMQ)        │
 Review UI ◀│   fetch, normalize,       │───▶ Convex + object storage
            │   extract, match, alert,  │
            │   write-back              │
            └───────────────────────────┘
```

Read path and write path are separate. Everything entering the system lands in a table first (inbox pattern), then a worker does the network call. Nothing calls a provider from a request handler.

## 3. Database model

`convex/schema.ts` is the source of truth. Apply local changes with:

```bash
npx convex dev --once
npx convex run seed:run
```

The tables and relationships below keep the original names; `convex/lib.ts` holds the shared org-scoped helpers.

### 3.1 Grouping

| Group | Tables |
|---|---|
| Tenancy | `org`, `app_user`, `membership` |
| Integrations | `connection`, `connection_credential`, `sync_cursor`, `sync_run`, `webhook_event`, `provider_payload` |
| Domain | `customer`, `property`, `worker`, `job`, `job_visit`, `visit_assignment`, `job_worker_day`, `estimate_line`, `change_order`, `vendor` |
| Costs | `cost_record`, `cost_record_line`, `attachment`, `cost_allocation`, `cost_record_link`, `time_entry` |
| Channels | `channel_message`, `channel_pending_confirm` |
| Matching | `match_candidate`, `match_decision` |
| Output | `job_cost_summary`, `alert`, `org_settings` |
| Plumbing | `write_back`, `outbox`, `audit_log` |

### 3.2 Decisions that matter

**Allocation table, not `job_id` on the cost.** `idea.md` §5.3 sketched `cost_record.job_id`. The implemented model uses `cost_allocation(cost_record_id, job_id, amount_cents)`. Reason: splitting one supply run across two jobs is a real daily event, and a nullable `job_id` plus a separate split table means two representations of the same fact. One allocation row covers the ordinary case, several cover the split. `cost_record.allocated_cents` and `status` are maintained by trigger so the queue query stays a single indexed scan.

**Labour is its own table.** A timesheet has minutes, a worker, a start and end; a receipt has a vendor, a total and lines. Forcing both into `cost_record` produces a table where half the columns are always null. `time_entry` stays separate and `job_cost_line` unions the two shapes for reporting.

**One real expense, possibly two rows, joined by `cost_record_link`.** The same $480 supply run arrives as a Jobber expense (amount and date only) and as the QuickBooks purchase or the captured receipt. Both rows are stored, then linked: `cost_record_link(primary, duplicate, state)`. A `proposed` link waits in the review queue; a `confirmed` link gives the duplicate `status = 'superseded'` plus `superseded_by_id`; a `rejected` link leaves both records in normal matching. Aggregates skip superseded rows, so the money counts once. The survivor is chosen by evidence, not by arrival order: receipt attachment (2), vendor name (1), QuickBooks source (1), then oldest. Allocations and attachments move to the survivor, because the record with the vendor is usually not the record with the photo. Unlinking restores the record and its cost.

**Labour needs a rate nobody supplies.** Neither provider returns a loaded hourly cost for a timesheet. Precedence is `time_entry.loaded_rate_cents` (QuickBooks `CostRate` when present) → `worker.loaded_rate_cents` → `org.loaded_rate_cents`. All three are nullable and the view falls back to zero, so "no rate configured" reads as zero cost rather than a guess. A worker rate change reprices that worker's jobs by trigger; an org rate change calls `recompute_org_job_summaries(org_id)` from the settings path.

**`ingest_key` is an idempotency key, not a duplicate detector.** Provider rows use the provider id; captures use the receipt `sha256`. Two genuinely identical purchases from two different sources must both be stored, because that is exactly the duplicate we want to surface to the owner. Business duplicates are an alert, not a constraint.

**Money is `bigint` cents.** Jobber returns `Float` totals and QuickBooks returns `BigDecimal`. Convert once in the normaliser and never let a float past it.

**`org_id` on every tenant table.** Denormalised on purpose: it lets row level security be applied uniformly by a loop, and it lets composite foreign keys (`cost_allocation (job_id, org_id) → job (id, org_id)`) make cross-tenant references impossible at the storage layer rather than only in application code.

**Append-only tables.** `audit_log` and `match_decision` reject update and delete by trigger. Match decisions are training data; rewriting them would destroy the label set. Corrections are new rows that supersede the old one.

**`provider_payload` keeps the last raw payload per object.** When a normaliser bug is found, we can re-run mapping without re-fetching from a rate-limited API.

### 3.3 Invariants enforced in the database

| Invariant | Mechanism | Test |
|---|---|---|
| Allocations never exceed the cost amount | `sync_cost_record_allocation` raises, plus `allocated_cents <= amount_cents` check | over-allocation test |
| Status follows allocations, human states win | trigger: `matched` at full allocation, `proposed` at partial, `unmatched` at zero, `disputed`/`ignored` preserved | partial and disputed tests |
| Job summary reflects estimate, known cost, proposed cost and change orders | `recompute_job_cost_summary(job_id)` called from triggers on allocation, time entry, estimate line and change order | variance and margin assertions |
| Proposed cost never counts as known cost | summary separates `proposed_cents` from `known_*` | proposed test |
| Cross-tenant rows cannot be linked | composite foreign keys | cross-tenant test |
| Tenants cannot read or write each other's rows | RLS with `app.org_id`, `FORCE ROW LEVEL SECURITY`, default deny when unset | RLS test |
| The same expense is never counted twice | `cost_record_link` trigger sets `superseded_by_id`, `job_cost_line` skips superseded rows | duplicate, allocation-change and unlink tests |
| Merging duplicates keeps job attribution | link trigger moves allocations and attachments to the survivor | transfer test |
| Labour uses entry, then worker, then org rate | `coalesce` in `job_cost_line`, repricing triggers | rate precedence test |
| Audit trail cannot be edited | `forbid_mutation` trigger | audit test |

Verified on PostgreSQL 17.12: schema applies clean, `db/tests/invariants.sql` and `db/tests/rls.sql` both pass, including duplicate linking, allocation transfer, unlink restore, rate precedence and the sender-lookup exception.

### 3.4 Summary semantics

`job_cost_summary` holds one row per job:

| Column | Meaning |
|---|---|
| `estimated_material_cents`, `estimated_labour_cents` | From `estimate_line`, split by `line_type` |
| `known_material_cents`, `known_labour_cents` | Confirmed allocations plus matched timesheets |
| `proposed_cents` | Unconfirmed costs whose top candidate is this job. Shown on the job, never counted as cost |
| `approved_change_order_cents` | Approved `change_order` rows |
| `variance_cents` | `estimated + change orders - known` |
| `margin_pct` | `variance / (estimated + change orders) * 100`, null when the budget is zero |
| `review_status` | `needs_review` when anything is proposed, `complete` when a completed job has known cost and nothing proposed, otherwise `in_progress` |

Org-level unmatched spend is a separate query over `review_item`. The job-level number answers "is there money we think belongs here but nobody confirmed", which is what the owner needs on the job row.

### 3.5 Review queue

`review_item` is a `security_invoker` view unioning unmatched and proposed `cost_record` rows with unmatched `time_entry` rows, so the office works one queue regardless of whether the item is a receipt or a timesheet. It is indexed through the partial indexes on both tables.

### 3.6 Landing leads

Landing leads are not tenant rows, so they live in Convex rather than the org-scoped Postgres schema. `landing_lead` stores the contact, company, phone, trade, message, source, landing path, referrer, UTM fields, marketing consent, admin notes and a `status` of `new` / `contacted` / `qualified` / `converted` / `lost` / `spam`. `landing_lead_event` is the append-only timeline (`submitted`, `resubmitted`, status changes and notes). The email is lower-cased into `email_lower`; a repeat submission updates the existing lead and appends an event rather than creating a second row. `converted_org_id` is the only link to a tenant. Public intake is `POST /api/leads` with a stricter per-IP bucket; the internal read path is `/admin/leads`, gated by `PLATFORM_ADMIN_TOKEN`.

The Convex launch model now also covers `membership_invite`, `auth_token`, `auth_event`, `worker_invite`, `notification_delivery`, `billing_customer`, `subscription`, `plan_limit`, `billing_invoice`, `usage_event`, `export_job`, `consent_record`, `data_subject_request`, `close_period`, `write_back_batch` and `write_back_batch_item`. Nest routes live in `apps/api/src/platform` for team invites, accept-invite, billing usage, privacy, exports, notification deliveries, close periods and the platform lead admin. Tokens are stored as SHA-256 hashes; invite and reset/verification links are returned or logged once, never stored in plain text. Close day/month persist a `close_period` row, and dry-run/live batch summaries read the durable batch tables before falling back to the older `outbox.payload` path.

## 4. Backend model

### 4.1 NestJS modules

```text
apps/api/src
├── db/              pool, tenant transaction (app.org_id), sender lookup   [implemented]
├── crypto/          AES-256-GCM token cipher                               [implemented]
├── tenancy/         session guard, role decorator, org/actor context       [implemented]
├── auth/            scrypt passwords, signup, opaque sessions, org switching [implemented]
├── onboarding/      first-run checklist, skippable setup steps             [implemented]
├── security/        in-process sliding-window rate limits                  [implemented]
├── observability/   request ids, structured logs, Prometheus metrics       [implemented]
├── connections/     Jobber/QuickBooks OAuth, encrypted tokens, refresh     [implemented]
├── providers/jobber client, queries, mapper, schema probe                  [implemented]
├── sync/            jobs, expenses, timesheets, sync_run bookkeeping       [implemented]
├── webhooks/        signature verify, inbox row, out-of-band processing    [implemented]
├── jobs/            job list and cost detail                               [implemented]
├── costs/           review queue, allocate, dismiss, dispute, alerts       [implemented]
├── channels/        MessageChannel interface, Twilio SMS, WhatsApp, replies [implemented]
├── matching/        candidate generation, scoring, duplicate detection,
│                    ingest sweep                                           [implemented: rules-v1]
├── alerts/          five-rule evaluation, lifecycle, evidence, dedupe       [implemented]
├── extraction/      ReceiptExtractor fallback contract                     [implemented: fallback]
├── ai/              StepFun client, capture interpreter, job classifier    [implemented: step-3.7-flash]
├── core/            config, logger, telemetry, clock
├── tenancy/         org context, RLS session variable, guards
├── connections/     OAuth flows, token vault, connection lifecycle, APP_DISCONNECT
├── providers/
│   ├── provider.types.ts        adapter + normaliser contracts
│   ├── capabilities.ts          static capability registry
│   ├── jobber/                  graphql client, queries, webhook verifier, mapper
│   ├── quickbooks/              rest client, entity clients, webhook verifier, mapper
│   └── housecallpro/            rest client, mapper
├── ingest/          webhook controller, inbox writer, fetch worker, normaliser dispatch
├── sync/            backfill, incremental, reconcile schedulers, rate limiter
├── jobs/            job read model, cost detail, summary recompute
├── costs/           cost records, allocations, review queue, splits
├── matching/        candidate generation, scoring, thresholds, decision log
├── estimates/       estimate lines, change orders, variance
├── alerts/          rule evaluation, lifecycle, digest
├── capture/         presigned uploads, receipt and voice intake, proposals
├── extraction/      OCR/LLM provider interface, schema validation, confidence
├── accounting/      write-back orchestration, QBO mapping, conflict handling
├── audit/           append-only writer
└── notifications/   email/SMS adapters
```

Each module owns its tables. Cross-module reads go through a service, not another module's repository.

Implemented today: `db`, `crypto`, `tenancy`, `auth`, `onboarding`, `security`, `observability`, `connections`, `providers/jobber`, `providers/quickbooks`, `sync`, `webhooks`, `jobs`, `costs`, `channels`, `workers`, `matching`, `alerts` evaluation, `estimates` snapshots, `accounting` write-back/export and the `extraction` contract. `core` and `notifications` are still the target shape.

### 4.2 Provider contracts

Two layers, because they fail differently: transport fails on the network and rate limits, mapping fails on shape. The snippet below is the target shape for `apps/api/src/providers/provider.types.ts`, not yet implemented.

```ts
// providers/provider.types.ts
export type ProviderId = 'jobber' | 'quickbooks' | 'housecall_pro' | 'servicetitan';

export interface Capabilities {
  expenses: boolean;          // exposes cost lines at all
  expenseWrite: boolean;      // can create or update a cost
  receiptAttach: boolean;     // can attach a file to a cost or job
  timeEntries: boolean;
  webhooks: boolean;
  deltaSync: 'webhook' | 'cdc' | 'updated_at' | 'none';
}

export interface Page<T> {
  nodes: T[];
  nextCursor: string | null;
  cost?: number;              // Jobber: actualQueryCost for budget accounting
}

export interface TokenSet {
  accessToken: string;
  refreshToken?: string;
  expiresAt: Date;
  scopes: string[];
}

export interface Adapter<TJob, TCost, TTime, TAttachment> {
  readonly id: ProviderId;
  readonly capabilities: Capabilities;

  authorizationUrl(input: { state: string; codeChallenge: string; redirectUri: string }): string;
  exchangeCode(input: { code: string; codeVerifier: string; redirectUri: string }): Promise<TokenSet>;
  refresh(refreshToken: string): Promise<TokenSet>;

  listJobs(cursor?: string): Promise<Page<TJob>>;
  getJob(id: string): Promise<TJob>;
  listCosts(cursor?: string): Promise<Page<TCost>>;
  listTimeEntries(cursor?: string): Promise<Page<TTime>>;

  // Optional by capability; absent means the write path is unavailable.
  createCost?(input: NormalizedCostDraft): Promise<TCost>;
  attachReceipt?(input: { targetId: string; file: AttachmentRef }): Promise<TAttachment>;

  verifyWebhook(headers: Record<string, string>, rawBody: Buffer): boolean;
  parseWebhook(rawBody: Buffer): WebhookEnvelope;
}

// Pure functions, no network, unit-testable against recorded payloads.
export interface Normalizer<TRaw> {
  toJob(raw: TRaw): NormalizedJob;
  toCost(raw: TRaw): NormalizedCost;
  toTimeEntry(raw: TRaw): NormalizedTimeEntry;
}
```

Rules:

- Adapters return provider payloads untouched. Normalisers are pure and are the only place provider field names appear.
- Capabilities are static per provider plus a per-connection probe result stored in `connection.capabilities`. A write path checks the flag at enqueue time *and* at execution time, so revoking a scope degrades to read-only instead of failing mid-batch.
- `verifyWebhook` receives the raw body. Parsing JSON before verifying breaks the signature.

### 4.3 Queues

Redis with BullMQ. Queue per concern, not per provider; provider is part of the job payload.

| Queue | Job id | Purpose | Retry |
|---|---|---|---|
| `ingest.fetch` | `fetch:{provider}:{type}:{externalId}:{version}` | Fetch one object by id and upsert | 5, exponential with jitter |
| `sync.backfill` | `backfill:{connectionId}:{resource}` | Historical page-through | 3, long backoff |
| `sync.incremental` | `incr:{connectionId}:{resource}:{window}` | Repeatable poll | 5 |
| `sync.reconcile` | `recon:{connectionId}` | Nightly sweep of open jobs and recent costs | 3 |
| `extract.receipt` | `extract:{attachmentId}` | OCR/LLM extraction | 3 |
| `match.score` | `match:{costRecordId}:{modelVersion}` | Candidates and score | 3 |
| `summary.recompute` | `summary:{jobId}` | Debounced summary refresh | 3 |
| `alert.evaluate` | `alert:{orgId}:{rule}:{window}` | Rule sweeps | 2 |
| `writeback.execute` | `wb:{writeBackId}` | QBO/FSM write | 5, no retry on 4xx except 409 |
| `notify.send` | `notify:{orgId}:{digestKey}` | Email/SMS | 3 |

Deterministic job ids give free deduplication: a duplicate webhook re-enqueues the same id and BullMQ drops it while the first is pending or active.

All workers are idempotent regardless, because a job can be retried after a crash that already committed its transaction.

### 4.4 Rate limiting

A Redis token bucket per `connection`, wrapped by `RateLimiter.acquire(connection, cost?)`.

- **Jobber**: reserve an estimated cost before the request, reconcile with `extensions.cost.actualQueryCost`, and stop when `currentlyAvailable` drops below a floor. The bucket also enforces 2,500 requests / 5 minutes. Batches back off rather than fail: a throttled query is a wait, not an error.
- **QuickBooks**: sliding window per realm, sized below the documented cap, plus respect `Retry-After` on 429. [Verify exact cap]
- **Housecall Pro**: on 429, sleep until `RateLimit-Reset` (epoch) and retry once.

Backfill is a separate queue with a lower priority so a new connection does not starve webhook-driven fetches.

### 4.5 Webhook intake (Jobber shape, generalises)

```text
POST /webhooks/jobber
  raw body buffer
  → verify X-Jobber-Hmac-SHA256 (HMAC-SHA256 base64, client secret, timingSafeEqual)
  → resolve connection by accountId (cached, org-scoped)
  → dedupe_key = sha256(provider|accountId|topic|itemId|occurredAt)
  → INSERT INTO webhook_event ... ON CONFLICT (provider, dedupe_key) DO NOTHING
  → if inserted: enqueue ingest.fetch with deterministic id
  → 200 immediately (target < 100ms, hard limit 1s)

ingest.fetch worker
  → load connection + credentials (decrypt)
  → adapter.getJob/getCost/getTimeEntry(itemId)
  → store provider_payload
  → normalise → upsert job / cost_record / time_entry in one transaction
  → write outbox rows (cost.upserted, job.updated, time.upserted)
  → outbox dispatcher enqueues match.score, summary.recompute, alert.evaluate
```

Handling specifics:

- **Invalid signature**: store with `signature_valid = false`, status `ignored`, return 202. Never process. Keep the row for abuse analysis.
- **Duplicate bursts**: two events with different `occurredAt` for the same `itemId` are two rows by design. The fetch is idempotent and the upsert is keyed on the provider id, so the second is a no-op update.
- **Unknown account**: 202 with a `webhook_event` row that has null `org_id`. If an account later connects, a backfill covers the gap.
- **`APP_DISCONNECT`**: mark the connection `revoked`, cancel its sync jobs, stop enqueuing. Required for marketplace apps.
- **QBO**: fat payload with entity ids, verified with `intuit-signature`. [Verify] Same inbox, same fetch-by-id worker, because we still want current state rather than the payload snapshot.

### 4.5.1 Intake as built

The endpoint verifies the HMAC over the raw body, resolves the provider account id to a connection, and writes a `webhook_event` row. It returns in milliseconds; the sync runs after the response.

- The account id is the only identity in the payload, so `withWebhookIntake` sets `app.webhook_intake` for one read-only lookup on `connection`. Writes then happen inside `withOrg`.
- The dedupe key is topic, item and the occurrence second. Jobber fires the same topic twice about a second apart for one user action, so a wider window would drop real changes and a narrower one would double process.
- A webhook triggers a scoped sync of its resource instead of a fetch by id. Singular queries for expense and timesheet are not confirmed to exist, and a full resource sync is idempotent by `ingest_key`. It costs more rate-limit budget; the queue work will narrow it.
- Failures leave the row `failed` with `last_error` and an incremented `attempts`, which is the replay handle until a worker exists.

### 4.6 Sync strategy

| Provider | Primary | Fallback | Reconcile |
|---|---|---|---|
| Jobber | Webhooks for expenses, timesheets, jobs, invoices | `updatedAt` poll every 15 min [Verify filter support] | Nightly: open jobs, plus a 45-day trailing window of expenses and timesheets |
| QuickBooks | Webhooks | CDC every 15 min over Purchase, Bill, BillPayment, TimeActivity, Attachable, Vendor, Customer, Account, Item | Nightly full compare of open jobs' purchases |
| Housecall Pro | Webhooks for jobs/estimates/customers/invoices | Daily pull | Daily |

`sync_cursor.cursor` holds provider-specific state (`updatedAfter`, `pageToken`, `changedSince`) as JSON so adding a provider does not need a migration. `sync_run` records every pass with stats, which is the first place to look when numbers look stale.

Reconcile exists because webhooks get dropped and because a delta filter can miss a delete. It compares `data_hash` of the normalised object and only writes when it differs.

### 4.7 Matching

Deterministic scoring first. The decision log is the training set for whatever replaces it.

**Duplicate check runs first.** Before scoring, `DuplicatesService` looks for another source with the same amount within ±3 days and stages the pair as `proposed` in `confirm` mode or `confirmed` in `auto` mode. Scoring a record that is already the duplicate of a QuickBooks purchase wastes a question to the technician and risks double counting.

**Candidate generation.** For each unmatched cost: jobs in the org where at least one holds:

- a visit within ±7 days of `incurred_on`
- a `job_worker_day` row for the purchaser within ±1 day
- status `scheduled` or `in_progress`
- a `match_candidate` from the previous run still open

Cap at 50 candidates, ordered by date distance.

Implemented in `apps/api/src/matching`: `rules-v1` computes `date_fit`, `crew_fit`, `amount_fit` and a text-versus-job/estimate-line token overlap standing in for `category_fit`; `geo_fit` and `prior` are neutral constants until locations and decision history exist. Scores and signals are persisted to `match_candidate` so a later model can be compared offline.

When StepFun is configured, the rules matcher shortlists up to 20 jobs with compact customer, property, visit and estimate context, then `JobClassifier` reranks only those candidates. The model receives the extracted facts and candidate ids; it cannot invent a job id. Results are persisted as `match_candidate` rows with `model_version = 'llm:<model>'` and `signals` carrying confidence, reason and evidence. If the model is unavailable, returns invalid JSON or times out, the channel falls back to `rules-v1`.

**Signals**, each normalised to `[0, 1]`:

| Signal | Definition | Weight |
|---|---|---|
| `date_fit` | `exp(-days_to_nearest_visit / 3)` | 0.30 |
| `crew_fit` | 1.0 if the purchaser has a `job_worker_day` on that job that day, 0.5 within ±1 day, else 0 | 0.25 |
| `category_fit` | Token overlap between receipt lines/vendor category and the job's estimate line descriptions | 0.15 |
| `amount_fit` | 1.0 when the amount fits inside remaining material budget, decaying as it exceeds it | 0.15 |
| `geo_fit` | `exp(-distance_km / 5)`, 0.5 neutral when either point is unknown | 0.05 |
| `prior_fit` | Laplace-smoothed historical rate of office decisions for this vendor and job type, 0.5 cold start | 0.10 |

`score = Σ weight × signal`. Stored on `match_candidate` with the per-signal breakdown in `signals` so a reviewer can see *why*.

**Thresholds** from `org_settings`, defaulting to:

- `score >= 0.90` → `auto_propose`: the job is pre-selected, the office still taps once. Never silent.
- `0.55 <= score < 0.90` → `proposed` with a ranked list.
- `< 0.55` → stays `unmatched`, visible in the queue, no suggestion.

**Duplicate handling is a setting.** `confirm` (the default) writes a `proposed` link and keeps the item in the queue until someone confirms or rejects it; `auto` supersedes the weaker record immediately.

**Provider links bypass scoring.** When Jobber says `Expense.linkedJob`, or QuickBooks gives a `CustomerRef`/`ProjectRef` on a purchase line, the record is written `matched` with `match_method = 'provider_link'` and confidence 1.0. It still appears in history and can be disputed, but we do not second-guess the source system.

**Learning loop.** Every confirmation, reassignment, split and dismissal writes a `match_decision` row with the candidate snapshot, the features and the model version. At a few thousand decisions, fit a logistic regression on the same features; later, gradient boosting. The schema does not change for that.

### 4.8 Settings

`org_settings` is one row per org and the only place optional behaviour is chosen. `GET /api/settings` returns defaults when the row is absent; `PATCH /api/settings` upserts, validates ranges and cross-field rules, and audits only the fields that changed.

| Field | Drives |
|---|---|
| `duplicate_mode`, `duplicate_window_days` | Whether a duplicate waits for confirmation or supersedes the weaker row immediately, and how far apart charges are compared |
| `auto_propose_enabled`, `auto_propose_threshold`, `ask_threshold` | Matching suggestions from `matching.service.ts` |
| `unmatched_after_hours`, `receipt_required_above_cents`, `margin_deterioration_pct` | Alert producers |
| `quiet_hours_start`, `quiet_hours_end`, `reminders_per_day`, `notification_kinds` | Worker nudges and which alerts are muted |
| `write_off_mode`, `write_off_requires_reason` | What happens to a cost that never finds a job |
| `batch_mode` | Whether the QuickBooks batch is sent manually or on close |
| `default_channel`, `sms_enabled`, `whatsapp_enabled` | Where nudges travel; the default must stay enabled |

The cloned `apps/web` demo does not include a settings screen. The API still exposes `GET`/`PATCH /api/settings`; `PATCH` requires the `owner` role.

### 4.9 Variance and alerts

Rules evaluated by `alert.evaluate`, each writing an `alert` row with a stable `dedupe_key` so a re-run updates `last_seen_at` instead of duplicating.

| Alert | Condition | Source |
|---|---|---|
| `unmatched_expense` | `cost_record` in `unmatched` older than `unmatched_after_hours`; proposed duplicate links are left to the duplicate rule | `review_item` |
| `missing_receipt` | cost above `receipt_required_above_cents` with no `attachment` after 48h | join on `attachment.cost_record_id` |
| `margin_deterioration` | known material or known total has passed `margin_deterioration_pct` of its budget, and the job is not complete | `job_cost_summary` |
| `unbilled_extra` | known cost is above quote plus approved change orders, or a draft/sent change order is waiting | `job_cost_summary` + `job.invoiced_total_cents` |
| `duplicate` | a `proposed` `cost_record_link` from ingest; detection uses same amount within `duplicate_window_days` across sources | `cost_record_link` |

Summary recompute is triggered by the database, so the alert worker never computes money itself. That keeps one definition of variance.

Implemented in `apps/api/src/alerts`: `AlertsService.evaluate` sweeps all five rules, upserts on the stable `dedupe_key`, reopens a resolved alert whose condition is still true, and resolves alerts whose rule no longer matches. It reads thresholds from `org_settings` and skips a rule when `notification_kinds[type]` is false. `POST /api/alerts/evaluate` runs the same sweep manually; sync, capture and cost write paths call it after they commit.

### 4.10 Capture flow

```text
POST /api/capture/sessions         → device token, org, presigned PUT for N files
PUT  <presigned S3>                → image or audio
POST /api/capture/receipts         → { storageKey, sha256, capturedAt, geo, note, jobHint? }
  → attachment row (status uploaded)
  → extract.receipt queue
  → cost_record draft (status unmatched, ingest_key = capture:sha256:<hash>)
  → match.score queue
  → if top score >= 0.90 the PWA shows the job pre-selected, one tap confirms
POST /api/capture/voice            → transcript → structured extras
```

Two hard rules from the spec: a technician confirmation is optional when the matcher is confident and required when it is not, and the capture must work offline. Offline means the PWA queues uploads in IndexedDB with the same `sha256` idempotency key, so a replay after reconnect cannot double-count.

Extraction contract:

```ts
interface ExtractionResult {
  vendorName?: string;
  totalCents?: number;
  incurredOn?: string;         // ISO date
  currency?: string;
  lines: { description: string; quantity?: number; amountCents: number }[];
  confidence: number;          // 0..1
  model: string;
}
```

Anything below 0.6 confidence goes to the queue as a draft rather than a pre-filled record. Extraction never invents a total: if the total is missing the record needs a human.

### 4.10.1 Channels: SMS first, WhatsApp second

Technician capture is the main input for Jobber-sourced cost, because a Jobber expense carries no vendor and no receipt. Two carriers, one interface.

```ts
interface MessageChannel {
  readonly kind: 'sms' | 'whatsapp';
  verifyWebhook(input): boolean;          // HMAC over URL + params (Twilio) or raw body (Meta)
  parseWebhook(input): InboundMessage[];  // provider shape to one internal shape
  fetchMedia(ref): Promise<FetchedMedia>; // Twilio media URL or WhatsApp media id
  reply(message): Promise<void>;
}
```

SMS first: US crews text, and Twilio gives webhooks plus media URLs for both iPhone and Android. WhatsApp is a second adapter behind the same interface, not a second product.

Conversation state lives in `channel_pending_confirm`, so a restart does not lose the question:

| Inbound | State before | Action | Reply |
|---|---|---|---|
| photo or MMS | none | store attachment, extract | question, or ask for the total |
| photo without a readable total | `awaiting_amount` | wait | "Got the photo. What was the total?" |
| "480 home depot" | `awaiting_amount` | set amount and vendor, detect duplicates, score | "Got $480.00 Home Depot. Johnson install? Reply Y or 2 for Maple St." |
| "Y" or "1" | `awaiting_job` | allocate, `match_decision(confirm)` | "Logged $480.00 to Johnson install." |
| "2" | `awaiting_job` | allocate candidate 2 | same |
| "N" | `awaiting_job` | `match_decision(reject)`, record stays in the queue | "Left it in the review queue for the office." |
| text with an amount, no pending state | none | create a record from text | question |

Details that matter:

- **Idempotency.** `channel_message (channel, external_id)` is unique, so a provider retry returns before any work happens. Media adds a second key, `capture:sha256:<hash>` on `cost_record`.
- **Unknown sender.** Resolved against `worker.phone_e164`. An unknown number gets one canned reply and writes nothing.
- **Sender lookup is the one cross-tenant read.** A webhook carries a phone number and nothing else. `DbService.withChannelLookup` sets `app.channel_lookup` for a single transaction and a narrow SELECT policy on `worker` permits it. It grants no writes and no access to any other table.
- **Extraction is StepFun-backed.** `CaptureInterpreter` sends the image or text to the OpenAI-compatible StepFun endpoint with a strict JSON schema and `step-3.7-flash` by default. It returns null when the total is unreadable, so the worker is asked for the total; it never invents one. `NoopReceiptExtractor` remains the fallback when `STEPFUN_API_KEY` is absent. Voice notes still get "send the total as text" until a transcriber is wired in.
- **Reply inside the service window.** Twilio has no window. WhatsApp allows free-form replies for 24 hours after the worker's last message and needs a pre-approved template after that, so every reply here answers an inbound message.
- **Media storage.** `AttachmentStore` writes to a local directory keyed by sha256. S3 with a private bucket replaces it without changing the interface.
- **No queue yet.** The webhook processes inline; with the stub extractor that is one media download. When BullMQ lands, the handler persists `channel_message`, returns 200, and a worker does the rest.

iMessage is not buildable: Apple has no open API, Messages for Business runs through approved providers and expects the customer to start the chat, and Mac-based bridges break the terms. iPhone workers use SMS like everyone else.

### 4.11 Write-back

Read-only by default. A cost is written only after an explicit approval, and only when the target connection advertises the capability.

```text
office approves → write_back row (status approved, idempotency_key)
  → outbox → writeback.execute
  → capability check (expenses + expenseWrite on target connection)
  → map NormalizedCost → provider request
  → send with idempotency marker
  → store external id + SyncToken, status succeeded
  → attach receipt (if receiptAttach) with the new external id
  → audit_log entry
```

QuickBooks mapping for a material cost:

| Canonical | QBO |
|---|---|
| `amount_cents` | `Line[].Amount`, and the account's `AccountBasedExpenseLineDetail.AccountRef` from the org's account mapping |
| `vendor_id` / `vendor_name_raw` | `EntityRef { type: 'Vendor', value, name }`, created if missing |
| `incurred_on` | `TxnDate` |
| `description` | `Line[].Description` and `PrivateNote` marker `TL:<cost_record_id>` |
| job | `Line[].CustomerRef` plus `ProjectRef` when the job maps to a project |
| payment method | `PaymentType` plus `AccountRef` from the org's bank/card mapping |
| receipt | `POST /upload` with `AttachableRef.EntityRef { type: 'Purchase', value: purchaseId }`, `Category: 'Receipt'` |

Failure handling:

- **409 / stale `SyncToken`**: re-read the entity, re-apply the intended change, retry once, then `needs_manual`.
- **400 validation**: `needs_manual` with the provider message stored. No blind retry.
- **429 / 5xx**: retry with backoff, honouring `Retry-After`.
- **Duplicate risk**: pre-flight query for `PrivateNote` marker or `DocNumber`, plus the idempotency key. [Verify `Request-Id` support]

FSM write-back stays behind a capability flag. If Jobber turns out to have no expense mutation or no attachment path (§7 items 1 and 2 of `docs/integrations.md`), the flag is false and the flow writes to QuickBooks only, keeping the receipt in our vault.

### 4.12 API surface

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/jobs` | Job list with cost summary; filter `status` / `review`; `q` searches label, reference, customer and job number |
| `GET` | `/api/jobs/:id` | Job detail with cost lines, timesheets and allocations |
| `PATCH` | `/api/jobs/:id` | Rename `display_name` / `reference` only; validated and audited |
| `GET` | `/api/review` | `review_item` with filters, cursor pagination |
| `POST` | `/api/cost-records/:id/allocate` | Single job confirm, or `allocations[]` for a split |
| `POST` | `/api/cost-records/:id/dismiss` | Ignore with reason, writes `match_decision` |
| `POST` | `/api/cost-records/:id/dispute` | Needs owner attention |
| `GET` | `/api/alerts` | Open alerts, grouped |
| `POST` | `/api/alerts/evaluate` | Run the five alert rules and resolve stale alerts |
| `POST` | `/api/alerts/:id/ack` | Acknowledge |
| `GET` | `/api/settings` | Effective org settings, defaults when unset |
| `PATCH` | `/api/settings` | Partial update, validated, audited |
| `POST` | `/api/connections/:provider/authorize` | Start OAuth with PKCE |
| `GET` | `/api/oauth/:provider/callback` | Code exchange, connection create |
| `DELETE` | `/api/connections/:id` | Disconnect and revoke |
| `POST` | `/api/auth/signup` | Create org, owner, settings, onboarding checklist and session |
| `POST` | `/api/leads` | Public: landing walkthrough lead, validated and rate-limited per IP |
| `GET` | `/api/onboarding` | Checklist status, worker count and provider configuration |
| `PATCH` | `/api/onboarding/company` | Owner: company name and employee count |
| `POST` | `/api/onboarding/steps/:step/skip` | Owner: skip a pending step |
| `POST` | `/api/onboarding/steps/whatsapp/connect` | Owner: confirm WhatsApp when server env is configured |
| `POST` | `/api/onboarding/complete` | Owner: skip remaining steps |
| `POST` | `/api/workers` | Owner/office: add a manual worker and send an opt-in invite |
| `POST` | `/api/workers/:id/invite` | Owner/office: resend an invite over SMS or WhatsApp |
| `POST` | `/api/connections/jobber/authorize` | Returns the Jobber consent URL and stores PKCE state plus `returnTo` |
| `GET` | `/api/oauth/jobber/callback` | Public: code exchange, encrypted token storage, onboarding completion |
| `POST` | `/api/connections/quickbooks/authorize` | Returns the Intuit consent URL and stores OAuth state plus `returnTo` |
| `GET` | `/api/oauth/quickbooks/callback` | Public: code exchange with `realmId`, token storage, onboarding completion |
| `GET` | `/api/connections` | Connections for the org |
| `POST` | `/api/connections/:id/sync` | Backfill jobs, expenses and timesheets |
| `POST` | `/api/connections/:id/sync/:resource` | One resource only |
| `GET` | `/api/connections/:id/runs` | Recent `sync_run` rows with stats and errors |
| `POST` | `/api/connections/:id/probe` | Introspects the fields the adapter relies on |
| `DELETE` | `/api/connections/:id` | Revoke and delete the credential |
| `POST` | `/api/webhooks/jobber` | Public, HMAC verified, inbox row then async processing |
| `POST` | `/api/capture/receipts` | Register an uploaded receipt |
| `POST` | `/api/capture/voice` | Voice note intake |
| `POST` | `/api/write-backs` | Request write-back |
| `POST` | `/api/write-backs/:id/approve` | Approve and enqueue |
| `POST` | `/api/webhooks/twilio/sms` | Inbound SMS/MMS, Twilio signature verified |
| `GET` | `/api/webhooks/whatsapp` | Meta verification handshake |
| `POST` | `/api/webhooks/whatsapp` | Inbound messages, `X-Hub-Signature-256` verified |
| `POST` | `/webhooks/:provider` | Public, signature verified, no auth |

All product routes are org-scoped by guard, which sets `app.org_id` for the transaction. The guard is the only place that sets it; repositories never accept an org id from the caller.

`OrgGuard` resolves an opaque session token from the HttpOnly `fynance_session` cookie or an `Authorization: Bearer` header, loads the active org and membership role from `auth_session`, and checks any `@Roles(...)` requirement (settings updates require `owner`; onboarding mutations require `owner`; worker invites allow `owner` and `office`). `POST /api/auth/signup`, `POST /api/auth/login`, `GET /api/auth/session`, `POST /api/auth/switch-org` and `POST /api/auth/logout` manage sessions; switching orgs rotates the token. Session responses include `onboardingCompleted`, derived from `org_onboarding.completed_at` (orgs without a row predate onboarding and are complete). Every query still runs behind row level security rather than behind trust. The signed-in user is carried in an async request context so audit rows attribute to the real actor.

OAuth state rows carry an app-relative `returnTo` path (default `/app/connections`, or `/onboarding?step=...` during setup) validated on both write and redirect so callbacks cannot become open redirects. Provider callbacks mark the matching `org_onboarding` step complete inside the same transaction that stores the credential.

### 4.13 Observability

Every response carries `x-request-id`; request logs are structured JSON with `request_id`, `method`, `path`, `route`, `status`, `duration_ms`, `org_id` and `user_id`. `GET /api/metrics` renders Prometheus text (`http_requests_total`, `http_request_duration_ms`, process gauges); set `METRICS_TOKEN` to require a bearer token. Rate limits are enforced in-process (`RATE_LIMIT_*`) with `Retry-After` on 429.

| Metric | Why |
|---|---|
| `webhook_received_total{provider,topic}` and `webhook_processing_lag_seconds` | Detects a stalled consumer before the owner notices stale data |
| `provider_request_duration`, `provider_cost_spent{connection}` | Jobber budget burn; a connection approaching zero is a support ticket |
| `sync_run_failures{provider,resource}` | Silent data gaps |
| `review_backlog{org}`, `oldest_unmatched_hours{org}` | The product's core health number |
| `match_confidence_histogram`, `match_override_rate` | Model quality; override rate falling is the signal that automation is earning trust |
| `extraction_confidence_histogram`, `extraction_failure_total` | Receipt capture quality |
| `writeback_failures{provider,code}` | Accounting trust |

Structured logs carry `org_id`, `connection_id`, `request_id` and the queue job id. Traces propagate `traceparent` through job payloads so one cost can be followed from webhook to write-back.

### 4.14 Security and privacy

- Tokens: envelope encryption, per-org data key, key version recorded on `connection_credential`. Rotation writes a new row and audits the change; the old refresh token is never logged, only its hash.
- Tenant isolation: RLS plus composite foreign keys, verified by test. The API role does not own the tables.
- Receipts: private bucket, short-lived signed URLs, `sha256` for dedupe, no public objects. Images are personal data: delete on org offboarding, and keep extraction results separate from the image so a deletion does not destroy the ledger.
- Audit: every allocation, dismissal, dispute, write-back approval and connection change writes `audit_log` with before and after.
- Webhooks: signature verification before parse, replay protection via the dedupe key, and a size limit on the raw body.
- Least privilege scopes: request only the Jobber and QuickBooks scopes the MVP uses. Adding scopes later forces every connected account to re-authorise (§6.1 of `idea.md`), so the scope set is a one-way door.

### 4.15 Pipeline map and determinism

There is no Mastra dependency, agent runtime, workflow directory or tool registry in this repository. The pipelines are ordinary NestJS services, which is deliberate: provider data, money and matching decisions stay in typed code and SQL. The model-shaped seams are `CaptureInterpreter` and `JobClassifier`, both behind an `AiClient`; every model response is schema-validated and falls back to the deterministic path. The legacy `ReceiptExtractor` binding returns `null` rather than inventing a total.

| Pipeline | Entry point | Order | Main tools |
| --- | --- | --- | --- |
| Jobber pull | `POST /api/connections/:id/sync`, `POST /api/connections/:id/sync/:resource`, Jobber webhook | verify -> inbox row -> sequential pages -> upsert jobs/expenses/timesheets -> `CostIngestService.sweep` after expenses -> `AlertsService.evaluate` | `JobberClient`, `jobber.mapper`, `SyncService`, `CostIngestService`, `AlertsService` |
| Receipt capture | `/api/webhooks/twilio/sms`, `/api/webhooks/whatsapp` | verify -> dedupe inbound `externalId` -> pending amount/job state -> fetch media -> sha256 store -> extract -> create cost -> duplicates -> rules shortlist -> LLM rerank -> ask/confirm -> alerts | `MessageChannel`, `AttachmentStore`, `CaptureInterpreter`, `JobClassifier`, `DuplicatesService`, `MatchingService`, `AlertsService` |
| Cost decision | `/api/cost-records/:id/*`, `/api/time-entries/:id/*` | validate -> write row and audit -> rematch corrected cost -> refresh alerts | `CostActionsService`, `CostsService`, `CostIngestService`, `AlertsService` |
| Alert sweep | `POST /api/alerts/evaluate`, sync and capture hooks | read `org_settings` -> evaluate five rules -> upsert by stable dedupe key -> resolve rules that stopped matching | `AlertsService`, `job_cost_summary`, `org_settings` |

Deterministic parts:

- Money is converted to integer cents once in `jobber.mapper.ts`; date-only values are normalised there too.
- `parseAmount`, `parseConfirmReply` and the `rules-v1` scorer are pure functions with fixed weights and fixed thresholds from `org_settings`.
- Duplicate detection is exact amount plus date window plus different source; the primary is chosen by evidence, then oldest, then record id.
- Candidate ranking is score descending, then job id. Alert, ingest and read queries that use `limit` end with a stable id tie-breaker.
- `ingest_key`, `cost_record_link` uniqueness and alert dedupe keys make retries idempotent.

Residual nondeterminism:

- Provider page order, network timing and retry backoff affect when rows arrive, not what a row contains.
- Concurrent syncs and webhooks are not serialised. Row upserts are idempotent, but `sync_run` can show overlapping runs and post-ingest sweeps can interleave.
- `today()` uses UTC, which is a product decision to revisit when org time zones exist.
- `CaptureInterpreter` and `JobClassifier` introduce model variance. Keep money normalisation, duplicate detection and the rules fallback deterministic; validate every model field and reject job ids that were not in the supplied candidate set.

## 5. Decisions and trade-offs

| # | Decision | Alternative rejected | Cost of the choice |
|---|---|---|---|
| 1 | `cost_allocation` table | `cost_record.job_id` | Extra join; splits are first-class |
| 2 | Labour in `time_entry` | One unified cost table | Union view for reporting |
| 3 | Trigger-maintained `job_cost_summary` | Recompute on read | Row triggers add write cost; revisit at high volume with a debounced queue |
| 4 | Thin-payload ingest: always fetch by id | Trust webhook payload | One extra API call per event; correct data and works for Jobber |
| 5 | `ingest_key` idempotency, duplicates as alerts | Unique constraint on vendor+amount+date | Duplicate detection is a product feature, not a storage rule |
| 6 | Postgres as the only store | Separate warehouse now | Reporting queries stay on the operational database; fine at MVP volume |
| 7 | Deterministic BullMQ job ids | Dedupe in application code | BullMQ semantics must be understood; simple and reliable |
| 8 | Provider capability flags gate writes | Assume writes work | Write-back degrades to read-only instead of failing |
| 9 | Append-only decisions | Mutable `match_decision` | Corrections are extra rows; the label set stays intact |
| 10 | Denormalised `org_id` everywhere | Join-based RLS | Wider tables, simpler and auditable isolation |

## 6. Delivery order

**Phase 0, one week, before code.** Run the verification checklist in `docs/integrations.md` §7. Items 1, 2 and 6 decide whether Jobber write-back exists and whether QuickBooks write-back is viable. Everything else can proceed in parallel.

**Phase 1, read-only wedge.** Jobber connection with PKCE, backfill of jobs, visits, expenses and timesheets, webhook intake, normalisers, matching, review queue, job cost summary. Capture PWA with receipt extraction. No writes to any accounting system. This is the product the owner sees.

**Phase 2, QuickBooks.** Connect, read purchases and attachments for reconciliation, then enable approved write-back with the receipt upload. This is where "one place to see what is known and what is missing" becomes "and it lands in the books".

**Phase 3, depth.** Alerts digest, change-order detection, Housecall Pro adapter, vendor normalisation and spend analytics.

## 7. Open questions

1. Jobber expense mutation and attachment support. Blocks FSM write-back. [Verify]
2. Jobber `updatedAt` filter for delta sync. Blocks cheap polling. [Verify]
3. Jobber `JobCosting` fields. If they are rich, we should show them next to our numbers rather than compete with them. [Verify]
4. QuickBooks idempotency header and per-realm rate cap. Shapes retry design. [Verify]
5. QuickBooks `ProjectRef` on purchase lines for the current minor version. Shapes the job-to-project mapping. [Verify]
6. Housecall Pro expense and time endpoints. Decides whether HCP is read-only for cost. [Verify]
7. Do owners want the technician to confirm every capture, or only uncertain ones? The spec says uncertain only; that is a product call to validate with the first design partner.
8. Will crews text receipts at all? Run a hand-managed Twilio number with five technicians for two weeks before building the full pipeline. This is the single biggest product risk in the capture path. [Verify]
9. 10DLC registration for the US sending number. Needed before the first production SMS, and carrier review takes days. [Verify]
10. WhatsApp pricing after 1 October 2026: service messages are reported as charged after 1,000 free per number per month. Confirm against the current Meta rate card before promising free inbound. [Reported, Verify]
11. Duplicate tolerance. Exact amount within ±3 days is the current rule; tax and tip rounding across systems may need a tolerance band and a per-vendor rule. [Verify with real data]
12. Jobber field names used by the adapter (`client { firstName lastName companyName }`, `property { address { street1 … } }`, `user { name { full } }`, `expenses`, `timeSheetEntries`) come from documentation. Run `POST /api/connections/:id/probe` after the first connection and fix whatever it reports missing. [Verify]
13. Singular `job(id)` / `expense(id)` queries. If they exist, webhook handling can fetch one object instead of re-syncing a whole resource. [Verify]
