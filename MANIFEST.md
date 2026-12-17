# BASE TEMPLATE MANIFEST (read ONLY this file; open other files only when you must change them)

Working multi-tenant starter: Next.js web + Express API + FastAPI service + Postgres/Redis, with auth, RBAC, audit, background jobs, webhooks, a governed mock-AI module, Docker, CI. Extend it for a new domain instead of rewriting it.

## Verified here (fresh DB, CI env): api typecheck, migrate, 108 tests, ai:eval; web typecheck, lint, 31 tests, build; python ruff + 26 tests.
NOT verified here: docker builds, deploy, browser e2e (e2e.yml is manual on purpose).

## Layout
- api/src/app.ts: all routes mounted here. api/src/server.ts, worker.ts. api/migrations/*.sql (run by `npm run migrate`). api/openapi.yaml (a test checks it).
- GENERIC (keep): auth, organizations/memberships/teams/invitations (tenancy), audit, notifications, webhooks (signed, deduped), workflow rules engine, jobs/failed_jobs queue (works without Redis), realtime events, middleware (request id, errors, rate limit), metrics, config, ai/* (provider abstraction, prompts, retrieval over ai_chunks, citations, injection screening, human-approved agent state machine, MCP-style tools, eval harness api/ai-eval/golden.json).
- SAMPLE DOMAIN (replace): projects, milestones, tasks, comments, attachments, calendar modules + tables (projects, milestones, tasks, comments, attachments, activity_events). Use projects/tasks as the pattern: routes -> service -> repo, org_id on every table, optimistic locking (version column, 409), audit + onCommit side effects.
- web/src: Next.js App Router, BFF (httpOnly cookies, /api/proxy, CSRF origin check uses host headers), roles in lib/roles.ts, shell in components/OrgShell.tsx. Domain pages live in web/src/app/orgs/[orgId]/{projects,tasks,...}. Restyle via tailwind.config.ts + globals.css.
- analytics-py: analytics_core (pure functions) + service (FastAPI, token auth, ai triage). Replace domain logic, keep structure and tests pattern.
- infra/: Caddyfile, backup.sh, restore-verify.sh (backup/restore evidence), alerts.yml. tools/pdf/: reference scripts for the 2 submission PDFs (pandoc + mmdc + playwright); copy and edit titles and inputs.

## How to swap the domain (fast path)
1. New migration 004_<domain>.sql adding domain tables (org_id, FKs, constraints, indexes). Remove sample tables from 001 only if unused (edit 001; DB is fresh).
2. Copy api/src/modules/tasks as the pattern for each new module; mount in app.ts; add to openapi.yaml; update seed.ts demo data; update api/src/domain/rbac.ts roles/permissions.
3. Point ai/indexer.ts at the new records so retrieval and tools use the new domain; update ai-eval/golden.json.
4. Web: replace projects/tasks pages, keep layout, login, proxy, assistant page.
5. Delete sample modules + their tests last, then run the CI commands below.

## CI (already lean; keep it green)
Blocking: api typecheck, migrate, test, ai:eval; web typecheck, lint, test, build; analytics ruff, pytest; docker build. Advisory (continue-on-error): npm audit, pip-audit. No trivy/gitleaks/e2e/coverage thresholds on purpose. `--env-file-if-exists` is used so scripts run without a .env file. Do NOT set METRICS_TOKEN in CI (a test expects open /metrics). Before delivering a zip, run these exact commands in the sandbox (Postgres 16 + Redis needed for api tests; env in ci.yml).

## Deploy (Neon + Render)
- Neon: DATABASE_URL with ?sslmode=require, no channel_binding. Direct URL for migrations, pooled for app. pool.ts has a 15s connect timeout (Neon scales to zero).
- Render: one web service per folder (api, web, analytics-py), Root Directory set, Dockerfile ./Dockerfile. Env: DATABASE_URL, JWT_ACCESS_SECRET, CORS_ORIGIN, APP_URL (web URL), WEBHOOK_SIGNING_SECRET, S3_ENDPOINT (any valid URL e.g. http://localhost:9000), ANALYTICS_SERVICE_URL/TOKEN; web needs API_URL. REDIS_URL optional. Free services sleep: hit /health first.
- Live migrate+seed (PowerShell): `$env:DATABASE_URL="<neon direct url>"; cd api; npm run migrate; npm run seed` (seed needs the API running; see seed.ts).
