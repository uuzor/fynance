# Frontend integration plan

Status: Phase 8 complete (Phases 0–8). Last updated 27 Dec 2026.

The UX spec in `apps/web` (cloned from `uuzor/jobos-ux-spec`) is a complete, high-fidelity interface driven entirely by mock data in `apps/web/lib/data.ts`. The API in `apps/api` implements the domain core from `idea.md` and `docs/architecture.md` but exposes a thin read surface. This plan connects the two without redesigning the UX.

## Decisions

| Decision | Choice |
| --- | --- |
| Duplicate handling | An org setting: `confirm` (default) or `auto`. `confirm` stages a proposed link and returns it to the queue; `auto` supersedes immediately as today. |
| Other options | Belong in `org_settings`, not code. Users choose the behaviour they want. |
| Job identity | `job.id` stays a uuid and is the route/API identity. Users can rename a job and give it a human reference; display falls back `display_name -> title -> job_number -> short id`. |
| Auth timing | `X-Org-Id` remains the placeholder through Phase 7. Sessions and roles land in Phase 8. |

## Target architecture

- `apps/web/lib/api.ts`: typed fetch client, `X-Org-Id`, cents to dollars, structured errors.
- `apps/web/lib/adapters/*`: canonical DTOs to the existing `Job`, `QueueItem`, `Thread`, `Worker`, `JobNotification` shapes so components stay stable.
- Server components fetch initial payloads; client providers hydrate from them, then poll (~15s) and mutate optimistically with rollback.
- Feature flag `NEXT_PUBLIC_DATA_SOURCE=mock|api` keeps design reviews running without a database.
- Job routes become dynamic and keyed by uuid; `generateStaticParams` is removed.
- Replace `ignoreBuildErrors` once typed DTOs land; add a web lint script.

## Settings catalogue (`org_settings`, one row per org)

| Group | Setting | Default |
| --- | --- | --- |
| Duplicates | `duplicate_mode` (`auto` / `confirm`), `duplicate_window_days` | `confirm`, 3 |
| Matching | `auto_propose_enabled`, `auto_propose_threshold`, `ask_threshold` | on, 0.900, 0.550 |
| Alerts | `unmatched_after_hours`, `receipt_required_above_cents`, `margin_deterioration_pct` | 24, 5000, 80 |
| Reminders | `quiet_hours_start`, `quiet_hours_end`, `reminders_per_day`, `notification_kinds` | 19:00, 07:00, 1, `{}` |
| Write-off | `write_off_mode` (`ignore` / `write_off`), `write_off_requires_reason` | `write_off`, true |
| Close | `batch_mode` (`manual` / `auto_on_close`) | `manual` |
| Channels | `default_channel`, `sms_enabled`, `whatsapp_enabled` | `sms`, true, true |

`GET /api/settings` and `PATCH /api/settings` (partial), every change audited. A `/app/settings` screen groups these with a plain explanation of each effect.

## Duplicate modes

Add `cost_link_state` (`proposed`, `confirmed`, `rejected`) to `cost_record_link` and move the supersede trigger to fire only on `confirmed`.

- `auto`: insert the link as `confirmed`, supersede immediately.
- `confirm`: insert as `proposed`, raise a `duplicate` alert, and show the item in the queue with duplicate context. Confirm flips to `confirmed`; reject flips to `rejected` and both records return to normal matching.

## Phases

### Phase 0: runnable stack and demo seed — complete
Docker Postgres 17, `db:up` / `db:migrate` / `db:seed` / `db:test` scripts, schema and role tests, and a G&M Outdoor seed covering jobs, estimates, workers, expenses, timesheets, captures, threads, candidates, alerts, settings and labels.

Verified:

- `npm run db:up && npm run db:migrate && npm run db:test` passes, with and without the seed applied.
- `npm run db:seed` is re-runnable; it resets the demo org and copies receipt images into `apps/api/.data/attachments`.
- `GET /api/jobs` returns 6 jobs, `GET /api/review` 6 queue items (the proposed duplicate is one), `GET /api/alerts` 5 alerts, `GET /api/connections/current` the Jobber connection.
- Allocating the Ace `$95.25` capture to job 1042 moves it from proposed to known material and refreshes the summary.
- `npm test --workspace api` (83 tests), `npm run build` and `npm run lint` pass.
- Demo org: `f1a2b3c4-0000-4000-8000-000000000001`.

### Phase 1: settings API and screen — complete
The `org_settings` table exists from Phase 0. `GET`/`PATCH /api/settings` validate ranges and cross-field rules, upsert the row, and audit only changed fields. `/app/settings` is wired to the API through `apps/web/lib/api.ts`.

Verified:

- `GET /api/settings` returns the seeded values; defaults are returned when the row is absent.
- `PATCH` updates duplicate mode, reminders and muted alert types; `audit_log` records actor, before and after for only the changed keys.
- Rejected with 400: unknown keys, `askThreshold > autoProposeThreshold`, disabling the default channel.
- The screen loads, shows dirty and saved states, moves the default channel when its channel is turned off, and saves through the API.
- `npm test` (93 tests), `npm run lint`, `npm run build` and `npx tsc --noEmit` pass.
- `apps/web/lib/api.ts` uses `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_ORG_ID`, defaulting to the demo org.

### Phase 2: editable job labels — complete
`GET /api/jobs` now returns `displayName`, `reference` and a resolved `label`, and accepts `q` over label, reference, customer and job number. `PATCH /api/jobs/:id` validates and trims `displayName` (120) and `reference` (40), clears blanks to fall back to provider title, writes only changed fields to `audit_log`, and keeps provider title and job number untouched. Job detail and rename routes reject non-UUID ids. The web app resolves both the job number and UUID in `/app/jobs/[id]`, links the palette and dossier sheet by UUID, hydrates labels from the API, and exposes inline rename plus a search field. Existing numeric links still resolve until the Phase 3 adapters replace them.

Verified:

- Search by label, customer/property, job number and a renamed reference returns the right job; blank queries are ignored and paging is clamped.
- Rename persists across a reload; the dossier, list, sheet title and app-shell title fall back `display_name -> provider title -> job number -> short id`.
- Rejected with 400: unknown fields, empty patch, names over the limits, control characters and non-UUID ids. Unknown ids return 404, and row level security hides other orgs' jobs.
- `npm test` (103 tests), `npm run lint`, `npm run build` and `npx tsc --noEmit` pass.

### Phase 3: read contract and frontend data layer — complete
API client, adapters, hydration, mock flag, dynamic routes. Enrich the review queue (candidates, reasons, receipts, waiting, duplicate context), job dossier, workers, threads, connection health, alert evidence, attachment streaming.

The app now reads every screen from `apps/api` through `apps/web/lib/api.ts` and the adapters. `ReadDataProvider` hydrates empty collections, then polls every 15 seconds; `NEXT_PUBLIC_DATA_SOURCE=mock` still bypasses the API for design reviews. If every read fails with status 0, the provider falls back to the demo fixture and labels the error. A partial failure keeps the last good API values. Seed rows are no longer allowed to overwrite live rows during detail merges. Attachment images fetch with `X-Org-Id` and render from object URLs, so receipt photos work without placing the tenant header in a URL.

Queue decisions persist: confirm, reassign and split call `POST /api/cost-records/:id/allocate`; dismiss calls `/dismiss`; write-off first called `/dispute` and now calls `/write-off` with a reason; job label edits already call `PATCH /api/jobs/:id`. A failed write restores the item to the queue and shows a toast. Phase 4 replaced the remaining local fakes with corrections, write-off, duplicate confirm/reject, owner flags, nudges and persisted sends.

Verified:

- `/app`, `/app/jobs`, `/app/jobs/:uuid`, `/app/chats`, `/app/chats/:id`, `/app/workers`, `/app/notifications`, `/app/connections`, `/app/today` and `/app/owner` render live API data headlessly with no console errors or runtime overlay.
- The workbench shows 6 live queue items, including the proposed duplicate, the seeded jobs and customers, the live $22,701.75 matched total, and receipt images streamed as authenticated blobs.
- Job dossier for the Cedar job shows its live title, customer and visit count; no mock job labels survive a refresh.
- Bulk confirm allocated the Ace $95.25 capture to job 1042, reduced the queue to 4, and persisted `cost_record.status = matched`, `allocated_cents = 9525` and a `match_decision` row. `npm run db:seed` restored the demo fixture afterwards.
- `npx tsc --noEmit`, `npm run lint --workspace web` and `npm run build --workspace web` pass.

### Phase 4: write actions — complete
The queue now dispatches by record kind: cost records and time entries both support allocate/reassign, dismiss, dispute and write-off. Splits stay cost-only; a labour entry goes to one job. Corrections update vendor, amount and date through `PATCH /api/cost-records/:id` and refuse to cut an amount below money already allocated. Write-off reads `write_off_mode` and `write_off_requires_reason` from `org_settings` and records the mode and reason. Duplicates have explicit confirm and reject paths backed by `cost_record_link.state`: `proposed` waits in the queue, `confirmed` supersedes the weaker record, and `rejected` returns both records to normal matching. Rejecting with a job also places the record.

Owner flags moved from component-local state to the `owner_flag` table, exposed by `GET /api/jobs/owner-flags` and `POST /api/jobs/:id/flags`. Chat replies persist through `POST /api/threads/:id/messages`; nudges use `POST /api/cost-records/:id/nudge`. Both write `channel_message`, and the channel service audits delivery. With no Twilio or WhatsApp credentials the message is logged and the UI says so instead of claiming it was sent. Nudges persist a `template` payload, honour `reminders_per_day`, and stop during `quiet_hours`.

Every optimistic action restores its item or message on failure. `audit_log` now covers allocate, dismiss, dispute, correct, write-off, duplicate confirm/reject, time-entry placement, owner flag, alert acknowledgement and outbound messages. Undo is offered only for mock-fixture decisions; persisted decisions are not presented as locally reversible.

Verified:

- `npm run build`, `npm run lint` and `npm test` pass (16 files, 119 tests).
- Correction and reason validation are covered by unit tests; owner flag creation is covered against a fake tenant client.
- The API is DB-backed; run `npm run db:up && npm run db:migrate && npm run db:seed` before exercising the write routes. The seeded owner flag shows on `/app/owner` and the job dossier.
- Browser validation still needs a running Postgres and API; the write paths are typed, linted and unit-tested but not re-exercised against a live database in this environment.

### Phase 5: matching and alert producers — complete
Matching now runs on every ingest. `CostIngestService` is the single path: duplicate detection first, then scoring. Jobber expense sync calls `sweep()` after the expense resource commits; channel capture and cost corrections call `process()`. Duplicate detection reads `duplicate_window_days` and `duplicate_mode` from settings, and matching honours `auto_propose_enabled`; both still use the existing `ask_threshold` and `auto_propose_threshold` for confidence.

`AlertsService.evaluate` implements all five producers with stable dedupe keys, evidence arrays and settings-driven thresholds:

- `unmatched_expense`: unmatched for `unmatched_after_hours`; proposed duplicate links are left to the duplicate rule.
- `missing_receipt`: above `receipt_required_above_cents` with no attachment after 48 hours.
- `margin_deterioration`: known material or known total has passed `margin_deterioration_pct` before completion.
- `unbilled_extra`: known cost above quote plus approved change orders, or a draft/sent change order waiting.
- `duplicate`: a proposed `cost_record_link` created by ingest.

Each sweep upserts on `dedupe_key`, reopens a resolved alert whose condition is still true, resolves alerts whose rule stopped matching, and skips rules muted in `notification_kinds`. Sync, capture, cost writes and `POST /api/alerts/evaluate` all run the evaluator. Seed alert keys now use the same full UUID dedupe keys, and the two age-dependent seed cost records are backdated so evaluation preserves the fixture.

Verified:

- `npm test` (20 files, 131 tests), `npm run build` and `npm run lint` pass.
- Alert tests cover all five producers, evidence, dedupe keys, stale resolution and muted rules; ingest tests cover duplicate-before-match, superseded/allocated skips and auto-duplicate short-circuit; matching tests cover the auto-propose switch; duplicate tests cover the configured window, confirm mode and auto mode.
- Database invariant tests were not re-run because this environment has no Postgres/Docker runtime; SQL was reviewed against `db/schema.sql`.

### Phase 6: estimates and variance realism — complete
Jobber `Job.lineItems` are read with the verified schema fields (`id`, `name`, `description`, `quantity`, `unitCost`, `totalCost`, `unitPrice`, `totalPrice`, `category`), mapped by `category` (`PRODUCT`/`SERVICE`/`PACKAGE`) into `material`/`labour`/`other`, and synced into `estimate_line` as a provider snapshot. A job sync replaces only Jobber-sourced estimate rows; a null line-item connection keeps the existing snapshot while an explicit empty list clears it. The `estimate_line` trigger keeps `job_cost_summary` current.

`GET /api/jobs/:id` now returns `estimateLines`, `crewOnSite` and `schedule { visitCount, visitsNote, schedulePct }`. The job dossier renders the Estimate section plus pace and crew-on-site details. The Jobber GraphQL interface was verified against the documented schema before Phase 7; unconfirmed fields were removed from the query, types, mapper and tests.

Verified:

- `npm test --workspace api` (20 files, 134 tests), `npm run lint`, `npm run build --workspace api` and `npm run build --workspace web` pass.

### Phase 7: QuickBooks read, reconcile and write-back — complete
QuickBooks access stays behind `QBO_LIVE_ENABLED` (default off) and connection `capabilities`; with the flag off no Intuit calls are made and seeded QBO rows are read locally.

API:

- `apps/api/src/providers/quickbooks/`: REST client (`/query`, `/purchase`, `/upload`, attachable download), token access through `ConnectionsService` with refresh, retry/backoff for 429/5xx, `Purchase`/`Attachable` types, paged queries, mappers (vendor, lines, `ProjectRef`/`CustomerRef`, cents, attachable metadata) and Purchase/Attachable builders.
- Reconciliation (`GET /api/quickbooks/status`, `GET /api/quickbooks/reconciliation`, `POST /api/quickbooks/sync`): live mode pages through `Purchase` and `Attachable`, upserts `cost_record`/`cost_record_line` by `source_external_id`/ingest key, resolves/creates vendors, links jobs via project/customer/job references, stores receipts through `AttachmentStore`, and runs post-ingest matching/alerts. Seeded mode syncs local QBO rows without external calls. `POST /api/connections/:id/sync` is provider-aware; `POST /api/connections/:id/sync/:resource` accepts `purchases` and `attachables` for QuickBooks.
- Write-back (`apps/api/src/accounting/`): `POST /api/cost-records/:id/allocate` prepares a pending `write_back` when a cost becomes fully allocated. `POST /api/write-back/batches` approves all eligible matched costs into one explicit batch (`manual`) and queues `outbox` rows; `POST /api/outbox/process` runs the worker tick (also callable after retry), and `POST /api/write-back/:id/retry` requeues failed/manual rows. `POST /api/jobs/:id/close` closes a job and, when `org_settings.batch_mode = 'auto_on_close'`, creates and processes that job's batch; in `manual` mode it only closes the job. Write-back uses stable idempotency keys, `Request-Id`, `purchase.create`, receipt `/upload`, attempts, backoff, status transitions (`pending`/`approved`/`sent`/`succeeded`/`failed`/`needs_manual`), outbox `dispatched`/`failed` states and audit rows. With the live flag or capability missing the worker marks work `needs_manual` instead of faking success.
- Month export (`GET /api/exports/month?month=YYYY-MM&format=json|csv`): costs with allocations and write-back state, written-off items with reasons, jobs closed in the month with summary figures, and QuickBooks batch receipts.

Web:

- Close day sends the real batch via `POST /api/write-back/batches`, shows sending/error feedback and uses the returned batch id instead of a mock success.
- Close month reads the month export and QuickBooks reconciliation, derives checklist state/details from live data, can trigger an incremental QuickBooks sync, and downloads the CSV export. Mock data source mode keeps the existing design-review fallback.

Verified:

- `npm test --workspace api` (26 files, 179 tests), `npm run lint` (api and web), `npm run build --workspace api` and `npm run build --workspace web` pass.
- Unit tests cover QuickBooks mapping/builders, REST client query/retry/error/request headers, reconciliation summaries and seeded capability gating, write-back eligibility/idempotency/batches, capability and terminal-state worker behaviour, month export aggregation and CSV escaping.
- Database/integration tests (`db:up`, `db:migrate`, `db:test`, `db:seed`) were not re-run because this environment has no Postgres/Docker runtime; live QuickBooks sandbox calls were not run because no sandbox credentials are available. SQL and write paths were reviewed against `db/schema.sql` and exercised through unit tests with fake clients.

### Phase 8: auth, roles and hardening — complete
`X-Org-Id` is gone from the API and browser client. Auth is now opaque sessions pinned to one active org and membership role.

- **Schema**: `app_user.password_hash` (scrypt), `auth_session` (SHA-256 token hash, expiry, revoke, last seen), RLS lookup policies for session resolution and org membership listing. Seed accounts use password `demo1234`, and a second empty org gives the switcher a real target.
- **Auth**: `POST /api/auth/login` verifies scrypt with constant-time compare (including a dummy hash for unknown emails), creates a session and sets the HttpOnly `fynance_session` cookie (`SameSite=Lax`, `Secure` in production unless overridden). `GET /api/auth/session`, `POST /api/auth/switch-org` (rotates the token) and `POST /api/auth/logout` are implemented. Bearer tokens work for API clients. `OrgGuard` resolves the session, sets org/user/role and request context, and enforces `@Roles(...)`; `PATCH /api/settings` requires `owner`.
- **Audit attribution**: `resolveActorId` uses the signed-in user from request context, falling back to the senior member only for internal jobs.
- **Web**: `/login` signs in with email/password; `AuthProvider` + `AuthGuard` protect `/app`, handle 401s and redirect. The account menu shows the real user/role, switches orgs and signs out. Settings is read-only for non-owners. All fetches use `credentials: 'include'`; attachment and CSV downloads no longer send `X-Org-Id`.
- **Rate limits**: in-process sliding-window limiter keyed by session token or IP, with a tighter login bucket (`RATE_LIMIT_*`); 429 sets `Retry-After` and `X-RateLimit-Remaining`. CORS preflight is exempt.
- **Observability**: `x-request-id` on responses, structured JSON request logs with request id/org/user/duration, `GET /api/metrics` in Prometheus text (HTTP counters, duration histogram, process gauges; optional `METRICS_TOKEN`).
- **Build hygiene**: `next.config.mjs` has no `ignoreBuildErrors`; both workspaces lint (`oxlint --type-aware`) and build clean.

Verified:

- `npm test --workspace api` (33 files, 209 tests), `npm run lint` (api and web), `npm run build --workspace api` and `npm run build --workspace web` pass.
- Unit tests cover password hashing/verification (including both seeded demo hashes), session token extraction, login/session/logout/org-switch rotation, guard auth and role rejection (including owner-only settings metadata), audit actor context, sliding-window limits (IP-keyed login, trailing-slash/case path handling) and login/API buckets, and Prometheus metric/route labelling. `db/tests/rls.sql` adds session-lookup checks: opt-in SELECT-only across `auth_session`/`membership`/`org`, writes denied, and normal tenant isolation once the active org is set.
- Built API smoke: started on a test port; `/api/health` returns 200 with `x-request-id`, `X-RateLimit-Remaining` and CORS credentials, `/api/auth/session` without a cookie returns 401, and `/api/metrics` renders the recorded requests.
- Database/integration tests (`db:up`, `db:migrate`, `db:test`, `db:seed`) were not run because this environment has no Postgres/Docker runtime. Browser login against a live Postgres-backed API remains to be exercised when Postgres is available.

## Verification

- `npm run db:up && npm run db:migrate && npm run db:test && npm run db:seed`
- API smoke: sign in with a seeded account, then `GET /api/jobs`, `/api/review`, `/api/alerts`, `/api/connections` with the session cookie.
- `npm run build`, `npm run lint`, `npm test`.
- Each phase adds adapter unit tests and one end-to-end smoke path.

## Open risks

- QBO sandbox credentials are not available yet; Phase 7 stays behind `QBO_LIVE_ENABLED` (default off) with seeded reads and unit-tested fake clients. Verify live Purchase create/upload/idempotency when credentials exist.
- Duplicate behaviour changes an existing trigger; keep the invariant tests green.
- Seed data is the shared demo fixture; treat G&M as canonical for design reviews.
