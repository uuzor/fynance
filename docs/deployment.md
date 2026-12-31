# Deployment

Fynance runs on **Unkey Compute**, with Convex for the launch data plane.

| Piece | Current URL / status |
| --- | --- |
| Web | https://fynance-fynance-vintage.unkey.app |
| API | https://fynance-api-vintage.unkey.app |
| Convex | Development deployment; production deployment still required |

The Unkey project is `fynance`. It contains two apps:

- `fynance` is the Next.js web app, built from `apps/web`.
- `api` is the NestJS API, built from `apps/api/Dockerfile` with the repository root as the build context.

Web production currently runs `feat/live-workbench-review-flow` because `main` still lacks the port-binding fix. Auto-deploy is off for the web app until that branch is merged; the API auto-deploys from `main`.

## How it is wired

- The web app proxies `/api/*` to `API_PROXY_TARGET` through `apps/web/next.config.mjs`.
- `API_PROXY_TARGET` is `https://fynance-api-vintage.unkey.app`, so the browser stays on the web origin and the HttpOnly session cookie remains same-origin.
- `NEXT_PUBLIC_API_URL` is deliberately unset in production.
- The API reads `CONVEX_URL`, `TOKEN_ENCRYPTION_KEY`, `CORS_ORIGIN`, `WEB_APP_URL`, `APP_BASE_URL`, `COOKIE_SECURE=true`, `TRUST_PROXY=true` and `STEPFUN_API_KEY` from Unkey environment variables. Without `STEPFUN_API_KEY`, receipt extraction and job classification fall back to the no-op extractor and `rules-v1`.
- The web start script binds to Unkey's injected port: `next start -H 0.0.0.0 -p ${PORT:-3000}`.

## Redeploy

From the Unkey dashboard, open the project, choose the app, and deploy the desired branch. From the API:

```bash
export UNKEY_ROOT_KEY='<root-key>'

curl -X POST https://api.unkey.com/v3/deployments.createDeployment \
  -H "Authorization: Bearer $UNKEY_ROOT_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"project":"fynance","app":"api","environment":"production","git":{"branch":"main"}}'

curl -X POST https://api.unkey.com/v3/deployments.createDeployment \
  -H "Authorization: Bearer $UNKEY_ROOT_KEY" \
  -H 'Content-Type: application/json' \
  -d '{"project":"fynance","app":"fynance","environment":"production","git":{"branch":"main"}}'
```

Poll `deployments.getDeployment` until the status is `ready`. A failed build exposes the failure through `deployments.listBuildLogs`.

## Data plane

Convex is the only runtime store. Webhook intake, Jobber sync, QuickBooks
reconciliation and write-back all use deployed Convex functions; the API no
longer reads `DATABASE_URL`.

The current API points at the development deployment. Before production:

1. Create a production deployment in the Convex dashboard.
2. Deploy with its production deploy key: `CONVEX_DEPLOY_KEY='<production-key>' npx convex deploy`.
3. Set the API's `CONVEX_URL` to the production URL and redeploy.

Do not expose the Convex URL to the browser. The Nest API is the only Convex client.

## Provider callbacks

Once the API host is final, register these URLs with the providers:

```text
JOBBER_REDIRECT_URI=https://fynance-api-vintage.unkey.app/api/oauth/jobber/callback
QBO_REDIRECT_URI=https://fynance-api-vintage.unkey.app/api/oauth/quickbooks/callback
TWILIO_PUBLIC_URL=https://fynance-api-vintage.unkey.app
```

Add the provider credentials and WhatsApp settings as Unkey environment variables. Keep `QBO_LIVE_ENABLED=false` until the QuickBooks sandbox flow has been verified.

## Verify a deployment

```bash
curl -fsS https://fynance-api-vintage.unkey.app/api/health
curl -fsS https://fynance-fynance-vintage.unkey.app/api/health
```

Then sign in through the web app and confirm:

1. The session survives a refresh.
2. `/api/jobs`, `/api/onboarding` and `/api/alerts` return data.
3. QuickBooks reconciliation returns the seeded report when live mode is off.
4. `/api/metrics` works with `METRICS_TOKEN` if metrics are enabled.

## Alternative: Render + Vercel

`render.yaml` and `apps/api/Dockerfile` remain a supported fallback:

- API on Render as a Docker service with `CONVEX_URL` set.
- Web on Vercel with root directory `apps/web` and `API_PROXY_TARGET` set to the Render API URL.

Keep the same-origin proxy rule in either setup. The API must allow the web origin through `CORS_ORIGIN`, and `COOKIE_SECURE=true` requires HTTPS.

## Known production gaps

- Stripe checkout and webhooks are not wired; plan limits are stored but not enforced.
- Email delivery is logged in `notification_delivery`; no provider sends invite, reset, verification or digest messages yet.
- The full tenant export/delete worker is not implemented.
- QuickBooks remains disabled until `QBO_LIVE_ENABLED=true` and sandbox/production credentials are verified.
- The API is still single-process for rate limits and the outbox worker; use one API instance until a shared limiter and queue are added.
- Attachments are ephemeral on Unkey until they move to object storage.
