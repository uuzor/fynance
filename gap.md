# Gap analysis and delivery order

Last updated: 27 Dec 2026

This file lists what is still missing from the six-phase build and the paid-product scope, in priority order. It is a gap register, not a replacement for `task.md`.

## Status snapshot

- Phases 0–4 are implemented: stack, seed, settings, labels, read data layer, write actions, matching, duplicate handling, five alert producers, Jobber estimate lines, job summaries, schedule pace and crew-on-site.
- QuickBooks read/reconcile/write-back, close day and close month exist in the working tree but are **uncommitted**. They pass tests and build, but are not yet a committed baseline.
- Phase 6 — auth, roles, rate limits, production observability and security review — has not started.
- Current verification: `npm test` passes 26 files / 177 tests; `npm run lint` and `npm run build` pass. Database invariant tests and live provider checks were not run in this environment.

## Priority summary

| # | Priority | Gap | Why it comes here |
| --- | --- | --- | --- |
| 0 | Start now | External provider approvals and accounts | Long lead times; they block launch even when code is ready |
| 1 | P0 | Authentication, sessions, roles and tenant boundary | Shared `X-Org-Id` is not authorization |
| 2 | P0 | Rate limits and security review | Public webhooks and tenant data need abuse controls |
| 3 | P0 | QuickBooks OAuth and live connection | Without it a real customer cannot connect QuickBooks |
| 4 | P0 | Durable background jobs, outbox worker and sync retry | Write-back and reconciliation currently depend on HTTP requests |
| 5 | P0 | Batch recall, close-job wiring and write-back retry UI | Close day is not fully operable without them |
| 6 | P0 | Data safety: backups, object storage, export/delete, retention and audit review | Customer financial data cannot be operated on a Docker volume and good intentions |
| 7 | P0 | End-to-end verification against Postgres, browsers and provider sandboxes | Unit tests are green, but no live tenant path is proven |
| 8 | P1 | Owner notifications: email, push and digest | In-app alerts do not reach an owner who is not looking |
| 9 | P1 | Billing: Stripe, trials and plan limits | Paid product cannot charge or enforce a plan |
| 10 | P1 | Onboarding: worker invites/add, QuickBooks connect, first sync | A new org cannot get to first value unaided |
| 11 | P1 | Production observability and error monitoring | Optional Observe is not a launch monitoring plan |
| 12 | P1 | Legal: terms, privacy policy and DPA | Required before paid US customer data |
| 13 | P2 | LLM receipt extractor | Capture works without it by asking for the total; it is an accuracy upgrade, not a launch blocker |
| 14 | P2 | Voice transcription and direct technician capture/PWA | Product depth after the office wedge is reliable |
| 15 | P2 | Jobber estimate line completeness and live verification | Current line items are capped and unverified against a real account |
| 16 | P2 | Support: in-app help and feedback path | Paid customers need a route when something breaks |
| 17 | P3 | Documentation and plan hygiene | Important for execution, not for runtime correctness |

## 0. Start now: external approvals and accounts

These are not code gaps. Start them immediately because they have external lead times and block launch.

- Apply for Jobber app approval.
- Register the QuickBooks sandbox and apply for QuickBooks production review.
- Register Twilio and WhatsApp senders, including 10DLC registration where required.
- Confirm WhatsApp template approval for messages sent outside the 24-hour window.

**Done when:** every production provider account is approved, the redirect URLs are registered, and the credentials are available to staging without being committed.

## 1. Authentication, sessions, roles and tenant boundary

**Gap:** every product route trusts `X-Org-Id`. There is no login, session, user identity, role check or org membership check. Anyone who knows an org UUID can act as that org.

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

**Gap:** there is no application-level rate limiting, request-size policy beyond raw-body handling, or recorded security review. Webhooks are public by design and product routes are currently only tenant-scoped by a header.

**Required:**

- Rate limits on auth, product APIs, webhook endpoints, file downloads and outbound message actions.
- Per-IP and per-org limits, with a stricter bucket for unauthenticated routes.
- Replay and duplicate handling documented for every webhook provider.
- Secret rotation runbook for Jobber, QuickBooks, Twilio, WhatsApp and token encryption.
- Review of attachment access, signed URLs, CORS, security headers and error messages.
- Dependency and container scanning in CI.

**Done when:** abuse tests show 429 responses at the configured limits, secrets are not present in logs or responses, and the security review has no open critical or high findings.

## 3. QuickBooks OAuth and live connection

**Gap:** token refresh exists, and the seed contains a fake QuickBooks connection. There is no authorize URL, callback route, state handling, realm capture or connection UI. A real customer cannot connect QuickBooks. Write-back also remains disabled by `QBO_LIVE_ENABLED=false`, so seeded mode can read seeded purchases but cannot send a real batch.

**Required:**

- `GET /api/connections/quickbooks/authorize` with state and PKCE or equivalent protection.
- `GET /api/oauth/quickbooks/callback` that exchanges the code, stores encrypted tokens, captures the realm id, scopes and capabilities.
- Disconnect and reauthorize flow.
- A “Connect QuickBooks” action on the connections screen.
- Capability probe that writes the real capability flags used by reconciliation and write-back.
- Clear seeded/demo mode labelling when no live connection exists.

**Done when:** a fresh sandbox org can connect, disconnect and reconnect QuickBooks, and `GET /api/quickbooks/status` reports a live connection with the correct realm and capabilities.

## 4. Durable background jobs, outbox worker and sync retry

**Gap:** reconciliation and outbox processing are request-triggered. There is no BullMQ queue, cron worker or scheduler. A failed sync or write-back waits for someone to call an endpoint.

**Required:**

- Background worker process or scheduled worker for `outbox`, QuickBooks reconciliation and Jobber sync retries.
- Retry with backoff, maximum attempts and a dead-letter or needs-manual state.
- Idempotency keys preserved across retries.
- Sync lock so two runs for the same connection and resource cannot overlap.
- Visible failed-sync state with a retry action.
- Webhook intake should return quickly and hand work to the worker where the provider contract requires it.

**Done when:** a forced provider failure retries automatically, ends in a visible failed/needs-manual state after the limit, and a manual retry succeeds without duplicating a purchase or attachment.

## 5. Batch recall, close-job wiring and write-back retry UI

**Gap:** batch recall is a local UI reset. The UI explicitly says QuickBooks writes are not recalled. `closeJob` and `auto_on_close` exist on the server but are not called by the close-day screen. Retry exists on the API but is not exposed in the UI.

**Required:**

- Server endpoint and state transition for recalling a batch that has not been sent.
- Refusal to “recall” anything QuickBooks has already accepted; show the external id and require a compensating action instead.
- Close-day screen calls `POST /api/jobs/:id/close` where a job is being closed.
- Auto-on-close batch result is shown, including partial failure.
- Failed write-back rows show the reason and a retry action.
- Close-month view distinguishes queued, sent, succeeded, failed and needs-manual records.

**Done when:** a user can send, recall an unsent batch, close a job with auto-on-close, and retry a failed write-back entirely from the UI, with audit rows for each action.

## 6. Data safety

**Gap:** attachments are stored on local disk. There is no backup/restore procedure, no full tenant export, no tenant deletion/offboarding flow, no retention policy and no audit-log review surface. RLS tests and audit writes exist, which is a good baseline but not an operations plan.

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

**Gap:** unit tests pass, but the database invariant tests were not run, and no live browser/API path was re-exercised against Postgres in this environment. Jobber and QuickBooks sandbox paths are unproven.

**Required:**

- Run `npm run db:up && npm run db:migrate && npm run db:test && npm run db:seed`.
- Browser smoke every screen with the API and mock flag off.
- Replay a Jobber webhook and prove idempotency.
- Run a QuickBooks sandbox purchase import, reconciliation, batch write and attachment upload.
- Run a Twilio/WhatsApp inbound media capture with signature verification.
- Add the smoke path to CI where credentials allow.

**Done when:** the seeded demo org completes every core workflow on a clean database, and the Jobber/QuickBooks sandbox checks have recorded results.

## 8. Owner notifications

**Gap:** alerts exist only in the app. There is no email, push, digest or delivery scheduler. `notification_kinds` mutes rules but does not deliver them.

**Required:**

- Email provider and verified sender domain.
- Push subscription or a deliberate decision to ship email-only first.
- Alert digest with quiet hours, frequency limits and per-type preferences.
- Delivery log and retry for failed notifications.
- Deep links from the notification to the alert or queue item.
- Unsubscribe and preference management.

**Done when:** a new high-severity alert reaches the owner by email or push within the configured window, obeys quiet hours, and a failed delivery is retried and visible.

## 9. Billing

**Gap:** no billing provider, subscription model, trial, plan limit, invoice, tax or dunning flow.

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

**Gap:** Jobber OAuth exists. QuickBooks OAuth is missing. Worker invites are UI toasts, not persisted or sent. There is no add-worker flow and no first-sync wizard.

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

**Gap:** `@nestjs/observe` is optional and inactive without keys. There are no metrics for backlog, match confidence, extraction failures, write-back failures or provider lag, and no configured error monitor.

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

**Gap:** the UI represents voice notes, but there is no transcription API or worker. There is no direct upload/PWA capture endpoint; current capture is inbound SMS/WhatsApp media only.

**Required:**

- Direct receipt upload endpoint with presigned storage.
- Technician PWA capture flow.
- Voice note storage and transcription provider.
- Structured extraction from transcript: item, quantity, job hint, total.
- Consent/notice for recording where required.
- Same duplicate and matching pipeline after capture.

**Done when:** a technician can capture a receipt or voice note from a phone without SMS, and the resulting cost enters the same queue with audit and confidence.

## 15. Jobber estimate completeness and live verification

**Gap:** estimate lines are implemented and committed, but the query requests only `lineItems(first: 50)`. There is no pagination, and the mapping has not been checked against a real Jobber account. This is the smallest gap in the list but it affects variance truthfulness.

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

**Gap:** `task.md` says “Phase 5 complete. Phase 6 next,” while estimate lines are committed and QuickBooks work is uncommitted. It uses the old 0–8 numbering, not the six-phase build order. `docs/architecture.md` still lists the implemented modules without `accounting` or `providers/quickbooks`.

**Required:**

- Update `task.md` to the six-phase order.
- Mark estimate work complete and QuickBooks in progress or complete, depending on the commit decision.
- Update the implemented-module list in `docs/architecture.md`.
- Record external approval status in one place.
- Keep `gap.md` as the ordered register until launch.

**Done when:** a new contributor can read `task.md`, `gap.md` and `docs/architecture.md` and see the same status without asking which phase is current.

## Already present, not gaps

- Deterministic matching on every ingest, duplicate-before-match ordering and settings-driven thresholds.
- All five alert producers with evidence, dedupe keys, lifecycle resolution and mute settings.
- Jobber jobs, expenses, timesheets, estimate lines and job summaries.
- Jobber OAuth start/callback and encrypted tokens.
- Twilio SMS and WhatsApp inbound capture with signature verification.
- Settings API/screen, job labels, owner flags, queue decisions, nudges and chat replies.
- RLS baseline and tenant isolation tests.
- Audit writes for the major decisions.
- QuickBooks backend read/reconcile/write-back/batch/export logic in the working tree, pending commit and live verification.
- Web lint and removal of `ignoreBuildErrors`.
