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
- Unkey project `fynance` has a `fynance` web app (root `apps/web`) and an `api` app (root `.`, Dockerfile `apps/api/Dockerfile`). The web app keeps an `/api/*` rewrite through `API_PROXY_TARGET` for future integration; the cloned demo does not call it yet. `render.yaml` remains a fallback deployment.
- Unkey injects `PORT`; the web start script must keep `next start -H 0.0.0.0 -p ${PORT:-3000}`. Convex is the only runtime data store; there is no `DATABASE_URL`.
- `convex/schema.ts` is the canonical schema. `convex/seed.ts` rebuilds the G&M Outdoor demo org (`f1a2b3c4-0000-4000-8000-000000000001`) and is re-runnable. Apply local changes with `npx convex dev --once`; deploy with `npx convex deploy`.
- Office choices live in `org_settings` (one row per org): duplicate mode, matching thresholds, alert thresholds, quiet hours, write-off and batch behaviour, channel defaults. Do not hard-code those decisions elsewhere.
- A job keeps its provider `title`/`job_number`; `display_name` and `reference` are the user-editable label and short code. Resolve the label as `display_name → title → job_number`.
- Money is `bigint` cents everywhere. Convert provider floats once, in the normaliser.
- Every tenant query takes an `orgId` and scopes rows through `byOrg` or an org-scoped index in `convex/lib.ts`. The Nest API is the only Convex client; do not expose Convex directly to browsers.
- Cross-tenant lookups are narrow: `webhooks:resolveConnection` maps a provider account to a connection before the org is known, and auth session functions resolve a token before the org is known. Do not add broader ones.
- `cost_record_link` stages a duplicate as `proposed`; only a `confirmed` link supersedes the weaker record. Aggregates already skip `superseded_by_id`, so do not filter again in queries.

## Frontend (`apps/web`)

- `apps/web` is the cloned `uuzor/jobos-ux-spec` demo. It is not the previous API-backed app: there is no `lib/api.ts`, no session cookie and no live feature stores.
- Auth, session, onboarding and invites are demo-grade localStorage in `lib/account.ts` and `components/auth/auth-provider.tsx`. Jobs, chats, workers, Today, the workbench, owner view and notifications read the static seed in `lib/data.ts`.
- `next.config.mjs` keeps the `/api/*` rewrite to `API_PROXY_TARGET` for future integration, but no current component calls the API. Add adapters deliberately; do not assume the old `lib/adapters` or `lib/*-store` files exist.
- `app/app` is the authenticated shell; top-level `/app/*` routes use the demo data. The config redirects `/today`, `/jobs`, `/inbox`, `/workers`, `/notifications`, `/connections` and `/owner` into `/app/...`.
- The web start script must keep `next start -H 0.0.0.0 -p ${PORT:-3000}`. The clone has no lint script; use `npx tsc --noEmit -p apps/web/tsconfig.json` for types and `npm run build --workspace web` for the build.
- Add shadcn/ui components from `apps/web`: `npx shadcn@latest add <component>`.

## Channels

- `apps/api/src/channels` holds one `MessageChannel` interface with Twilio SMS and WhatsApp adapters. Webhooks live at `/api/webhooks/twilio/sms` and `/api/webhooks/whatsapp`; both verify a signature and need no auth.
- `ChannelsService.sendToWorker` is the office-to-worker path. It inserts the outbound row before delivery, audits the attempt, and degrades to `delivery: 'logged'` when no provider credentials exist.
- `channels/routing.ts` owns the WhatsApp 24-hour rule. A free-form WhatsApp send is allowed only while `now < last inbound WhatsApp + 24h`; outside that window the router falls back to SMS, and an inbound WhatsApp message reopens the window. WhatsApp is the default channel for new orgs and new workers.
- `WorkersService.invite` creates a `manual` worker and calls `sendToWorker`; the worker is kept if delivery fails and the response reports `inviteError`. `resendInvite` reuses the same path.
- Twilio signs the URL it called, so set `TWILIO_PUBLIC_URL` behind a proxy.
- Inbound media is stored before extraction. `insertMessageAttachment` keeps audio with no cost record, and `attachStoredMedia` points the message at the stored attachment so the office can play it.
- `CaptureInterpreter` calls StepFun (`https://api.stepfun.ai/v1`, `step-3.7-flash` by default) with strict JSON schemas. `RECEIPT_EXTRACTOR` remains a `NoopReceiptExtractor` fallback for when `STEPFUN_API_KEY` is absent; do not bypass validation or the rules fallback.
- `JobClassifier` may only choose from the candidate job ids supplied by `matching:candidatesForAi`. Persist its output as `match_candidate` with `model_version = 'llm:<model>'`; never invent a job or amount.
- `STOP`/`START` replies call `workerInvites:respond`; use the resolved worker id so opt-out works after the original invite is no longer pending.

## Launch settings

- `apps/api/src/platform` holds team invites, auth accept-invite, billing usage, privacy, exports, notification deliveries, close periods and the platform lead admin API.
- `PLATFORM_ADMIN_TOKEN` gates `/api/admin/leads`. An empty token makes the admin API return 503; the token is not a user account and is not stored in Convex.
- Team invites store only a SHA-256 token hash. The API returns the single-use `/accept-invite?token=` link once.
- Close day/month write a `close_period` row through `/api/close-periods`; do not derive closed state only in the UI.
- `write_back_batch` and `write_back_batch_item` are the durable batch record. `writeback:latestBatch` and `writeback:batchData` read them first and keep the old outbox path as a fallback.
- Run `npx convex dev --once` after schema or Convex module changes; it validates against existing dev documents before regenerating `convex/_generated`.

## Verification

- `npm run build` builds both apps; `npm run lint` and `npm test` cover API style and offline tests. The full API suite is `npx vitest run --config apps/api/vitest.config.ts`. Type-check the cloned web app with `npx tsc --noEmit -p apps/web/tsconfig.json`; it has no lint script.
- `STEPFUN_LIVE_TESTS=1 npm run test:integration --workspace api` runs the paid live StepFun protocol, text, vision and classifier checks in `src/ai/stepfun.integration.spec.ts`. Normal `npm test` skips them.
