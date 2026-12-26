# Frontend integration plan

Status: Phase 5 complete. Phase 6 next. Last updated 26 Dec 2026.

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

### Phase 6: estimates and variance realism
Ingest Jobber line items/quote into `estimate_line`, split material vs labour, keep `job_cost_summary` current as estimates arrive, expose schedule pace and crew-on-site.

### Phase 7: QuickBooks read, reconcile and write-back
QBO adapter for `Purchase`/`Attachable`, reconciliation, `write_back` + `outbox` worker, manual or auto-on-close batch per settings, month export.

### Phase 8: auth, roles and hardening
Sessions and roles replacing `X-Org-Id`, owner-only settings changes, org switcher, rate limits, observability, remove `ignoreBuildErrors`, add web lint.

## Verification

- `npm run db:up && npm run db:migrate && npm run db:test && npm run db:seed`
- API smoke: `GET /api/jobs`, `/api/review`, `/api/alerts`, `/api/connections` with the G&M org header.
- `npm run build`, `npm run lint`, `npm test`.
- Each phase adds adapter unit tests and one end-to-end smoke path.

## Open risks

- QBO sandbox credentials are not available yet; Phase 7 stays behind a capability flag with seeded reads.
- Duplicate behaviour changes an existing trigger; keep the invariant tests green.
- Seed data is the shared demo fixture; treat G&M as canonical for design reviews.
