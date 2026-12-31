# Fynance

Fynance is the financial control layer for installation-heavy contractors. It connects the field-service software a crew already uses (Jobber first) to accounting (QuickBooks Online), captures the costs that never make it into either system, and gives the office one queue for the exceptions.

It does not replace Jobber or QuickBooks. It answers the question both leave open: **what did this job actually cost, and what is still missing?**

## What it does

- Pulls jobs, expenses and time from Jobber, normalises them into a provider-agnostic model, and keeps re-syncs idempotent.
- Lets a technician send a receipt photo over SMS or WhatsApp, then proposes the job that receipt belongs to.
- Matches field purchases and labour to jobs, with a review queue for duplicates, ambiguous matches, splits and missing receipts.
- Compares estimate against actual cost, flags margin deterioration and unbilled extra work, and tracks change orders.
- Reconciles QuickBooks records and writes approved costs back when live mode is enabled.
- Closes the day or month, records the close period, and keeps an auditable trail of every decision.
- Supports multi-org workspaces, owner/office/bookkeeper roles, team invites, worker onboarding and lead administration.

## Current build

This is a pre-validation prototype. The office web app and API are live against seeded and connected data; provider credentials and a few production services are still gated behind environment variables. See `gap.md` for the current gap register and `docs/deployment.md` for the production path.

```mermaid
flowchart LR
  B[Browser] --> W[Next.js web app]
  W -->|/api proxy| A[NestJS API]
  A --> C[(Convex)]
  A --> P[(PostgreSQL)]
  A --> J[Jobber]
  A --> Q[QuickBooks Online]
  A --> T[Twilio / WhatsApp]
```

## Repository layout

```
apps/
  api/   NestJS (ESM, Vitest, oxlint) — http://localhost:3001/api
  web/   Next.js App Router + Tailwind CSS v4 + shadcn/ui — http://localhost:3000
```

Dependencies are managed with npm workspaces from the repository root.

## Docs

| File | Contents |
| --- | --- |
| `idea.md` | Product spec: job cost capture and reconciliation |
| `docs/integrations.md` | Provider API research: Jobber, QuickBooks Online, Housecall Pro, ServiceTitan |
| `docs/architecture.md` | Database and backend model, flows, decisions |
| `docs/deployment.md` | Vercel + Render + Convex production setup |
| `task.md` | Frontend integration plan and phase status |
| `db/schema.sql` | Canonical PostgreSQL schema |
| `db/tests/` | Schema invariants and tenant isolation checks |

## Requirements

- Node.js 20+
- npm 10+

## Getting started

```bash
npm install
npm run dev
```

`npm run dev` starts both apps together:

- Web: http://localhost:3000
- API: http://localhost:3001/api/health

Run one app at a time with `npm run dev:web` or `npm run dev:api`.

## Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Run the API and web apps in watch mode |
| `npm run build` | Build both apps |
| `npm run start:api` / `npm run start:web` | Run the production builds |
| `npm run lint` | Lint both apps |
| `npm run test` | Run tests (API) |
| `npm run db:up` / `db:down` | Start or stop the local Postgres container |
| `npm run db:migrate` | Apply `db/schema.sql` then `db/roles.sql` |
| `npm run db:test` | Run the invariant and RLS checks |
| `npm run db:seed` | Load the G&M Outdoor demo tenant |
| `npm run db:reset` | Drop the volume, restart and migrate |

## Environment variables

Copy the examples before you change defaults:

```bash
cp apps/api/.env.example apps/api/.env
```

- `apps/api`: `PORT` (default `3001`), `CORS_ORIGIN` (comma-separated origins, default `http://localhost:3000`), `DATABASE_URL`, and the `TWILIO_*` / `WHATSAPP_*` settings for receipt capture. See `apps/api/.env.example`.
- `apps/web`: `API_PROXY_TARGET` is the server-side `/api` rewrite target (default `http://localhost:3001`). `NEXT_PUBLIC_API_URL` is optional and only needed when the browser calls a separate API origin directly. Sessions use the HttpOnly `fynance_session` cookie; `NEXT_PUBLIC_ORG_ID` is no longer sent by the browser.

The API serves every route under the `/api` prefix and enables CORS for `CORS_ORIGIN`
with credentials so the browser session cookie is sent.

## Sign in

Sessions are opaque random tokens stored as SHA-256 hashes in `auth_session`; the
browser keeps the token in the HttpOnly `fynance_session` cookie. Every product
route resolves the active org and role from that session, and row level security
still scopes the SQL. Seeded demo accounts (password `demo1234`):

| Email | Role | Orgs |
| --- | --- | --- |
| `gabe@gmoutdoor.test` | owner | G&M Outdoor, G&M Outdoor — Hill Country |
| `priya@gmoutdoor.test` | office | G&M Outdoor, G&M Outdoor — Hill Country |

Only an owner can change settings (`PATCH /api/settings`); other roles can read
them. The account menu switches orgs (rotating the session token) and signs out.

```bash
curl -c /tmp/fynance.jar -H 'content-type: application/json' \
  -d '{"email":"gabe@gmoutdoor.test","password":"demo1234"}' \
  http://localhost:3001/api/auth/login
curl -b /tmp/fynance.jar http://localhost:3001/api/auth/session
curl -b /tmp/fynance.jar http://localhost:3001/api/jobs
```

Requests can also use `Authorization: Bearer <token>` instead of the cookie.
Limits are in-process sliding windows (`RATE_LIMIT_*`): login and signup attempts
are capped per IP, and general API traffic per session token or IP. `GET /api/metrics`
exposes Prometheus counters/histograms (`http_requests_total`,
`http_request_duration_ms`) plus process gauges; set `METRICS_TOKEN` to require
`Authorization: Bearer <token>`. Responses carry `x-request-id` and structured
request logs include `request_id`, `org_id` and `user_id`.

## Sign up and onboarding

New workspaces are created from `/signup` or `POST /api/auth/signup` with `name`,
`email`, `password` and `companyName`. Signup creates the org, owner membership,
default `org_settings`, a pending `org_onboarding` checklist row and a session in
one transaction. A duplicate email returns `409`.

After signup (or a login to an unfinished org) the browser lands on `/onboarding`.
Every step can be skipped and completed later from Connections or Workers:

| Step | Endpoint | Notes |
| --- | --- | --- |
| Company | `PATCH /api/onboarding/company` | Updates org name and employee count |
| Jobber | `POST /api/connections/jobber/authorize` | OAuth callback marks the step complete |
| QuickBooks | `POST /api/connections/quickbooks/authorize` | Intuit OAuth callback marks the step complete |
| WhatsApp | `POST /api/onboarding/steps/whatsapp/connect` | Available when `WHATSAPP_*` env is configured |
| Team | `POST /api/workers` | Adds a manual worker and sends an SMS/WhatsApp invite |
| Skip / finish | `POST /api/onboarding/steps/:step/skip`, `POST /api/onboarding/complete` | Skipping never overrides a completed step |

`GET /api/onboarding` returns step statuses, worker count and which providers are
configured on this server. Onboarding mutations are owner-only. Invites can also
be sent or resent later from `/app/workers` (`POST /api/workers`,
`POST /api/workers/:id/invite`).

## Adding shadcn/ui components

The UI kit lives in `apps/web/components/ui` and is configured by `apps/web/components.json`.

```bash
cd apps/web
npx shadcn@latest add dialog
```

## Connect Jobber

Generate a token key once, then start the consent flow:

```bash
openssl rand -base64 32                       # TOKEN_ENCRYPTION_KEY
curl -b /tmp/fynance.jar -X POST \
  -H 'content-type: application/json' -d '{"returnTo":"/onboarding?step=jobber"}' \
  http://localhost:3001/api/connections/jobber/authorize
```

Open the returned URL, approve the app, and the callback stores an encrypted
access and refresh token and returns the browser to `returnTo` (default
`/app/connections`). `returnTo` must be an app-relative path. Then:

```bash
curl -b /tmp/fynance.jar -X POST http://localhost:3001/api/connections/<id>/sync
curl -b /tmp/fynance.jar -X POST http://localhost:3001/api/connections/<id>/probe
```

`probe` introspects the Jobber schema and lists any field the adapter expects
but cannot see. Point the Jobber webhook at `/api/webhooks/jobber`.

## QuickBooks (Phase 7)

QuickBooks stays read-only from seeded data until `QBO_LIVE_ENABLED=true` and the
connection has the matching capability flags. Live mode also needs
`QBO_CLIENT_ID` / `QBO_CLIENT_SECRET` and a stored OAuth credential, plus the
default payment/expense accounts for write-back (`QBO_PAYMENT_ACCOUNT_ID`,
`QBO_EXPENSE_ACCOUNT_ID`). Start the consent flow with
`POST /api/connections/quickbooks/authorize` (optional `returnTo`); Intuit calls
`GET /api/oauth/quickbooks/callback`, configured as `QBO_REDIRECT_URI` (default
`APP_BASE_URL/api/oauth/quickbooks/callback`). See `apps/api/.env.example`.

```bash
curl -b /tmp/fynance.jar http://localhost:3001/api/quickbooks/reconciliation
curl -b /tmp/fynance.jar -X POST http://localhost:3001/api/quickbooks/sync
curl -b /tmp/fynance.jar -X POST http://localhost:3001/api/write-back/batches
curl -b /tmp/fynance.jar "http://localhost:3001/api/exports/month?month=2026-12&format=csv"
```

`POST /api/jobs/:id/close` follows `org_settings.batch_mode`: `manual` only closes
the job, `auto_on_close` also creates and processes that job's batch.

## Database

The schema lives in `db/`. A local PostgreSQL 17 runs in Docker:

```bash
npm run db:up       # start postgres:17 on localhost:5432
npm run db:migrate  # schema.sql, then roles.sql
npm run db:test     # invariants and RLS; both roll back
npm run db:seed     # G&M Outdoor demo tenant, re-runnable
```

`npm run db:reset` drops the volume and starts clean. The seed rebuilds the
demo org from scratch, so re-run it after exercising a write action. It also
copies the receipt images into `apps/api/.data/attachments` under their sha256
names.

The demo org id is `f1a2b3c4-0000-4000-8000-000000000001`; sign in as one of the
demo users above to select it. The API connects as `tradeledger_app`:

```bash
DATABASE_URL=postgres://tradeledger_app:change-me@localhost:5432/tradeledger
```

Manual psql against the same database:

```bash
psql -d tradeledger -f db/schema.sql
psql -d tradeledger -f db/roles.sql
psql -v ON_ERROR_STOP=1 -d tradeledger -f db/tests/invariants.sql
psql -v ON_ERROR_STOP=1 -d tradeledger -f db/tests/rls.sql
```

Both test scripts run inside a transaction and roll back.

## Receipt capture by text

Workers send a receipt photo to the Twilio number and the API replies with a
suggested job. Point the Twilio webhook at `/api/webhooks/twilio/sms`, or the
Meta webhook at `/api/webhooks/whatsapp`, and set the matching variables in
`apps/api/.env`.

## Optional: NestJS Observe

`apps/api` ships with the `@nestjs/observe` integration, which stays inactive until
credentials exist. To connect it, run `npx @nestjs/observe link` inside `apps/api`
and approve the code it prints.
