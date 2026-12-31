# AGENTS.md

Monorepo notes for coding agents.

## Layout

- `apps/api` — NestJS 12, ESM (`type: module`), Vitest, oxlint. Relative imports need a `.js` extension; `__dirname` does not exist.
- `apps/web` — the `jobos-ux-spec` interface on Next.js 16 App Router, React 19, Tailwind CSS v4 and shadcn/ui (`base-nova` style, `cn` package for class merging).
- Root `package.json` — npm workspaces (`apps/*`) plus the `dev`, `build`, `lint`, `test` scripts.

## Conventions

- Install dependencies from the repository root, scoped to a workspace: `npm install <pkg> --workspace web`.
- The API mounts everything under the `/api` prefix (`setGlobalPrefix('api')`) and reads `PORT` (default 3001) and `CORS_ORIGIN` through `@nestjs/config`.
- `apps/web` serves the `jobos-ux-spec` UI. Login, signup, onboarding, settings, jobs, chats, workers, Today, the workbench, owner view and notifications persist through `lib/api.ts` and the feature stores. `lib/data.ts` is types, formatting helpers and static UI metadata only.
- Add shadcn/ui components from `apps/web`: `npx shadcn@latest add <component>`.

## Docs and database

- `idea.md` is the product spec. `docs/integrations.md` holds provider API findings with `[Confirmed]` / `[Reported]` / `[Verify]` tags. `docs/architecture.md` holds the data and backend design. `docs/today.md` maps the Today tabs, their current mock sources, the live API inventory and the missing pieces. `docs/deployment.md` is the Unkey Compute + Convex production path.
- Unkey project `fynance` has a `fynance` web app (root `apps/web`) and an `api` app (root `.`, Dockerfile `apps/api/Dockerfile`). The web app proxies `/api/*` through `API_PROXY_TARGET`; leave `NEXT_PUBLIC_API_URL` unset so the session cookie stays same-origin. `render.yaml` remains a fallback deployment.
- Unkey injects `PORT`; the web start script must keep `next start -H 0.0.0.0 -p ${PORT:-3000}`. The API still needs `DATABASE_URL` for QuickBooks reconciliation and write-back.
- `db/schema.sql` is the baseline schema (PostgreSQL 15+). `db/roles.sql` creates the non-owner application role that row level security expects.
- `npm run db:up` starts Postgres 17 in Docker; `db:migrate`, `db:seed` and `db:test` wrap `db/schema.sql`, `db/seed.sql` and the test files. `db/seed.sql` rebuilds the G&M Outdoor demo org (`f1a2b3c4-0000-4000-8000-000000000001`) and is re-runnable.
- `db/tests/invariants.sql` and `db/tests/rls.sql` run inside a transaction and roll back. Run them with `psql -v ON_ERROR_STOP=1 -d <db> -f <file>`.
- Office choices live in `org_settings` (one row per org): duplicate mode, matching thresholds, alert thresholds, quiet hours, write-off and batch behaviour, channel defaults. Do not hard-code those decisions elsewhere.
- A job keeps its provider `title`/`job_number`; `display_name` and `reference` are the user-editable label and short code. Resolve the label as `display_name → title → job_number`.
- Money is `bigint` cents everywhere. Convert provider floats once, in the normaliser.
- Every tenant query goes through `DbService.withOrg`, which sets `app.org_id` for the transaction. Never query a tenant table without it: row level security returns zero rows rather than raising.
- Cross-tenant lookups are narrow, opt-in SELECT policies: `channel_sender_lookup` on `worker` (`withChannelLookup`), `webhook_intake` on `connection`, and session resolution (`withSessionLookup` for `auth_session`, `org`, `membership`). Do not add broader ones.
- `cost_record_link` stages a duplicate as `proposed`; only a `confirmed` link supersedes the weaker record. Aggregates already skip `superseded_by_id`, so do not filter again in queries.

## Web data layer

- Auth, onboarding, jobs, chats, workers and connections are live in `apps/web`: `lib/api.ts` talks to the Nest API on the same origin through the Next `/api` rewrite, and the session cookie is sent with every request.
- `components/auth/auth-provider.tsx` maps the API onboarding checklist onto the spec's six-step local shape. Company name and employee count persist through `PATCH /api/onboarding/company`, provider skips through `POST /api/onboarding/steps/:step/skip`, worker invites through `POST /api/workers`, and completion through `POST /api/onboarding/complete`.
- Provider connect attempts the real Jobber/QuickBooks OAuth start. When credentials are absent it marks the step skipped so onboarding can finish. `/app/connections` shows `configured` from `GET /api/connections/health` and disables Connect/Reconnect until the matching client id and secret exist.
- Jobs, chats and workers are live through `lib/jobs-store.tsx`, `components/chats/thread-store.tsx` and `components/workers/workers-store.tsx`. Settings is live through `components/settings/settings-view.tsx`. Today is live through `components/today/today-store.tsx`. The workbench is live through `components/queue-store.tsx` and `lib/adapters/queue.ts`; owner view, notifications, invite suggestions and job-dossier extras also read live API data.
- In the hosted runtime, start the web app on port 12000 (`PORT=12000 npm run start --workspace web`). The public `work-1` host maps to 12000, and Next rewrites `/api/*` to the API on `localhost:3001`.
- The workbench queue reads `GET /api/matched` for open and matched costs, `GET /api/jobs` for picker/context labels and `GET /api/jobs/:id` for the context pane. Decisions post through `POST /api/costs/:id/actions`; `queue-store.tsx` removes the item locally after the API accepts it, and `workbench.tsx` calls `refreshJob` so the context pane totals update. Keep job references in toasts and confirm labels, not UUIDs.

## Frontend data audit

- `lib/data.ts` now holds shared types, formatting helpers and static UI metadata only. Do not add seeded jobs, workers, threads, notifications or owner/org snapshots there; those come from `lib/api.ts` through a provider or adapter.
- `components/queue-store.tsx` exposes `alerts` from `GET /api/alerts?status=open`; `notifications-view.tsx` maps alert types to labels/actions. `notificationsOpen` is the live count minus local snoozes, so the sidebar badge updates without a reload.
- `components/owner/owner-view.tsx` reads jobs from `lib/jobs-store.tsx`, flags through `POST /api/jobs/:id/flags`, and the signed-in user from `useAuth()`. It loads the visible job detail on demand so timeline/photos stay live without fetching every dossier.
- `components/jobs/job-dossier.tsx` reads draft/sent change orders from `GET /api/today/floor` for the **Extra to bill** block. Chat links come from the parsed cost record's job id; never hard-code a demo thread or job id.
- `components/onboarding/invite-step.tsx` suggests workers from `GET /api/workers`; the API invite path still lives in `auth-provider.tsx`.

## Landing page

- The landing page is static marketing copy plus screenshots, except the walkthrough form at `#walkthrough`. `components/landing/landing-lead-form.tsx` posts to `POST /api/leads`; it reads UTM/referrer data from the browser at submit time, so do not wrap it in a Suspense boundary for search params.
- `convex/leads.ts` owns `landing_lead` and `landing_lead_event`. A repeat email updates the existing lead and appends a `resubmitted` event. Leads are not tenant rows: keep them out of `org_id` scopes until conversion, and use `converted_org_id` for the link.
- `POST /api/leads` is public and uses the lead rate-limit bucket (`RATE_LIMIT_LEAD_MAX`, `RATE_LIMIT_LEAD_WINDOW_SECONDS`). Keep it out of the auth bucket and keep validation in `LeadsService`.

## Today

- `/app/today` has three tabs: `floor`, `close-day`, `close-month`. `components/today/today-store.tsx` loads `GET /api/today/floor` once and exposes `refresh()`; the tabs are presentational.
- `GET /api/today/floor` is backed by `convex/today.ts`. `visits` and `onSite` come from `job_visit`, `visit_assignment`, `job_worker_day` and `worker`; `receiptChase` comes from open `missing_receipt` alerts; `writtenOffToday` reads cost records whose `match_method` starts with `write_off:`.
- Receipt follow-up has two paths. `POST /api/cost-records/:id/nudge` only works when a worker is waiting. `POST /api/cost-records/:id/write-off` is for unallocated costs; allocated costs use `POST /api/cost-records/:id/waive-receipt`, which sets `cost_record.receipt_waived_at` and resolves the missing-receipt alert without removing the expense from the job.
- Close day raises change orders through `POST /api/change-orders` (`convex/changeOrders.ts`), sends the QuickBooks batch through `POST /api/write-back/batches`, and labels the result with `mode`/`capability`. Do not call a `dry_run` batch sent.
- Close month reads `GET /api/exports/month?month=YYYY-MM`; CSV is the same route with `format=csv`. The browser download helper is `downloadMonthExport()` in `lib/api.ts`.

## Backend modules

- `connections` owns Jobber/QuickBooks OAuth and tokens. Tokens are AES-256-GCM encrypted with `TOKEN_ENCRYPTION_KEY`; never log or return a token. OAuth `state` rows store a validated app-relative `returnTo` path used by both callback redirects. Health returns `configured`, `connectionId`, `lastSyncAt` and probes for the live connections screen.
- `auth` owns `/api/auth/signup|login|logout|session|switch-org`. Signup creates org, owner membership, `org_settings`, `org_onboarding` and `auth_session` in one `withOrg` transaction. Session responses include `onboardingCompleted`.
- `onboarding` owns `/api/onboarding` state and step mutations (owner-only writes, skippable). `org_onboarding.completed_at` rolls up when every step is completed or skipped; orgs without a row are treated as complete.
- `settings` owns `org_settings`. `GET`/`PATCH /api/settings` validate ranges and cross-field rules (ask ≤ auto, default channel enabled), upsert the row, and write only changed fields to `audit_log`. Changes are attributed to `requestActorId(orgId)`, so the session actor is used when present.
- `jobs` owns job reads, user labels and owner flags. `GET /api/jobs` searches label, reference, customer and job number. `PATCH /api/jobs/:id` changes only `display_name` and `reference`; provider title and job number stay untouched, and only changed fields enter `audit_log`. `owner_flag` is the short owner note pinned to a job; it is not an alert. Job ids are UUIDs.
- `costs` owns review, allocation and dismissal. `cost-actions.service.ts` owns corrections, write-off, duplicate confirm/reject, time-entry placement and nudges. CostsService audits allocate/dismiss/dispute; every new action writes `audit_log` too.
- `providers/jobber` owns the GraphQL transport, the query strings and the mapper. Mapping to canonical rows happens only in `jobber.mapper.ts`, so tests stay offline.
- `sync` upserts jobs, expenses and timesheets. Every row is idempotent on `ingest_key`; a re-sync must never duplicate. After each resource it runs the post-ingest sweep: expenses go through `CostIngestService` (duplicates then matching), then `AlertsService.evaluate` refreshes the five alert rules.
- `webhooks` verifies `X-Jobber-Hmac-SHA256` over the raw body, writes `webhook_event`, then syncs out of band. Keep the response path free of database work beyond the inbox insert.
- Product routes use `OrgGuard`, which resolves the opaque session cookie or bearer token and pins the active org. Never trust an org id from the caller; row level security is what protects the data.
- `bigint` is parsed as a number globally in `db.service.ts`, because every int8 here is cents or minutes.
- `leads` owns the public landing form intake. It normalises the phone in `LeadsService`, writes through `leads:submit`, and never returns the stored row to the browser.
- `alerts` owns the five MVP rules. `AlertsService.evaluate` upserts on stable dedupe keys (`unmatched:cost:<id>`, `receipt:cost:<id>`, `margin:job:<id>`, `extra:job:<id>`, `duplicate:link:<primary>:<duplicate>`), resolves rules that stop matching, and reads thresholds from `org_settings`. `notification_kinds[type] = false` mutes that rule.
- `matching` owns `CostIngestService`, the one entry point for duplicate detection plus scoring. Sync calls `sweep()` after expenses; channel capture and cost corrections call `process()`.
- There is no Mastra or agent runtime here. Pipelines are plain Nest services: verify, persist, normalise, duplicate, match, alert. Keep model calls behind `ReceiptExtractor` and keep money/matching deterministic.
- Ranking ties break on job id, duplicate ties on record id, and capped pipeline queries end with an id tie-breaker. Keep that rule when adding a `limit`.

## Jobs page

- `convex/jobs.ts` owns the job list, enriched dossier read, owner flags, manual creation and label updates. `convex/sync.ts` owns the Jobber import run and idempotent job upserts.
- `POST /api/jobs` validates input in `normaliseCreateJob` before calling `jobs:createManual`; Jobber imports go through `JobberJobSyncService` at `POST /api/connections/:id/sync/jobs`.
- The web app reads jobs through `lib/jobs-store.tsx` and maps API rows in `lib/adapters/jobs.ts`. Components under `components/jobs` keep their visual markup; add behavior through the provider.
- Deploy with `npx convex deploy --env-file .env`; the deploy key lives in the gitignored `.env`. Manual create depends on deployed `jobs:createManual`, not just local code.

## Chats page

- `convex/threads.ts` groups `channel_message` rows into worker threads and adds job, cost, parse-card and channel-routing metadata. `/api/threads` is a thin read/send wrapper.
- `apps/web/components/chats/thread-store.tsx` loads `/api/threads`, maps rows in `lib/adapters/threads.ts`, and keeps the visible list in sync after sends. The provider lives in `app/app/layout.tsx` so the sidebar unread count is live.
- Chat sends let the channel router choose the route; do not pin the last message's channel in `ThreadsService.send`.
- Inbound images and voice notes are stored as attachments and linked to the `channel_message` through `media_refs`. Images open full-size and audio plays in the bubble; voice notes are stored even though transcription is not implemented.

## Workers page

- `/api/workers` is the live roster. `components/workers/workers-store.tsx` loads it, polls while visible and exposes `invite` and `resend`; `lib/adapters/workers.ts` formats the DTO for the spec UI.
- The invite sheet calls `POST /api/workers` and reports the actual channel, delivery and `inviteError`. Reminders call `POST /api/workers/:id/invite`. Both surface SMS fallback instead of assuming the requested channel.
- `threadId` is the worker id when a thread exists. Link to `/app/chats/<threadId>`; never link a worker name.
- `workers:list` counts inbound media as captures, uses the org timezone for "today", and only reports `onJob` when the open visit started on the current local date.
- Convex `worker`, `job_visit`, `visit_assignment` and `job_worker_day` rows are currently seed/manual. Jobber timesheet and crew sync still writes Postgres, so a production Jobber crew does not appear here until that sync moves to Convex.

## Connections page

- `/app/connections` reads `GET /api/connections/health`. Connect/Reconnect posts to `POST /api/connections/jobber|quickbooks/authorize` with `returnTo=/app/connections`; Disconnect calls `DELETE /api/connections/:id`.
- The OAuth callback redirects to `WEB_APP_URL` with `?status=connected|denied|error`; the page shows the result, strips the query and refreshes health. `APP_BASE_URL` must be the public origin that serves `/api/oauth/*/callback`.
- Jobber and QuickBooks client credentials are not present in this runtime, so the page shows setup hints and disables Connect. Add `JOBBER_CLIENT_ID`/`JOBBER_CLIENT_SECRET` or `QBO_CLIENT_ID`/`QBO_CLIENT_SECRET` to `apps/api/.env`, register the matching callback URL with the provider, and restart the API.

## Settings page

- `/app/settings` is owner-only and edits four behaviours: when a batch is prepared, how it runs (`auto`, `dry_run`, `live`), receipt follow-up and change-order mode.
- `batchExecution: 'dry_run'` exposes **Run dry run now**. It calls `POST /api/write-back/batches` and renders the batch id, approved/skipped counts and QuickBooks ids. The server records the batch and receipt but sends nothing to QuickBooks.
- The Settings and Connections routes live in the sidebar `Setup` group. Keep `SECONDARY_NAV` free of duplicates because it feeds the command palette.

## Channels

- `apps/api/src/channels` holds one `MessageChannel` interface with Twilio SMS and WhatsApp adapters. Webhooks live at `/api/webhooks/twilio/sms` and `/api/webhooks/whatsapp`; both verify a signature and need no auth.
- `ChannelsService.sendToWorker` is the office-to-worker path. It inserts the outbound row before delivery, audits the attempt, and degrades to `delivery: 'logged'` when no provider credentials exist.
- `channels/routing.ts` owns the WhatsApp 24-hour rule. A free-form WhatsApp send is allowed only while `now < last inbound WhatsApp + 24h`; outside that window the router falls back to SMS, and an inbound WhatsApp message reopens the window. WhatsApp is the default channel for new orgs and new workers.
- `WorkersService.invite` creates a `manual` worker and calls `sendToWorker`; the worker is kept if delivery fails and the response reports `inviteError`. `resendInvite` reuses the same path.
- Twilio signs the URL it called, so set `TWILIO_PUBLIC_URL` behind a proxy.
- Inbound media is stored before extraction. `insertMessageAttachment` keeps audio with no cost record, and `attachStoredMedia` points the message at the stored attachment so the office can play it.
- `RECEIPT_EXTRACTOR` is bound to `NoopReceiptExtractor`, which returns null so the worker is asked for the total. Replace the binding, not the call sites.
- `STOP`/`START` replies call `workerInvites:respond`; use the resolved worker id so opt-out works after the original invite is no longer pending.

## Launch settings

- `apps/api/src/platform` holds team invites, auth accept-invite, billing usage, privacy, exports, notification deliveries, close periods and the platform lead admin API.
- `PLATFORM_ADMIN_TOKEN` gates `/api/admin/leads`. An empty token makes the admin API return 503; the token is not a user account and is not stored in Convex.
- Team invites store only a SHA-256 token hash. The API returns the single-use `/accept-invite?token=` link once.
- Close day/month write a `close_period` row through `/api/close-periods`; do not derive closed state only in the UI.
- `write_back_batch` and `write_back_batch_item` are the durable batch record. `writeback:latestBatch` and `writeback:batchData` read them first and keep the old outbox path as a fallback.
- Run `npx convex dev --once` after schema or Convex module changes; it validates against existing dev documents before regenerating `convex/_generated`.

## Verification

- `npm run build` builds both apps; `npm run lint` and `npm test` cover style and API tests. The full API suite is `npx vitest run --config apps/api/vitest.config.ts`; it is green (267 tests). Web type checks and lint run with `npx tsc --noEmit -p apps/web/tsconfig.json` and `npm run lint --workspace web`.
