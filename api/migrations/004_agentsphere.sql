-- AgentSphere domain: agents, prompt versions, tool registry/allowlist, secrets, scoped API keys, knowledge, executions,
-- approvals, usage ledger, subscription (billing simulation). Every table carries org_id; composite FKs (org_id, id) make a
-- cross-tenant reference impossible at the database level.
ALTER TYPE org_role ADD VALUE IF NOT EXISTS 'ai_builder';
ALTER TYPE org_role ADD VALUE IF NOT EXISTS 'operator';

CREATE TABLE subscriptions (
  org_id uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  plan text NOT NULL DEFAULT 'free' CHECK (plan IN ('free','pro','enterprise')),
  monthly_cost_limit_cents int NOT NULL DEFAULT 500 CHECK (monthly_cost_limit_cents >= 0),
  spent_cents int NOT NULL DEFAULT 0 CHECK (spent_cents >= 0),
  tokens_used bigint NOT NULL DEFAULT 0,
  period_start timestamptz NOT NULL DEFAULT date_trunc('month', now()),
  version int NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (spent_cents <= monthly_cost_limit_cents)            -- spending can never exceed the limit, even under races
);

CREATE TABLE agents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  description text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','archived')),
  provider text NOT NULL DEFAULT 'mock' CHECK (provider IN ('mock','openai','gateway')),
  max_steps int NOT NULL DEFAULT 5 CHECK (max_steps BETWEEN 1 AND 20),
  run_budget_cents int NOT NULL DEFAULT 50 CHECK (run_budget_cents BETWEEN 1 AND 10000),
  workflow jsonb NOT NULL DEFAULT '[]',                       -- structured builder: ordered steps [{type,config}]
  active_prompt_version_id uuid,
  version int NOT NULL DEFAULT 1,
  created_by uuid NOT NULL REFERENCES users(id),
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id)
);
CREATE UNIQUE INDEX agents_name_uq ON agents (org_id, lower(name)) WHERE deleted_at IS NULL;

CREATE TABLE prompt_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL,
  agent_id uuid NOT NULL,
  version int NOT NULL CHECK (version >= 1),
  system_prompt text NOT NULL CHECK (length(system_prompt) BETWEEN 1 AND 8000),
  change_note text NOT NULL DEFAULT '',
  behavior_changing boolean NOT NULL DEFAULT true,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','active','retired')),
  created_by uuid NOT NULL REFERENCES users(id),
  reviewed_by uuid REFERENCES users(id),
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (agent_id, version), UNIQUE (org_id, id),
  FOREIGN KEY (org_id, agent_id) REFERENCES agents(org_id, id) ON DELETE CASCADE,
  CHECK (reviewed_by IS NULL OR NOT behavior_changing OR reviewed_by <> created_by)   -- four-eyes on behaviour changes
);
CREATE UNIQUE INDEX prompt_one_active ON prompt_versions (agent_id) WHERE status = 'active';

CREATE TABLE tools (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (name ~ '^[a-z][a-z0-9_]{2,40}$'),
  description text NOT NULL DEFAULT '',
  handler text NOT NULL,                                       -- must be a server-side builtin; never a URL/SQL/shell string
  access text NOT NULL CHECK (access IN ('read','write')),
  requires_approval boolean NOT NULL DEFAULT false,
  input_schema jsonb NOT NULL DEFAULT '{}',
  schema_version int NOT NULL DEFAULT 1,
  secret_name text,                                            -- secret is resolved server-side, never sent to the model
  enabled boolean NOT NULL DEFAULT true,
  version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, name), UNIQUE (org_id, id),
  CHECK (access = 'read' OR requires_approval)                  -- write tools always pause for a human
);
CREATE TABLE tool_schema_versions (
  tool_id uuid NOT NULL REFERENCES tools(id) ON DELETE CASCADE,
  schema_version int NOT NULL,
  input_schema jsonb NOT NULL,
  changed_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tool_id, schema_version)
);
CREATE TABLE agent_tools (                                     -- per-agent allowlist
  org_id uuid NOT NULL,
  agent_id uuid NOT NULL,
  tool_id uuid NOT NULL,
  PRIMARY KEY (agent_id, tool_id),
  FOREIGN KEY (org_id, agent_id) REFERENCES agents(org_id, id) ON DELETE CASCADE,
  FOREIGN KEY (org_id, tool_id) REFERENCES tools(org_id, id) ON DELETE CASCADE
);

CREATE TABLE tenant_secrets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (name ~ '^[A-Z][A-Z0-9_]{2,40}$'),
  ciphertext bytea NOT NULL, iv bytea NOT NULL, tag bytea NOT NULL,   -- AES-256-GCM
  key_version int NOT NULL DEFAULT 1,
  created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, name)
);

CREATE TABLE api_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name text NOT NULL,
  prefix text NOT NULL,
  key_hash text NOT NULL UNIQUE,                               -- sha256; the key itself is shown once
  scopes text[] NOT NULL CHECK (cardinality(scopes) > 0),
  created_by uuid NOT NULL REFERENCES users(id),
  revoked_at timestamptz,
  last_used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE knowledge_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  filename text NOT NULL,
  mime_type text NOT NULL CHECK (mime_type IN ('text/plain','text/markdown','text/csv','application/json')),
  raw_text text NOT NULL,
  content_hash text NOT NULL,
  access_scope text NOT NULL DEFAULT 'org' CHECK (access_scope IN ('org','builders')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','ready','failed')),
  error text,
  chunk_count int NOT NULL DEFAULT 0,
  index_version int NOT NULL DEFAULT 0,
  pipeline text,                                               -- 'python' or 'node-fallback'
  created_by uuid NOT NULL REFERENCES users(id),
  deleted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id)
);
CREATE INDEX ks_org_idx ON knowledge_sources (org_id, created_at DESC) WHERE deleted_at IS NULL;
CREATE TABLE knowledge_chunks (
  id bigserial PRIMARY KEY,
  org_id uuid NOT NULL,
  source_id uuid NOT NULL,
  chunk_index int NOT NULL,
  content text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}',
  embedding real[] NOT NULL,
  embedding_version text NOT NULL,
  deleted_at timestamptz,
  UNIQUE (source_id, chunk_index),
  FOREIGN KEY (org_id, source_id) REFERENCES knowledge_sources(org_id, id) ON DELETE CASCADE
);
CREATE INDEX kc_org_idx ON knowledge_chunks (org_id) WHERE deleted_at IS NULL;

CREATE TABLE executions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL,
  agent_id uuid NOT NULL,
  prompt_version_id uuid,
  user_id uuid REFERENCES users(id),
  api_key_id uuid REFERENCES api_keys(id),
  input text NOT NULL CHECK (length(input) BETWEEN 1 AND 4000),
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running','awaiting_approval','completed','failed','cancelled','limit_exceeded')),
  output text,
  error_code text,
  steps_used int NOT NULL DEFAULT 0,
  max_steps int NOT NULL,
  cost_cents int NOT NULL DEFAULT 0,
  budget_cents int NOT NULL,
  tokens_in int NOT NULL DEFAULT 0, tokens_out int NOT NULL DEFAULT 0,
  idempotency_key text,
  deadline_at timestamptz NOT NULL,
  version int NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, id),
  UNIQUE (org_id, idempotency_key),
  FOREIGN KEY (org_id, agent_id) REFERENCES agents(org_id, id) ON DELETE CASCADE,
  CHECK (steps_used <= max_steps), CHECK (cost_cents <= budget_cents)
);
CREATE INDEX exec_org_idx ON executions (org_id, created_at DESC);
CREATE TABLE execution_steps (                                 -- the trace; PK makes a retried step unable to run twice
  execution_id uuid NOT NULL REFERENCES executions(id) ON DELETE CASCADE,
  step_index int NOT NULL,
  kind text NOT NULL CHECK (kind IN ('retrieval','model','tool','approval','guard')),
  tool_name text,
  input jsonb NOT NULL DEFAULT '{}',
  output jsonb,
  status text NOT NULL CHECK (status IN ('ok','blocked','error','pending')),
  tokens_in int NOT NULL DEFAULT 0, tokens_out int NOT NULL DEFAULT 0, cost_cents int NOT NULL DEFAULT 0,
  latency_ms int,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (execution_id, step_index)
);
CREATE TABLE tool_actions (                                    -- idempotency ledger for side-effecting tool calls
  org_id uuid NOT NULL,
  idempotency_key text NOT NULL,
  execution_id uuid NOT NULL REFERENCES executions(id) ON DELETE CASCADE,
  tool_name text NOT NULL,
  result jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, idempotency_key)
);
CREATE TABLE approvals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL,
  execution_id uuid NOT NULL,
  step_index int NOT NULL,
  tool_name text NOT NULL,
  args jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  decided_by uuid REFERENCES users(id),
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (execution_id, step_index),
  FOREIGN KEY (org_id, execution_id) REFERENCES executions(org_id, id) ON DELETE CASCADE
);
CREATE INDEX approvals_pending_idx ON approvals (org_id, created_at DESC) WHERE status = 'pending';
CREATE TABLE usage_ledger (
  id bigserial PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  execution_id uuid REFERENCES executions(id) ON DELETE SET NULL,
  provider text NOT NULL, model text NOT NULL,
  tokens_in int NOT NULL, tokens_out int NOT NULL, cost_cents int NOT NULL CHECK (cost_cents >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX usage_org_idx ON usage_ledger (org_id, created_at DESC);
