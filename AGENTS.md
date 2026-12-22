# AGENTS.md

Monorepo notes for coding agents.

## Layout

- `apps/api` — NestJS 12, ESM (`type: module`), Vitest, oxlint. Relative imports need a `.js` extension; `__dirname` does not exist.
- `apps/web` — Next.js 16 App Router with React 19, Tailwind CSS v4 and shadcn/ui (`base-nova` style, `cn` package for class merging).
- Root `package.json` — npm workspaces (`apps/*`) plus the `dev`, `build`, `lint`, `test` scripts.

## Conventions

- Install dependencies from the repository root, scoped to a workspace: `npm install <pkg> --workspace web`.
- The API mounts everything under the `/api` prefix (`setGlobalPrefix('api')`) and reads `PORT` (default 3001) and `CORS_ORIGIN` through `@nestjs/config`.
- The web app calls the API through `NEXT_PUBLIC_API_URL` (default `http://localhost:3001`).
- Add shadcn/ui components from `apps/web`: `npx shadcn@latest add <component>`.
- `apps/web` enables `cacheComponents`, so server components must not fetch uncached data outside a Suspense boundary; the demo health check is a client component for this reason.

## Docs and database

- `idea.md` is the product spec. `docs/integrations.md` holds provider API findings with `[Confirmed]` / `[Reported]` / `[Verify]` tags. `docs/architecture.md` holds the data and backend design.
- `db/schema.sql` is the baseline schema (PostgreSQL 15+). `db/roles.sql` creates the non-owner application role that row level security expects.
- `db/tests/invariants.sql` and `db/tests/rls.sql` run inside a transaction and roll back. Run them with `psql -v ON_ERROR_STOP=1 -d <db> -f <file>`.
- Money is `bigint` cents everywhere. Convert provider floats once, in the normaliser.
- Every tenant query goes through `DbService.withOrg`, which sets `app.org_id` for the transaction. Never query a tenant table without it: row level security returns zero rows rather than raising.
- The only cross-tenant read is `DbService.withChannelLookup`, gated by the `channel_sender_lookup` policy on `worker`. Do not add more.
- `cost_record_link` supersedes the weaker of two records describing the same expense. Aggregates already skip `superseded_by_id`, so do not filter again in queries.

## Backend modules

- `connections` owns OAuth and tokens. Tokens are AES-256-GCM encrypted with `TOKEN_ENCRYPTION_KEY`; never log or return a token.
- `providers/jobber` owns the GraphQL transport, the query strings and the mapper. Mapping to canonical rows happens only in `jobber.mapper.ts`, so tests stay offline.
- `sync` upserts jobs, expenses and timesheets. Every row is idempotent on `ingest_key`; a re-sync must never duplicate.
- `webhooks` verifies `X-Jobber-Hmac-SHA256` over the raw body, writes `webhook_event`, then syncs out of band. Keep the response path free of database work beyond the inbox insert.
- Product routes use `OrgGuard` and read the org from `X-Org-Id` until auth exists. That header is not authorization: row level security is what protects the data.
- `bigint` is parsed as a number globally in `db.service.ts`, because every int8 here is cents or minutes.

## Channels

- `apps/api/src/channels` holds one `MessageChannel` interface with Twilio SMS and WhatsApp adapters. Webhooks live at `/api/webhooks/twilio/sms` and `/api/webhooks/whatsapp`; both verify a signature and need no auth.
- Twilio signs the URL it called, so set `TWILIO_PUBLIC_URL` behind a proxy.
- `RECEIPT_EXTRACTOR` is bound to `NoopReceiptExtractor`, which returns null so the worker is asked for the total. Replace the binding, not the call sites.

## Verification

- `npm run build` builds both apps; `npm run lint` and `npm test` cover style and API tests.
