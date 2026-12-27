# AGENTS.md

Monorepo notes for coding agents.

## Layout

- `apps/api` — NestJS 12, ESM (`type: module`), Vitest, oxlint. Relative imports need a `.js` extension; `__dirname` does not exist.
- `apps/web` — Next.js 16 App Router with React 19, Tailwind CSS v4 and shadcn/ui (`base-nova` style, `cn` package for class merging).
- Root `package.json` — npm workspaces (`apps/*`) plus the `dev`, `build`, `lint`, `test` scripts.

## Conventions

- Install dependencies from the repository root, scoped to a workspace: `npm install <pkg> --workspace web`.
- The API mounts everything under the `/api` prefix (`setGlobalPrefix('api')`) and reads `PORT` (default 3001) and `CORS_ORIGIN` through `@nestjs/config`.
- `apps/web` is the UX spec frontend. It reads the API through `lib/read-data.tsx` and `lib/api.ts`; mock data in `lib/data.ts` is only a design/offline fallback.
- Add shadcn/ui components from `apps/web`: `npx shadcn@latest add <component>`.

## Docs and database

- `idea.md` is the product spec. `docs/integrations.md` holds provider API findings with `[Confirmed]` / `[Reported]` / `[Verify]` tags. `docs/architecture.md` holds the data and backend design.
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

- Views use `useReadData()` for jobs, queue, matched, workers, threads, notifications and connections. Do not import `JOBS`, `WORKERS` or `THREADS` into components.
- `ReadDataProvider` starts empty in API mode, polls every 15 seconds, and falls back to the demo fixture only when every read is unreachable. A failed mutation restores the local item.
- Queue decisions persist through `POST /api/cost-records/:id/{allocate,write-off,duplicate/confirm,duplicate/reject}` and the matching `time-entries/:id/*` routes. Corrections use `PATCH /api/cost-records/:id`. Job label edits use `PATCH /api/jobs/:id`.
- `QueueItem.kind` decides whether a decision targets a cost record or a time entry; labour entries allocate to one job and cannot split.
- Owner flags load with the rest of the read data and persist through `GET /api/jobs/owner-flags` and `POST /api/jobs/:id/flags`.
- Chat replies use `POST /api/threads/:id/messages`; nudge uses `POST /api/cost-records/:id/nudge`. Both write `channel_message` and `audit_log`. When Twilio or WhatsApp is not configured the message is logged, not sent.
- Write-off reads `org_settings.write_off_mode` and `write_off_requires_reason`; the UI always sends a reason so a reason-required org keeps working.
- Receipt images are fetched with the session cookie, so render them with `components/attachment-image.tsx`, not a bare `next/image` against `/api/attachments`.
- Auth screens live at `/login`, `/signup` and `/onboarding`; `AuthGuard` sends sessions with `onboardingCompleted=false` to `/onboarding`. The onboarding checklist is owner-editable and skippable, with Jobber/QuickBooks OAuth returning to `/onboarding?step=...` and `POST /api/workers` sending real invites.

## Backend modules

- `connections` owns Jobber/QuickBooks OAuth and tokens. Tokens are AES-256-GCM encrypted with `TOKEN_ENCRYPTION_KEY`; never log or return a token. OAuth `state` rows store a validated app-relative `returnTo` path used by both callback redirects.
- `auth` owns `/api/auth/signup|login|logout|session|switch-org`. Signup creates org, owner membership, `org_settings`, `org_onboarding` and `auth_session` in one `withOrg` transaction. Session responses include `onboardingCompleted`.
- `onboarding` owns `/api/onboarding` state and step mutations (owner-only writes, skippable). `org_onboarding.completed_at` rolls up when every step is completed or skipped; orgs without a row are treated as complete.
- `settings` owns `org_settings`. `GET`/`PATCH /api/settings` validate ranges and cross-field rules (ask ≤ auto, default channel enabled), upsert the row, and write only changed fields to `audit_log`. Until sessions land, changes are attributed to the org's most senior member.
- `jobs` owns job reads, user labels and owner flags. `GET /api/jobs` searches label, reference, customer and job number. `PATCH /api/jobs/:id` changes only `display_name` and `reference`; provider title and job number stay untouched, and only changed fields enter `audit_log`. `owner_flag` is the short owner note pinned to a job; it is not an alert. Job ids are UUIDs.
- `costs` owns review, allocation and dismissal. `cost-actions.service.ts` owns corrections, write-off, duplicate confirm/reject, time-entry placement and nudges. CostsService audits allocate/dismiss/dispute; every new action writes `audit_log` too.
- `providers/jobber` owns the GraphQL transport, the query strings and the mapper. Mapping to canonical rows happens only in `jobber.mapper.ts`, so tests stay offline.
- `sync` upserts jobs, expenses and timesheets. Every row is idempotent on `ingest_key`; a re-sync must never duplicate. After each resource it runs the post-ingest sweep: expenses go through `CostIngestService` (duplicates then matching), then `AlertsService.evaluate` refreshes the five alert rules.
- `webhooks` verifies `X-Jobber-Hmac-SHA256` over the raw body, writes `webhook_event`, then syncs out of band. Keep the response path free of database work beyond the inbox insert.
- Product routes use `OrgGuard`, which resolves the opaque session cookie or bearer token and pins the active org. Never trust an org id from the caller; row level security is what protects the data.
- `bigint` is parsed as a number globally in `db.service.ts`, because every int8 here is cents or minutes.
- `alerts` owns the five MVP rules. `AlertsService.evaluate` upserts on stable dedupe keys (`unmatched:cost:<id>`, `receipt:cost:<id>`, `margin:job:<id>`, `extra:job:<id>`, `duplicate:link:<primary>:<duplicate>`), resolves rules that stop matching, and reads thresholds from `org_settings`. `notification_kinds[type] = false` mutes that rule.
- `matching` owns `CostIngestService`, the one entry point for duplicate detection plus scoring. Sync calls `sweep()` after expenses; channel capture and cost corrections call `process()`.
- There is no Mastra or agent runtime here. Pipelines are plain Nest services: verify, persist, normalise, duplicate, match, alert. Keep model calls behind `ReceiptExtractor` and keep money/matching deterministic.
- Ranking ties break on job id, duplicate ties on record id, and capped pipeline queries end with an id tie-breaker. Keep that rule when adding a `limit`.

## Channels

- `apps/api/src/channels` holds one `MessageChannel` interface with Twilio SMS and WhatsApp adapters. Webhooks live at `/api/webhooks/twilio/sms` and `/api/webhooks/whatsapp`; both verify a signature and need no auth.
- `ChannelsService.sendToWorker` is the office-to-worker path. It inserts the outbound row before delivery, audits the attempt, and degrades to `delivery: 'logged'` when no provider credentials exist.
- `WorkersService.invite` creates a `manual` worker and calls `sendToWorker`; the worker is kept if delivery fails and the response reports `inviteError`. `resendInvite` reuses the same path.
- Twilio signs the URL it called, so set `TWILIO_PUBLIC_URL` behind a proxy.
- `RECEIPT_EXTRACTOR` is bound to `NoopReceiptExtractor`, which returns null so the worker is asked for the total. Replace the binding, not the call sites.

## Verification

- `npm run build` builds both apps; `npm run lint` and `npm test` cover style and API tests. Web type checks and lint run with `npx tsc --noEmit -p apps/web/tsconfig.json` and `npm run lint --workspace web`.
