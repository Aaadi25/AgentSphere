# STATE – final (AgentSphere)
DONE: backend domain (migration 004, api/src/modules/agentsphere), FastAPI gateway+pipeline (analytics-py/service/gateway.py), "Agents & runs" UI console, branding, seed with fixed logins, OpenAPI + Postman, docs/ARCHITECTURE.md (arch, data-flow, ER), docs/INCIDENTS.md, README limits.
CI run locally once (sandbox): api typecheck OK, migrate OK, tests 125/125, ai:eval 1/1; web typecheck OK, lint OK, tests 31/31, build OK; python ruff OK, pytest 32/32. Docker build: Not run.
Mocks: AI model, embeddings, external tools, billing (all labelled). Not done: dedicated editor screens (agent/prompt/tool/upload via API/Postman), Node-side streaming, live deploy (user does it), Playwright e2e (manual workflow).
Demo logins (password Demo-Passw0rd-2026!): owner@acme.example.test, ai@acme.example.test, operator@acme.example.test, auditor@acme.example.test (also @globex).
NEXT: push to GitHub, deploy Neon + Render, run migrate + seed against live, add live URLs to submission.
