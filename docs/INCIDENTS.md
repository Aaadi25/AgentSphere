# AI incident simulations (RCA + prevention). Regression tests: api/test/agentsphere.test.ts

| Incident | Reproduce | Root cause (simulated) | Fix / prevention | Regression test |
|---|---|---|---|---|
| Token-cost spike | input `__EXPENSIVE__`, or 8 parallel runs | spend checked after the call, not reserved | reserve estimate in guarded UPDATE before call, refund after; DB CHECK spent<=limit | "a run never exceeds its budget", "concurrent executions ... monthly limit" |
| Runaway agent loop | input `__LOOP__` | model keeps proposing tools | hard max_steps + deadline per execution | "a runaway loop stops at max_steps" |
| Provider outage | provider throws / gateway down | single provider | FastAPI fallback to mock, Node fails run safely (PROVIDER_UNAVAILABLE), reservation refunded | "malformed model output ... provider outage" + pytest fallback |
| Cross-tenant retrieval | tenant B searches A's text | missing org filter in retrieval | org/scope/deleted/status filter in SQL before scoring; composite FKs | "retrieval and agents never return another tenant's..." |
| Incorrect tool execution | model proposes non-allowlisted tool / bad args / double approval | trusting model output | allowlist + zod args + approval for writes + row lock + tool_actions PK | tool safety tests |

Detection: audit_logs (execution.tool_blocked, execution.step_limit), metrics ai_tool_calls_total{outcome="blocked"}, ai_budget_blocked_total, request IDs in logs.
