# AgentSphere – multi-tenant AI agent, knowledge & workflow automation platform

Built on a generic SaaS template (auth, tenancy, audit, jobs, webhooks). Domain: agents, governed prompt versions, tool registry + allowlists,
encrypted tenant secrets, scoped API keys, knowledge ingestion + retrieval, bounded orchestration engine with human approval, usage + SIMULATED billing.

**Mocks (clearly labelled):** AI model = deterministic mock (`provider: mock`) unless `AI_PROVIDER=openai`/`gateway` + keys are set; embeddings = hash mock;
external tools (weather, email, tickets) are mocks returning `mock: true`; billing is a simulation (no payments).

Quick start (Windows PowerShell): see RUN.md. Seed: `$env:API_URL="http://localhost:4000"; cd api; npm run seed`.
Demo logins (password `Demo-Passw0rd-2026!`): owner@acme.example.test, ai@acme.example.test (AI builder), operator@acme.example.test, auditor@acme.example.test; same for globex.
Docs: docs/ARCHITECTURE.md (architecture, data flow, ER), docs/INCIDENTS.md (RCA), api/openapi.yaml (/api/docs), docs/AgentSphere.postman_collection.json.
Capstone tests: api/test/agentsphere.test.ts; Python: analytics-py/tests/test_gateway.py.

Known limitations: sample projects/tasks backend from the template is still present (legacy, hidden from nav); UI is one "Agents & runs" console
(agent/prompt/tool/knowledge creation via API/Postman, no dedicated editor screens); streaming is in FastAPI `/v1/gateway/stream` only; executions run
synchronously in the request (bounded by max_steps + EXECUTION_TIMEOUT_MS); pgvector not used (real[] + in-app cosine after SQL filtering).

---
# App

Run locally (Windows PowerShell): copy `.env.example` to `.env` and fill CHANGE_ME, `docker compose up -d postgres redis`, then in `api`: `npm ci; npm run migrate; npm run dev`; in `web`: `npm ci; npm run dev`; in `analytics-py`: `pip install -r requirements.txt; uvicorn service.main:app --port 8000`. Tests: `npm test` (api, web), `pytest` (analytics-py). See MANIFEST.md.
