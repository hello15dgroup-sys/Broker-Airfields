# Broker Airfields Worker

Dedicated Cloudflare Worker for authenticated airport/airfield search used by the 15D Wings™ Broker portal.

## Runtime
- Worker name: `broker-airfields`
- Entry point: `src/index.ts`
- Production portal origin: `https://broker.15dwings.com.ng`
- Existing Supabase project: `mhplukffgcxiorpfunyy` (EU West)
- Health endpoint: `GET /health`
- Authenticated search: `GET /api/v1/airports/search?q=<term>`

## Required GitHub Actions secrets
Configure these in **Settings → Secrets and variables → Actions**:
- `CLOUDFLARE_API_TOKEN` — token with permission to deploy Workers.
- `CLOUDFLARE_ACCOUNT_ID` — Cloudflare account ID.
- `SUPABASE_SERVICE_ROLE_KEY` — service-role key for the existing Supabase project.

Never commit the service-role key or expose it in browser code.

## Deployment
Merges to `main` deploy automatically. A manual run is also available through Actions → Deploy Broker Airfields Worker → Run workflow.

The deployment uses Wrangler 4 and creates/updates the Worker script; no manual Worker creation is required.
