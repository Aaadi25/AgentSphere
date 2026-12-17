# AgentSphere – RUN (Windows PowerShell)
Prereqs: Node 22, Python 3.11+, Docker Desktop.
1. `docker compose up -d postgres redis`
2. `copy .env.example .env`  (edit placeholders; never commit .env)
3. `cd api; npm ci; npm run migrate; npm test; npm run dev`   (success: "Tests ... passed", API on :4000, docs /api/docs)
4. New terminal: `cd web; npm ci; npm run dev`  -> http://localhost:3000
5. New terminal: `cd analytics-py; pip install -r requirements.txt; uvicorn service.main:app --port 8000`
Deploy: see MANIFEST.md "Deploy (Neon + Render)".
