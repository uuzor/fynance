# Gap analysis and delivery order

Last updated: 28 Dec 2026

This file lists what is still missing from the six-phase build and the paid-product scope, in priority order. It is a gap register, not a replacement for `task.md`.

## Status snapshot

- Phases 0–8 in `task.md` are committed: matching, alerts, estimates, QuickBooks read/reconcile/write-back, close day/month, auth, roles, onboarding, rate limits and request observability.
- QuickBooks OAuth connect/callback is implemented. Live QuickBooks remains behind `QBO_LIVE_ENABLED=false`; no Intuit sandbox or production connection has been verified.
- Onboarding now covers org creation, company details, Jobber/QuickBooks connect, WhatsApp, worker invite and skip/complete. The first-sync wizard is still missing.
- **Convex cutover is in progress in the working tree.** Convex now has local `auth`, `jobs`, `settings`, `onboarding`, `workers`, `matching`, `alerts`, `attachments`, `channels`, `threads` and `sync` modules; the API has moved auth/jobs/settings/onboarding/workers and the Jobber jobs import to `ConvexService`. Remaining Postgres services still inject `DbService`, but `DbModule` now exports only `ConvexService`.
- **The jobs page is live end-to-end in code.** `GET/POST /api/jobs`, enriched job detail, owner flags, manual create, Jobber jobs import and the jobs provider/adapters are implemented without changing the visual design. The dynamic dossier route is now client-fetched instead of `generateStaticParams`.
- **The connections page is live in code.** `/app/connections` reads `/api/connections/health`, exposes Connect/Reconnect for Jobber and QuickBooks, Disconnect through `DELETE /api/connections/:id`, callback result handling and per-provider setup hints. Jobber and QuickBooks client credentials are not configured in this runtime, so the OAuth buttons stay disabled until `JOBBER_*` or `QBO_*` credentials are added and the callback URLs are registered.
- **The chats page is live end-to-end in code.** `/api/threads` reads and sends through Convex, the list, thread, parse cards, images, voice-note playback and unread count come from real data, and the composer shows the next channel. WhatsApp is the default; free-form WhatsApp is allowed only inside the 24-hour window opened by a worker inbound message, otherwise the router falls back to SMS until the next inbound WhatsApp.
- **Settings behaviour and dry-run batches are live.** `/app/settings` is owner-only and persists `batchMode`, `batchExecution`, `receiptFollowUp` and `changeOrderMode` through `GET/PATCH /api/settings`. When `batchExecution` is `dry_run`, the page can create a real batch through `POST /api/write-back/batches` and shows the batch id, approved/skipped counts and QuickBooks ids; nothing leaves JobOS. The Settings and Connections routes are now in the sidebar under Setup instead of being palette-only.
- **Today is live end-to-end in code.** `/api/today/floor` aggregates jobs, visits, on-site crew, review, receipt chase, change orders, batch state, alerts and settings from Convex. The floor, close day and close month read that store; sync actions call the connections API, nudges use the channel path, receipt write-off/waiver is live, change orders persist, dry-run batches are labelled, and the month CSV downloads. Remaining gaps are a persisted close-day record, batch recall, arrivals last-seen state and a per-feed sync timestamp.
- **Convex deployment is current:** the schema plus `jobs:*`, `sync:*`, `channels:*` and `threads:*` functions are pushed to `agreeable-wolverine-92` using the deploy key in the gitignored `.env`. Manual job create succeeds through `POST /api/jobs` and the jobs UI. The test account `test.owner+ui@example.com` has three demo jobs and two live chat threads: Dana Ruiz with an open WhatsApp window, a receipt image and a playable voice note, plus Marcus Lee on SMS fallback.
- **Known UI-only controls:** the chat quarantine buttons (`This is a crew member`, `Block sender`) only show a message because there is no approve/block endpoint yet. The WhatsApp business number field starts empty and takes the real number; no demo number is pre-filled.
- **Frontend mock-data audit is done for the app surface.** Owner view, notifications, invite suggestions, chat cost links and job-dossier extras now read live API/Convex data. `lib/data.ts` is types, formatting helpers and static UI metadata only; seeded jobs, workers, threads, notifications and the demo owner/org snapshot were removed. Landing-page screenshots and marketing copy remain intentionally static.
- **Landing lead capture and follow-up are live.** The landing page posts to public `POST /api/leads` and writes Convex `landing_lead` / `landing_lead_event` with UTM, referrer, dedupe and a 5-per-10-minute per-IP bucket. `/admin/leads` is a token-gated internal desk for search, status, owner notes and the event timeline; marketing consent is mirrored into `consent_record`.
- **P0–P2 launch models and routes are in.** Team invites (`/api/team/invites`, `/accept-invite`), password reset and email verification tokens, worker invite history plus SMS/WhatsApp opt-in/out, durable `write_back_batch` rows, persisted `close_period` close/reopen, billing plan/usage snapshots, privacy consents and DSARs, export history, notification delivery log, and the platform lead admin API are implemented in Convex and the Nest API. Stripe, an email provider and the full export/delete worker are still external or pending.
- **Builds and tests are green:** API build, web build and API lint pass, and the full API suite is 267/267 after the new platform service specs. The `connections`, `month-export` and `writeback` specs use Convex fakes instead of the removed Postgres fake. Docker/Postgres and live provider checks remain unavailable here.

## Priority summary

| #   | Priority  | Gap                                                                             | Why it comes here                                                                                                                       |
| --- | --------- | ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| 0   | Start now | External provider approvals and accounts                                        | Long lead times; they block launch even when code is ready                                                                              |
| 0A  | P0        | Finish and integrate the Convex data layer                                      | Auth, jobs and chats are deployed and live; the remaining domains still use Postgres and Convex functions trust caller-supplied `orgId` |
| 0B  | P1        | Landing lead follow-up and missing schema models                                | Capture is live; lead status, team invites, auth tokens, durable batches and close periods still need tables |
| 1   | P0        | Authentication, sessions, roles and tenant boundary                             | Implemented; residual CSRF/security review                                                                                              |
| 2   | P0        | Rate limits and security review                                                 | In-process limits are in; shared store and review remain                                                                                |
| 3   | P0        | QuickBooks OAuth and live connection                                            | OAuth and Connections UI are in; provider credentials, callback registration and sandbox verification remain                            |
| 4   | P0        | Durable background jobs, outbox worker and sync retry                           | Write-back and reconciliation currently depend on HTTP requests                                                                         |
| 5   | P0        | Batch recall, close-job wiring and write-back retry UI                          | Close day is not fully operable without them                                                                                            |
| 6   | P0        | Data safety: backups, object storage, export/delete, retention and audit review | Customer financial data cannot be operated on a Docker volume and good intentions                                                       |
| 7   | P0        | End-to-end verification against Postgres, browsers and provider sandboxes       | Unit tests are green, but no live tenant path is proven                                                                                 |
| 8   | P1        | Owner notifications: email, push and digest                                     | In-app alerts do not reach an owner who is not looking                                                                                  |
| 9   | P1        | Billing: Stripe, trials and plan limits                                         | Paid product cannot charge or enforce a plan                                                                                            |
| 10  | P1        | Onboarding: first-sync wizard and empty-state pass                              | Checklists and invites are in; first value is still manual                                                                              |
| 11  | P1        | Production observability and error monitoring                                   | HTTP metrics are in; product metrics and error tracking are not                                                                         |
| 12  | P1        | Legal: terms, privacy policy and DPA                                            | Required before paid US customer data                                                                                                   |
| 13  | P2        | LLM receipt extractor                                                           | Capture works without it by asking for the total; it is an accuracy upgrade, not a launch blocker                                       |
| 14  | P2        | Voice transcription and direct technician capture/PWA                           | Product depth after the office wedge is reliable                                                                                        |
| 15  | P2        | Jobber estimate line completeness and live verification                         | Current line items are capped and unverified against a real account                                                                     |
| 16  | P2        | Support: in-app help and feedback path                                          | Paid customers need a route when something breaks                                                                                       |
| 17  | P3        | Documentation and plan hygiene                                                  | Important for execution, not for runtime correctness                                                                                    |

## 0. Start now: external approvals and accounts

These are not code gaps. Start them immediately because they have external lead times and block launch.

- Apply for Jobber app approval.
- Register the QuickBooks sandbox and apply for QuickBooks production review.
- Register Twilio and WhatsApp senders, including 10DLC registration where required.
- Confirm WhatsApp template approval for messages sent outside the 24-hour window.

**Done when:** every production provider account is approved, the redirect URLs are registered, and the credentials are available to staging without being committed.

## 0A. Finish and integrate the Convex data layer

**Current status:** cutover is active and incomplete. Local Convex modules cover `auth`, `jobs`, `settings`, `onboarding`, `workers`, `matching`, `alerts`, `attachments`, `channels`, `threads`, `sync` and `lib`; the API auth/jobs/settings/onboarding/workers services and the Jobber jobs import call `ConvexService`. The remaining API domains still use Postgres `DbService`, which is no longer exported by `DbModule`. The schema and current functions are deployed to `agreeable-wolverine-92`; manual create and the live jobs list are verified. No frontend component uses `convex/react` or `ConvexProvider`; the web app talks to the NestJS API.

**Gap:** the Convex functions accept `orgId` (and in auth, `passwordHash`/`tokenHash`) as caller arguments without server-side identity, so exposing them as clients would bypass tenant and credential boundaries. The remaining domains still run on Postgres.

**Required:**

- Decide and document the migration boundary: Convex becomes the runtime data layer; NestJS becomes the integration worker or is retired.
- Move the remaining domain: costs, matching, alerts, channels, QuickBooks, write-back and month export.
- Replace `orgId` arguments with server-derived identity, or a signed internal worker credential.
- Add `ConvexProvider` and query/mutation hooks to `apps/web`, or keep the API as the only client and mark Convex as backend-only.
- Remove or archive the parallel Postgres path once cut over.
- Port the row-level isolation tests to Convex or prove equivalent per-org filtering.

**Done when:** the deployed Convex deployment has the production schema and functions, the chosen frontend path reads from it, no client can name another org, and the old Postgres path is either removed or documented as a temporary mirror.

## 0B. Landing lead capture and remaining schema models

**Current status:** the landing page posts to public `POST /api/leads`, which validates, normalises the phone to E.164 and writes `leads:submit`. `landing_lead` stores the contact, trade, message, source, path, referrer, UTM fields, marketing consent and admin notes. `landing_lead_event` records submitted, resubmitted, status and note events. A repeat email updates the existing lead, and marketing consent is mirrored into `consent_record`. `/admin/leads` lists and searches leads, changes status and owner notes, and shows the timeline behind `PLATFORM_ADMIN_TOKEN`.

**Gap:** lead follow-up delivery is still logged rather than emailed, and the supplied owner id is not yet linked to an internal user picker.

| Model | Why it is needed | Priority |
|---|---|---|
| `membership_invite` | Invite an office manager or bookkeeper to an existing org. Today only the owner is created at signup, and worker invites are not user accounts. | P0 |
| `auth_token` | Email verification and password reset. `auth_session` covers login only. | P0 |
| `auth_event` | Login failures, lockouts and session revocation for security review. `audit_log` is org-scoped and does not cover failed auth. | P1 |
| `worker_invite` | Track opt-in, opt-out, delivery and resend state separately from `channel_message`. Worker rows have no invite state today. | P1 |
| `write_back_batch` + `write_back_batch_item` | Persist a real batch, its trigger, status and per-item outcome. Batches currently live in `outbox.payload`, which makes non-dry-run recall and partial failure reporting fragile. | P0 |
| `close_period` | Persist close day and close month decisions, who closed them and which jobs were included. The screen currently derives state each time. | P0 |
| `notification_delivery` | Email/push delivery log, retry and unsubscribe state. In-app alerts do not reach an owner who is away. | P1 |
| `billing_customer`, `subscription`, `plan_limit`, `billing_invoice` | Stripe customer, trial, plan, entitlement and dunning state. | P1 |
| `usage_event` | Meter cost records, write-backs, workers and provider connections for plan limits and support. | P1 |
| `export_job` | History and status for month exports and full-tenant exports. | P1 |
| `consent_record`, `data_subject_request` | Marketing consent history and export/delete requests. The landing form now records consent, but there is no shared consent model. | P1 |
| `landing_lead_note` or reuse `landing_lead_event` | Sales notes and status transitions. `landing_lead_event` can carry notes; add an authenticated admin route first. | P2 |

**Next order:** the models in this table now exist and have API routes. The remaining work is provider integration: Stripe checkout/webhooks and entitlement enforcement, a real email sender for invite/reset/verification/digest messages, and an export/delete worker that produces files and carries out DSARs. Keep lead capture separate from tenant tables: a lead has no `org_id` until it converts, and `converted_org_id` is the only link.

**Done when:** an internal user can list a lead, change its status and see the event timeline without direct database access, and the P0 models above exist with tests. This is now true; the remaining done-when is provider delivery, not model or admin access.

## 1. Authentication, sessions, roles and tenant boundary

**Current status:** implemented. `auth_session` stores only a SHA-256 token hash; the browser uses the HttpOnly `fynance_session` cookie; `OrgGuard` resolves the active org, role and user; owner-only settings, org switching, session audit actor and role tests are present. `X-Org-Id` is no longer read by the API or web client.

**Residual gap:** no CSRF token or origin check beyond `SameSite=Lax`; cookie sessions need a deliberate CSRF decision. A security review is still open.

**Required:**

- Session-based or token-based authentication.
- Org membership and role model: owner, office, bookkeeper, technician.
- `OrgGuard` reads the authenticated session, not a caller-supplied header.
- Owner-only settings changes and owner-only destructive actions.
- Org switcher for users who belong to more than one org.
- Audit actor comes from the session, not “most senior member” placeholder.
- CSRF protection if cookie sessions are used.

**Done when:** removing `X-Org-Id` from every request does not break normal use, cross-org access fails with 403, and role tests cover owner/office/bookkeeper/technician boundaries.

## 2. Rate limits and security review

**Current status:** in-process sliding-window limits are wired for all `/api` routes: a 10/15-minute login and signup bucket keyed by IP, and a 300/minute general bucket keyed by session token or IP. Responses carry `X-RateLimit-Remaining` and `Retry-After`.

**Residual gap:** the limiter is per process, so two API replicas each allow the full quota; a shared store is still needed. Request-size policy, security headers, secret-rotation runbook, dependency/container scanning and the recorded security review are still open.

**Required:**

- Rate limits on auth, product APIs, webhook endpoints, file downloads and outbound message actions.
- Per-IP and per-org limits, with a stricter bucket for unauthenticated routes.
- Replay and duplicate handling documented for every webhook provider.
- Secret rotation runbook for Jobber, QuickBooks, Twilio, WhatsApp and token encryption.
- Review of attachment access, signed URLs, CORS, security headers and error messages.
- Dependency and container scanning in CI.

**Done when:** abuse tests show 429 responses at the configured limits, secrets are not present in logs or responses, and the security review has no open critical or high findings.

## 3. QuickBooks OAuth and live connection

**Current status:** implemented. `POST /api/connections/quickbooks/authorize` creates a single-use state row, `GET /api/oauth/quickbooks/callback` exchanges the code and stores realm, scopes and encrypted tokens, onboarding marks the step complete, and Connections/Onboarding expose Connect QuickBooks.

**Residual gap:** no Intuit sandbox or production connection has been verified. `QBO_LIVE_ENABLED` still defaults to false, so write-back is disabled until staging has real credentials and the production review clears. The capability probe and disconnect/reauthorize path still need live verification.

**Required:**

- `POST /api/connections/quickbooks/authorize` with state and PKCE or equivalent protection.
- `GET /api/oauth/quickbooks/callback` that exchanges the code, stores encrypted tokens, captures the realm id, scopes and capabilities.
- Disconnect and reauthorize flow.
- A “Connect QuickBooks” action on the connections screen.
- Capability probe that writes the real capability flags used by reconciliation and write-back.
- Clear seeded/demo mode labelling when no live connection exists.

**Done when:** a fresh sandbox org can connect, disconnect and reconnect QuickBooks, and `GET /api/quickbooks/status` reports a live connection with the correct realm and capabilities.

## 4. Durable background jobs, outbox worker and sync retry

**Current status:** still open. `processOutbox`, `retry`, QuickBooks sync and Jobber sync are endpoints or inline work. `closeJob` processes auto-on-close batches synchronously. Provider clients retry individual 429 responses, but there is no queue, cron, scheduler, sync lock or background retry loop.

**Required:**

- Background worker process or scheduled worker for `outbox`, QuickBooks reconciliation and Jobber sync retries.
- Retry with backoff, maximum attempts and a dead-letter or needs-manual state.
- Idempotency keys preserved across retries.
- Sync lock so two runs for the same connection and resource cannot overlap.
- Visible failed-sync state with a retry action.
- Webhook intake should return quickly and hand work to the worker where the provider contract requires it.

**Done when:** a forced provider failure retries automatically, ends in a visible failed/needs-manual state after the limit, and a manual retry succeeds without duplicating a purchase or attachment.

## 5. Batch recall, close-job wiring and write-back retry UI

**Current status:** mostly in. `write_back_batch` and `write_back_batch_item` persist dry-run and live batch metadata; `latestBatch` and `batchData` read the durable rows first, and recall marks the batch and items recalled. Close day and close month now record/reopen a `close_period` row through `/api/close-periods`. Residual gaps: the close-day screen does not yet call `POST /api/jobs/:id/close` for each job, failed write-backs have no inline retry action, and the outbox worker is still request-driven.

**Required:**

- Server endpoint and state transition for recalling a batch that has not been sent.
- Refusal to “recall” anything QuickBooks has already accepted; show the external id and require a compensating action instead.
- Close-day screen calls `POST /api/jobs/:id/close` where a job is being closed.
- Auto-on-close batch result is shown, including partial failure.
- Failed write-back rows show the reason and a retry action.
- Close-month view distinguishes queued, sent, succeeded, failed and needs-manual records.

**Done when:** a user can send, recall an unsent batch, close a job with auto-on-close, and retry a failed write-back entirely from the UI, with audit rows for each action.

## 6. Data safety

**Current status:** partly in. `export_job` now records month exports and `GET /api/exports` lists them; `consent_record` and `data_subject_request` give privacy requests a persisted queue through `/api/privacy`. Attachments still use `AttachmentStore` on local disk (`local:<sha256>`). There is no backup/restore, full tenant export worker, tenant deletion, retention policy or audit-log review surface.

**Required:**

- S3-compatible private object storage for receipts, with short-lived signed URLs.
- Backup schedule and tested restore procedure for Postgres and object storage.
- Full org export: jobs, costs, allocations, time entries, alerts, audit log and attachments manifest.
- Org deletion/offboarding with a defined retention period and proof of deletion.
- Audit-log read API and owner/bookkeeper review screen.
- Attachment retention and orphan cleanup.
- Documented data-processing and subprocessor list.

**Done when:** restore is tested from a backup into a clean environment, an org can export and delete its data, and audit entries can be reviewed without direct database access.

## 7. End-to-end verification

**Current status:** API and web builds pass, API lint passes with warnings, and the full API suite is 267/267. The live jobs list, manual create, jobs UI and chat send path are verified against the deployed Convex functions; the test account has three demo jobs. Chat routing was verified both ways: Marcus Lee's closed WhatsApp window sent by SMS with the fallback toast, and a simulated inbound WhatsApp on Dana Ruiz reopened the window for WhatsApp sends. The browser rendered Dana's receipt image full-size and played the voice note in the bubble. Docker/Postgres is unavailable here, so database invariant and RLS SQL were not run. No Jobber webhook replay or Intuit sandbox path was verified in this pass.

**Required:**

- Run `npm run db:up && npm run db:migrate && npm run db:test && npm run db:seed`.
- Browser smoke every screen with the API and mock flag off.
- Replay a Jobber webhook and prove idempotency.
- Run a QuickBooks sandbox purchase import, reconciliation, batch write and attachment upload.
- Run a Twilio/WhatsApp inbound media capture with signature verification.
- Add the smoke path to CI where credentials allow.

**Done when:** the seeded demo org completes every core workflow on a clean database, and the Jobber/QuickBooks sandbox checks have recorded results.

## 8. Owner notifications

**Gap:** alerts exist only in the app. `notification_delivery` and `GET /api/notifications/deliveries` now log and expose queued/sent/failed deliveries, but no email or push provider, scheduler, digest or unsubscribe flow is wired. `notification_kinds` mutes rules but does not deliver them.

**Required:**

- Email provider and verified sender domain.
- Push subscription or a deliberate decision to ship email-only first.
- Alert digest with quiet hours, frequency limits and per-type preferences.
- Delivery log and retry for failed notifications.
- Deep links from the notification to the alert or queue item.
- Unsubscribe and preference management.

**Done when:** a new high-severity alert reaches the owner by email or push within the configured window, obeys quiet hours, and a failed delivery is retried and visible.

## 9. Billing

**Gap:** no billing provider, checkout, tax or dunning flow. `billing_customer`, `subscription`, `plan_limit`, `billing_invoice` and `usage_event` now exist, `GET /api/billing` returns plan and usage compared with defaults, and `POST /api/billing/usage` records metered events. Stripe webhooks and entitlement enforcement are not wired.

**Required:**

- Stripe subscription and customer portal.
- Trial state and trial expiry behaviour.
- Plan limits: users, workers, connected providers, monthly cost records or write-backs.
- Entitlement checks in the API, not only the UI.
- Webhook handling for payment success, failure, cancellation and refund.
- Invoice and receipt emails.
- Internal admin view for plan and payment state.

**Done when:** a new org can start a trial, convert to paid, hit a plan limit with a clear upgrade path, and a failed payment changes access according to policy.

## 10. Onboarding

**Current status:** mostly implemented. Signup creates the org, owner membership, settings and checklist; `/onboarding` covers company, Jobber, QuickBooks, WhatsApp, worker invite and skip/complete; worker invites persist and send through SMS/WhatsApp; Connections and Workers expose the same actions later.

**Residual gap:** there is no first-sync wizard with progress, counts and failure recovery; onboarding only says the first sync can run from Connections. Empty-state and “what next after first sync” handling still need a full seed-free pass.

**Required:**

- Org creation and first-run checklist.
- Connect Jobber, connect QuickBooks.
- Add or import workers, assign phone and preferred channel.
- Send and track SMS/WhatsApp invites with opt-in and opt-out.
- First sync with progress, counts and failure recovery.
- Seed-free empty states for a new org.
- “What to do next” state after the first sync.

**Done when:** a new org can go from empty to first synced job and first invited worker without a developer or a database seed.

## 11. Production observability and error monitoring

**Current status:** partial. `x-request-id`, structured request logs with `org_id`/`user_id`, Prometheus `http_requests_total` and `http_request_duration_ms`, process gauges and optional `@nestjs/observe` exist. `GET /api/metrics` can require `METRICS_TOKEN`.

**Residual gap:** no business metrics for backlog, match confidence, extraction failures, write-back failures or provider lag; no dashboards, alert thresholds, error tracker, release context or on-call path.

**Required:**

- Error tracking with release and org context, respecting PII rules.
- Metrics for webhook lag, sync failures, review backlog, oldest unmatched age, match override rate, extraction failure rate and write-back failures.
- Dashboards and alert thresholds.
- Structured logs with request id, org id, connection id and job id.
- On-call or owner-visible incident path.

**Done when:** a synthetic failed sync and a synthetic write-back failure appear in monitoring with enough context to diagnose them without reading raw logs.

## 12. Legal

**Gap:** no terms of service, privacy policy, DPA or subprocessor documentation in the repository or product.

**Required:**

- Terms of service.
- Privacy policy covering receipts, worker phone numbers and provider tokens.
- US customer data-processing agreement.
- Subprocessor list.
- Cookie and analytics disclosure if applicable.
- Data retention and deletion commitments aligned with the implementation.

**Done when:** a paid customer can accept the terms, receive a DPA and find the privacy policy from the product and website.

## 13. LLM receipt extractor

**Gap:** `NoopReceiptExtractor` returns `null`, so the worker is asked for the total. There is no OCR/vision provider, confidence handling or extraction failure path beyond the stub contract.

**Required:**

- Choose a provider and record the decision.
- Implement the `ReceiptExtractor` adapter: image to vendor, date, total and line items, with confidence.
- Timeout, retry and cost controls.
- Store model name, confidence and extracted payload on the attachment.
- Low-confidence records become drafts or ask for the total; never invent a number.
- Fixture-based tests and a sandbox evaluation set.
- Do not let the model make allocation or duplicate decisions.

**Done when:** a receipt image produces a validated extraction with confidence, low-confidence results ask the worker, and the fallback path still works when the provider is unavailable.

## 14. Voice transcription and direct technician capture/PWA

**Gap:** inbound voice notes are stored and playable in chat, but there is no transcription API or worker. There is no direct upload/PWA capture endpoint; current capture is inbound SMS/WhatsApp media only.

**Required:**

- Direct receipt upload endpoint with presigned storage.
- Technician PWA capture flow.
- Voice note storage and transcription provider.
- Structured extraction from transcript: item, quantity, job hint, total.
- Consent/notice for recording where required.
- Same duplicate and matching pipeline after capture.

**Done when:** a technician can capture a receipt or voice note from a phone without SMS, and the resulting cost enters the same queue with audit and confidence.

## 15. Jobber estimate completeness and live verification

**Current status:** partially open. Estimate lines, category mapping, replacement semantics and job summary triggers are implemented and committed. The query still requests only `lineItems(first: 50)`; there is no pagination and no real-account fixture.

**Required:**

- Paginate estimate line items until exhausted.
- Verify field names, units, categories and total semantics against a real Jobber response.
- Confirm estimate changes replace the local snapshot correctly.
- Add a fixture from a real sanitized response.
- Verify schedule pace and crew-on-site against real visits and assignments.

**Done when:** a Jobber job with more than 50 line items imports all lines, and variance on a real account matches the provider quote.

## 16. Support

**Gap:** no in-app help, feedback path or support workflow.

**Required:**

- Help entry point in the app.
- Feedback or bug report path with org and route context.
- Support inbox and response expectation.
- Known-issues page for provider approvals and sync incidents.

**Done when:** a customer can report a problem from the screen where it happened and receive a tracked response.

## 17. Documentation and plan hygiene

**Current status:** partially fixed. `task.md` now marks Phases 0–8 complete, `README.md` documents sessions, onboarding, rate limits and QuickBooks OAuth, and `docs/architecture.md` describes the auth boundary. `gap.md` itself is stale until this update.

**Residual gap:** no single external-approval tracker; no Convex migration note in `task.md` or `docs/architecture.md`; `task.md` still uses the 0–8 phase numbering rather than the six-phase build order.

**Required:**

- Record external approval status in one place.
- Add the Convex cutover plan to `task.md` and `docs/architecture.md`.
- Keep `gap.md` as the ordered register until launch.
- Reconcile phase numbering once the Convex decision is final.

**Done when:** a new contributor can read `task.md`, `gap.md` and `docs/architecture.md` and see the same status without asking which phase is current or which database is authoritative.

## 18. New UX shell integration

**Current status:** `apps/web` now serves the `jobos-ux-spec` interface. Login, signup, onboarding steps, company/team-size persistence, provider skips, worker invites and onboarding completion go through the Nest API and Convex. Jobs, chats, workers, Today and the workbench read live tenant data; the owner screens still read the spec's mock `lib/data.ts`.

**Required:**

- Bind the remaining owner screens to the API and Convex.
- Move Jobber crew, timesheet and visit sync into Convex. The Workers page reads Convex `worker`, `job_visit`, `visit_assignment` and `job_worker_day`, but those rows are currently seed/manual; the timesheet path still writes Postgres.
- Replace the mock provider-connect fallback with live Jobber/QuickBooks OAuth once provider credentials are configured. Today an unconfigured provider marks its step skipped so onboarding can finish.
- Restore the settings and connection-management screens that the replaced UI did not carry over.

**Done when:** every signed-in screen reads tenant data from Convex, Jobber crew and timesheets land in Convex, and provider connection state matches the connections table.

## Already present, not gaps

- Deterministic matching on every ingest, duplicate-before-match ordering and settings-driven thresholds.
- All five alert producers with evidence, dedupe keys, lifecycle resolution and mute settings.
- Jobber jobs, expenses, timesheets, estimate lines and job summaries.
- Live Workers roster, invite, resend, thread links, capture counts and empty/loading/error states.
- Jobber OAuth start/callback and encrypted tokens.
- Twilio SMS and WhatsApp inbound capture with signature verification.
- Settings API/screen, job labels, owner flags, queue decisions, nudges and chat replies.
- RLS baseline and tenant isolation tests.
- Audit writes for the major decisions.
- QuickBooks OAuth, read/reconcile/write-back/batch/export logic, committed and covered by tests, pending live verification.
- Auth sessions, roles, org switching, owner-only settings and audit actor resolution.
- Onboarding checklist, worker invite persistence and connection flows.
- In-process rate limits, request IDs, structured request logs and Prometheus HTTP metrics.
- Web lint and removal of `ignoreBuildErrors`.
