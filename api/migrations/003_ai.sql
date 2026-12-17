-- AI extension: retrieval chunks, request metadata (no prompt/response content), feedback, agent runs.
-- Vector store: embeddings kept as real[] and compared in the app AFTER tenant/role/lifecycle filtering (pgvector is not
-- available in every managed Postgres; see README "AI design"). Swap-in path: add a `vector` column + HNSW index.
CREATE TABLE ai_chunks (
  id bigserial PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  source_type text NOT NULL CHECK (source_type IN ('task','comment','workflow_rule')),
  source_id uuid NOT NULL,
  task_id uuid,
  project_id uuid,
  chunk_index int NOT NULL DEFAULT 0,
  content text NOT NULL,
  content_hash text NOT NULL,
  embedding real[] NOT NULL,
  embedding_version text NOT NULL,
  access_scope text NOT NULL DEFAULT 'org' CHECK (access_scope IN ('org','managers')),
  retention_until timestamptz,
  deleted_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, source_type, source_id, chunk_index)
);
CREATE INDEX ai_chunks_org_idx ON ai_chunks (org_id, updated_at DESC) WHERE deleted_at IS NULL;

CREATE TABLE ai_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id),
  request_id text,
  kind text NOT NULL CHECK (kind IN ('ask','agent_plan','triage')),
  prompt_version text,
  provider text, model text,
  status text NOT NULL CHECK (status IN ('ok','refused','error','disabled')),
  error_code text, latency_ms int, tokens_in int, tokens_out int, sources int,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id)
);
CREATE INDEX ai_requests_org_idx ON ai_requests (org_id, created_at DESC);

CREATE TABLE ai_feedback (
  id bigserial PRIMARY KEY,
  org_id uuid NOT NULL,
  ai_request_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id),
  rating smallint NOT NULL CHECK (rating IN (-1, 1)),
  correction text CHECK (length(correction) <= 2000),
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (org_id, ai_request_id) REFERENCES ai_requests(org_id, id) ON DELETE CASCADE,
  UNIQUE (ai_request_id, user_id)
);

CREATE TABLE ai_agent_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id),
  project_id uuid NOT NULL,
  goal text NOT NULL CHECK (length(goal) BETWEEN 1 AND 1000),
  status text NOT NULL CHECK (status IN ('awaiting_approval','executing','completed','rejected','failed','escalated')),
  node text NOT NULL,                              -- current state-machine node (checkpoint)
  plan jsonb NOT NULL DEFAULT '[]',
  prompt_version text,
  approved_by uuid REFERENCES users(id),
  approved_at timestamptz,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  FOREIGN KEY (org_id, project_id) REFERENCES projects(org_id, id) ON DELETE CASCADE
);
-- One row per executed step; the primary key makes a retried approval unable to run a step twice.
CREATE TABLE ai_agent_steps (
  run_id uuid NOT NULL REFERENCES ai_agent_runs(id) ON DELETE CASCADE,
  step_index int NOT NULL,
  tool text NOT NULL,
  args jsonb NOT NULL,
  result jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (run_id, step_index)
);
