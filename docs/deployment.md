# Deployment

Recommended first production shape:

- **Web:** Vercel, serving `apps/web`.
- **API:** Render Docker web service, from `apps/api/Dockerfile` and `render.yaml`.
- **Database:** Render PostgreSQL for the remaining Postgres-backed webhook, sync and write-back paths.
- **Convex:** Convex Cloud production deployment.
- **Same-origin API:** Vercel rewrites `/api/*` to the Render API. The browser never calls the API host directly, so the HttpOnly session cookie stays same-origin.

Do not expose the Convex URL to the browser. The Nest API is the only Convex client; Convex functions still accept `orgId` from the trusted API process.

## 1. Create the Convex production deployment

Create a production deployment in the Convex dashboard, then deploy the functions with its production deploy key:

```bash
CONVEX_DEPLOY_KEY='<production-deploy-key>' npx convex deploy
```

Record the production URL (`https://<deployment>.convex.cloud`). It becomes `CONVEX_URL` on the API.

The dev deployment used by `npx convex dev` is not a production target.

## 2. Create Postgres and apply the schema

Create the Render PostgreSQL database from the blueprint, or use any PostgreSQL 15+ database. Use the **external** connection string from your machine to apply the baseline schema:

```bash
DATABASE_URL='postgres://...' psql -v ON_ERROR_STOP=1 "$DATABASE_URL" -f db/schema.sql
```

Do not run `db/roles.sql` on a managed database with its local `change-me` password. The API can connect as the database owner because the schema enables and forces row level security. Use a dedicated least-privilege role before handling real customer data.

Do not seed production unless you intentionally want demo tenants and credentials.

## 3. Deploy the API on Render

The repository contains `render.yaml` with:

- a `fynance-postgres` database;
- a `fynance-api` Docker service built from `apps/api/Dockerfile`;
- a health check at `/api/health`.

Create a Render Blueprint from the repository. When prompted, set:

| Variable | Value |
| --- | --- |
| `CONVEX_URL` | Production Convex URL from step 1 |
| `TOKEN_ENCRYPTION_KEY` | `openssl rand -base64 32` |
| `CORS_ORIGIN` | The final web origin, e.g. `https://app.example.com` |
| `APP_BASE_URL` | The API origin, e.g. `https://fynance-api.onrender.com` |
| `WEB_APP_URL` | The web origin, e.g. `https://app.example.com` |

Render generates `PLATFORM_ADMIN_TOKEN` and `METRICS_TOKEN`. Keep `COOKIE_SECURE=true` and `TRUST_PROXY=true`.

After the first deploy, confirm:

```bash
curl -fsS https://<api-host>/api/health
```

The free Render service has no persistent disk. `ATTACHMENT_DIR` is therefore ephemeral: receipts survive until the next deploy or restart. Add a Render disk on a paid service, or move attachments to S3/R2, before using real customer receipts.

### Provider callbacks

Set these once the public API host exists:

```text
JOBBER_REDIRECT_URI=https://<api-host>/api/oauth/jobber/callback
QBO_REDIRECT_URI=https://<api-host>/api/oauth/quickbooks/callback
TWILIO_PUBLIC_URL=https://<api-host>
```

Register the same callback URLs with Jobber, Intuit and Twilio. Add the provider credentials and WhatsApp settings as Render secrets.

## 4. Deploy the web app on Vercel

Import the repository as a Vercel project and use:

| Setting | Value |
| --- | --- |
| Root Directory | `apps/web` |
| Framework Preset | Next.js |
| Install Command | `npm ci --prefix ../..` |
| Build Command | `npm --prefix ../.. run build --workspace web` |

Enable Vercel's option to include files outside the Root Directory for the monorepo build.

Set one environment variable for Production and Preview:

```text
API_PROXY_TARGET=https://<api-host>
```

Leave `NEXT_PUBLIC_API_URL` unset. The browser then calls the web origin, and the Next rewrite in `apps/web/next.config.mjs` proxies `/api/*` to `API_PROXY_TARGET`. That keeps the session cookie same-origin and avoids third-party-cookie blocking.

`NEXT_PUBLIC_API_URL` remains available for a direct cross-origin API setup, but then the API and web app must be same-site (for example `app.example.com` and `api.example.com`) and the API must allow the web origin in `CORS_ORIGIN`.

## 5. Verify the deployed flow

1. Open `/api/health` on the web origin; the rewrite should return the API health payload.
2. Sign up a fresh account and confirm the session survives a refresh.
3. Create a manual job, open a chat and send a message.
4. Open `/admin/leads` with the Render-generated `PLATFORM_ADMIN_TOKEN`.
5. Check `GET /api/metrics` with `METRICS_TOKEN` if metrics are enabled.

## Known production gaps

- Stripe checkout and webhooks are not wired; plan limits are stored but not enforced.
- Email delivery is logged in `notification_delivery`; no email provider sends invite, reset, verification or digest messages yet.
- The full tenant export/delete worker is not implemented.
- QuickBooks remains disabled until `QBO_LIVE_ENABLED=true` and sandbox/production credentials are verified.
- The API is still single-process for rate limits and the outbox worker; use one API instance until a shared limiter and queue are added.
