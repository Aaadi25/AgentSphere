# AgentSphere architecture

```mermaid
flowchart LR
  B[Browser] -->|HTTPS| W[Next.js web + BFF cookies]
  W -->|/api/proxy| A[Express API: auth, RBAC, tenancy, agents, engine, audit]
  A -->|SQL, tx| P[(PostgreSQL: system of record + vector chunks real[])]
  A -->|jobs/cache, optional| R[(Redis)]
  A -->|x-service-token| F[FastAPI: /v1/pipeline/process, /v1/gateway/chat|stream|health]
  F -->|optional| O[OpenAI-compatible provider]
  F -->|fallback| M[Mock provider - labelled]
```

## Data flow: one execution
```mermaid
sequenceDiagram
  Operator->>API: POST /executions (Idempotency-Key)
  API->>DB: insert execution (unique org+key)
  API->>DB: retrieval filtered by org, scope, deleted, status
  loop max_steps / deadline
    API->>DB: reserve spend (guarded UPDATE run budget + monthly limit)
    API->>Provider: chat (timeout, fallback)
    API->>DB: settle usage_ledger, trace step
    API->>API: strict-parse output; allowlist + arg schema check
    alt write tool
      API->>DB: approval pending, status awaiting_approval
    else read tool
      API->>DB: tool_actions (idempotency PK) + step
    end
  end
  API->>API: sanitize + redact secrets -> output
```

## ER (domain)
```mermaid
erDiagram
  organizations ||--o{ agents : has
  organizations ||--|| subscriptions : has
  agents ||--o{ prompt_versions : versions
  agents ||--o{ agent_tools : allowlist
  tools ||--o{ agent_tools : ""
  tools ||--o{ tool_schema_versions : versions
  organizations ||--o{ tenant_secrets : encrypted
  organizations ||--o{ api_keys : scoped
  organizations ||--o{ knowledge_sources : owns
  knowledge_sources ||--o{ knowledge_chunks : chunks
  agents ||--o{ executions : runs
  executions ||--o{ execution_steps : trace
  executions ||--o{ approvals : pauses
  executions ||--o{ tool_actions : idempotent
  executions ||--o{ usage_ledger : cost
  organizations ||--o{ audit_logs : audit
```

Service ownership: Express/Postgres own all business data. FastAPI is stateless (parsing/chunking, provider routing); it stores nothing.
Concurrency: optimistic `version` columns (409), row locks for approvals, guarded conditional UPDATEs + CHECK constraints for spend, unique keys for idempotency.
