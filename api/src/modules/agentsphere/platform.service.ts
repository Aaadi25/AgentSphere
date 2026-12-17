// Agents, prompt versions (governed), tool registry + allowlists, secrets, scoped API keys, subscription (billing SIMULATION), usage.
import { z } from 'zod';
import { pool, tx, type Db } from '../../db/pool';
import { AppError, conflict, forbidden, notFound } from '../../lib/errors';
import type { Role } from '../../domain/rbac';
import { BUILTINS, HANDLERS, builtinJsonSchema } from './builtins';
import { API_KEY_SCOPES, audit, encryptSecret, hashKey, newApiKey } from './security';

const uuid = z.string().uuid();
export type Actor = { userId: string; role: Role; requestId?: string };
export const page = z.object({ page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(20) });
const workflowStep = z.object({ type: z.enum(['retrieve', 'model', 'tool', 'approval']), config: z.record(z.string(), z.unknown()).default({}) }).strict();
export const agentCreate = z.object({
  name: z.string().trim().min(1).max(120), description: z.string().max(2000).default(''),
  provider: z.enum(['mock', 'openai', 'gateway']).default('mock'),
  maxSteps: z.number().int().min(1).max(20).default(5), runBudgetCents: z.number().int().min(1).max(10000).default(50),
  workflow: z.array(workflowStep).max(20).default([]), toolIds: z.array(uuid).max(20).default([]),
}).strict();
export const agentUpdate = agentCreate.partial().extend({ version: z.number().int().min(1), status: z.enum(['draft', 'active', 'archived']).optional() }).strict();
export const promptCreate = z.object({ systemPrompt: z.string().trim().min(1).max(8000), changeNote: z.string().max(500).default('') }).strict();
export const toolCreate = z.object({
  name: z.string().regex(/^[a-z][a-z0-9_]{2,40}$/), handler: z.enum(HANDLERS), description: z.string().max(500).optional(),
  requiresApproval: z.boolean().optional(), secretName: z.string().regex(/^[A-Z][A-Z0-9_]{2,40}$/).optional(),
}).strict();
export const toolUpdate = z.object({ version: z.number().int().min(1), description: z.string().max(500).optional(), enabled: z.boolean().optional(),
  inputSchema: z.record(z.string(), z.unknown()).optional(), requiresApproval: z.boolean().optional() }).strict();
export const secretCreate = z.object({ name: z.string().regex(/^[A-Z][A-Z0-9_]{2,40}$/), value: z.string().min(4).max(4000) }).strict();
export const apiKeyCreate = z.object({ name: z.string().trim().min(1).max(100), scopes: z.array(z.enum(API_KEY_SCOPES)).min(1) }).strict();
export const PLANS = { free: 500, pro: 5000, enterprise: 50000 } as const;   // monthly cost limit in cents (SIMULATED billing)
export const subUpdate = z.object({ plan: z.enum(['free', 'pro', 'enterprise']), version: z.number().int().min(1) }).strict();

const norm = (s: string) => s.replace(/\s+/g, ' ').trim();
async function setAllowlist(c: Db, orgId: string, agentId: string, toolIds: string[]) {
  await c.query('DELETE FROM agent_tools WHERE agent_id=$1', [agentId]);
  for (const t of new Set(toolIds)) {
    try { await c.query('INSERT INTO agent_tools(org_id,agent_id,tool_id) VALUES ($1,$2,$3)', [orgId, agentId, t]); }
    catch (e: any) { if (e.code === '23503') throw new AppError(422, 'INVALID_REFERENCE', 'Tool not found in this organization'); throw e; }
  }
}
export async function ensureSubscription(db: Db, orgId: string) {
  await db.query('INSERT INTO subscriptions(org_id) VALUES ($1) ON CONFLICT DO NOTHING', [orgId]);
  return (await db.query('SELECT * FROM subscriptions WHERE org_id=$1', [orgId])).rows[0];
}

export const platform = {
  // ---------- agents ----------
  async createAgent(orgId: string, a: Actor, v: z.infer<typeof agentCreate>) {
    return tx(async (c) => {
      let ag;
      try { ag = (await c.query(`INSERT INTO agents(org_id,name,description,provider,max_steps,run_budget_cents,workflow,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [orgId, v.name, v.description, v.provider, v.maxSteps, v.runBudgetCents, JSON.stringify(v.workflow), a.userId])).rows[0]; }
      catch (e: any) { if (e.code === '23505') throw conflict('DUPLICATE_NAME', 'An agent with this name already exists'); throw e; }
      await setAllowlist(c, orgId, ag.id, v.toolIds);
      await audit(c, { orgId, actorId: a.userId, action: 'agent.created', type: 'agent', id: ag.id, requestId: a.requestId });
      return ag;
    });
  },
  async getAgent(orgId: string, id: string, db: Db = pool) {
    const ag = uuid.safeParse(id).success ? (await db.query('SELECT * FROM agents WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL', [orgId, id])).rows[0] : null;
    if (!ag) throw notFound('Agent');
    ag.tools = (await db.query('SELECT t.id,t.name,t.handler,t.access,t.requires_approval,t.enabled FROM agent_tools x JOIN tools t ON t.id=x.tool_id WHERE x.agent_id=$1 ORDER BY t.name', [id])).rows;
    return ag;
  },
  async listAgents(orgId: string, q: z.infer<typeof page>) {
    const total = (await pool.query('SELECT count(*)::int n FROM agents WHERE org_id=$1 AND deleted_at IS NULL', [orgId])).rows[0].n;
    const rows = (await pool.query('SELECT * FROM agents WHERE org_id=$1 AND deleted_at IS NULL ORDER BY created_at DESC LIMIT $2 OFFSET $3', [orgId, q.limit, (q.page - 1) * q.limit])).rows;
    return { data: rows, meta: { page: q.page, limit: q.limit, total } };
  },
  async updateAgent(orgId: string, a: Actor, id: string, v: z.infer<typeof agentUpdate>) {
    await this.getAgent(orgId, id);
    return tx(async (c) => {
      const map: Record<string, string> = { name: 'name', description: 'description', provider: 'provider', maxSteps: 'max_steps', runBudgetCents: 'run_budget_cents', workflow: 'workflow', status: 'status' };
      const params: unknown[] = [id, orgId, v.version]; const sets: string[] = [];
      for (const [k, col] of Object.entries(map)) { const val = (v as any)[k]; if (val === undefined) continue; params.push(k === 'workflow' ? JSON.stringify(val) : val); sets.push(`${col}=$${params.length}`); }
      const r = (await c.query(`UPDATE agents SET ${[...sets, 'version=version+1', 'updated_at=now()'].join(',')} WHERE id=$1 AND org_id=$2 AND version=$3 RETURNING *`, params)).rows[0];
      if (!r) throw conflict('VERSION_CONFLICT', 'Agent was modified by someone else. Reload and retry.');
      if (v.toolIds) await setAllowlist(c, orgId, id, v.toolIds);
      await audit(c, { orgId, actorId: a.userId, action: 'agent.updated', type: 'agent', id, requestId: a.requestId, metadata: { fields: Object.keys(v).filter((k) => k !== 'version') } });
      return r;
    });
  },
  async deleteAgent(orgId: string, a: Actor, id: string) {
    await this.getAgent(orgId, id);
    await pool.query(`UPDATE agents SET deleted_at=now(), status='archived' WHERE id=$1 AND org_id=$2`, [id, orgId]);
    await audit(pool, { orgId, actorId: a.userId, action: 'agent.deleted', type: 'agent', id, requestId: a.requestId });
  },

  // ---------- prompt versions (governance: draft -> approved (four-eyes if behaviour changes) -> active) ----------
  async listPrompts(orgId: string, agentId: string) {
    await this.getAgent(orgId, agentId);
    return { data: (await pool.query('SELECT * FROM prompt_versions WHERE org_id=$1 AND agent_id=$2 ORDER BY version DESC', [orgId, agentId])).rows };
  },
  async createPrompt(orgId: string, a: Actor, agentId: string, v: z.infer<typeof promptCreate>) {
    return tx(async (c) => {
      const ag = (await c.query('SELECT id FROM agents WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL FOR UPDATE', [orgId, agentId])).rows[0];
      if (!ag) throw notFound('Agent');
      const prev = (await c.query('SELECT system_prompt, version FROM prompt_versions WHERE agent_id=$1 ORDER BY version DESC LIMIT 1', [agentId])).rows[0];
      const behaviorChanging = !prev || norm(prev.system_prompt) !== norm(v.systemPrompt);
      const p = (await c.query(`INSERT INTO prompt_versions(org_id,agent_id,version,system_prompt,change_note,behavior_changing,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
        [orgId, agentId, (prev?.version ?? 0) + 1, v.systemPrompt, v.changeNote, behaviorChanging, a.userId])).rows[0];
      await audit(c, { orgId, actorId: a.userId, action: 'prompt.created', type: 'prompt_version', id: p.id, requestId: a.requestId, metadata: { version: p.version, behaviorChanging } });
      return p;
    });
  },
  async reviewPrompt(orgId: string, a: Actor, promptId: string, action: 'approve' | 'activate') {
    if (!uuid.safeParse(promptId).success) throw notFound('Prompt version');
    return tx(async (c) => {
      const p = (await c.query('SELECT * FROM prompt_versions WHERE org_id=$1 AND id=$2 FOR UPDATE', [orgId, promptId])).rows[0];
      if (!p) throw notFound('Prompt version');
      if (action === 'approve') {
        if (p.status !== 'draft') throw conflict('INVALID_TRANSITION', `Prompt is ${p.status}, only drafts can be approved`);
        if (p.behavior_changing && p.created_by === a.userId) throw forbidden('Behaviour-changing prompt versions must be approved by a different reviewer');
        const r = (await c.query(`UPDATE prompt_versions SET status='approved', reviewed_by=$2, reviewed_at=now() WHERE id=$1 RETURNING *`, [promptId, a.userId])).rows[0];
        await audit(c, { orgId, actorId: a.userId, action: 'prompt.approved', type: 'prompt_version', id: promptId, requestId: a.requestId });
        return r;
      }
      if (p.status !== 'approved' && p.status !== 'retired') throw conflict('INVALID_TRANSITION', 'Only approved (or previously active) versions can be activated');
      if (p.status === 'retired' && !p.reviewed_by) throw conflict('INVALID_TRANSITION', 'Version was never reviewed');
      await c.query(`UPDATE prompt_versions SET status='retired' WHERE agent_id=$1 AND status='active'`, [p.agent_id]);
      const r = (await c.query(`UPDATE prompt_versions SET status='active' WHERE id=$1 RETURNING *`, [promptId])).rows[0];
      await c.query(`UPDATE agents SET active_prompt_version_id=$2, status='active', version=version+1, updated_at=now() WHERE id=$1`, [p.agent_id, promptId]);
      await audit(c, { orgId, actorId: a.userId, action: 'prompt.activated', type: 'prompt_version', id: promptId, requestId: a.requestId, metadata: { version: p.version } });
      return r;
    });
  },

  // ---------- tools ----------
  async createTool(orgId: string, a: Actor, v: z.infer<typeof toolCreate>) {
    const b = BUILTINS[v.handler]!;
    const requiresApproval = b.access === 'write' ? true : (v.requiresApproval ?? false); // write tools ALWAYS need approval
    return tx(async (c) => {
      let t;
      try { t = (await c.query(`INSERT INTO tools(org_id,name,description,handler,access,requires_approval,input_schema,secret_name) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [orgId, v.name, v.description ?? b.description, v.handler, b.access, requiresApproval, builtinJsonSchema(v.handler), v.secretName ?? null])).rows[0]; }
      catch (e: any) { if (e.code === '23505') throw conflict('DUPLICATE_NAME', 'A tool with this name already exists'); throw e; }
      await c.query('INSERT INTO tool_schema_versions(tool_id,schema_version,input_schema,changed_by) VALUES ($1,1,$2,$3)', [t.id, t.input_schema, a.userId]);
      await audit(c, { orgId, actorId: a.userId, action: 'tool.created', type: 'tool', id: t.id, requestId: a.requestId, metadata: { handler: v.handler } });
      return t;
    });
  },
  async listTools(orgId: string) { return { data: (await pool.query('SELECT * FROM tools WHERE org_id=$1 ORDER BY name', [orgId])).rows, handlers: HANDLERS.map((h) => ({ handler: h, access: BUILTINS[h]!.access, description: BUILTINS[h]!.description, inputSchema: builtinJsonSchema(h) })) }; },
  async updateTool(orgId: string, a: Actor, id: string, v: z.infer<typeof toolUpdate>) {
    if (!uuid.safeParse(id).success) throw notFound('Tool');
    return tx(async (c) => {
      const t = (await c.query('SELECT * FROM tools WHERE org_id=$1 AND id=$2 FOR UPDATE', [orgId, id])).rows[0];
      if (!t) throw notFound('Tool');
      if (t.version !== v.version) throw conflict('VERSION_CONFLICT', 'Tool was modified by someone else. Reload and retry.');
      if (v.requiresApproval === false && t.access === 'write') throw new AppError(422, 'APPROVAL_REQUIRED', 'Write tools always require human approval');
      const schemaChanged = v.inputSchema !== undefined && JSON.stringify(v.inputSchema) !== JSON.stringify(t.input_schema);
      const r = (await c.query(`UPDATE tools SET description=COALESCE($3,description), enabled=COALESCE($4,enabled), requires_approval=COALESCE($5,requires_approval),
        input_schema=COALESCE($6,input_schema), schema_version=schema_version+$7, version=version+1, updated_at=now() WHERE id=$1 AND org_id=$2 RETURNING *`,
        [id, orgId, v.description ?? null, v.enabled ?? null, v.requiresApproval ?? null, schemaChanged ? v.inputSchema : null, schemaChanged ? 1 : 0])).rows[0];
      if (schemaChanged) await c.query('INSERT INTO tool_schema_versions(tool_id,schema_version,input_schema,changed_by) VALUES ($1,$2,$3,$4)', [id, r.schema_version, r.input_schema, a.userId]);
      await audit(c, { orgId, actorId: a.userId, action: 'tool.updated', type: 'tool', id, requestId: a.requestId, metadata: { schemaChanged, schemaVersion: r.schema_version } });
      return r;
    });
  },

  // ---------- secrets (values never returned) ----------
  async putSecret(orgId: string, a: Actor, v: z.infer<typeof secretCreate>) {
    const e = encryptSecret(v.value);
    const r = (await pool.query(`INSERT INTO tenant_secrets(org_id,name,ciphertext,iv,tag,created_by) VALUES ($1,$2,$3,$4,$5,$6)
      ON CONFLICT (org_id,name) DO UPDATE SET ciphertext=EXCLUDED.ciphertext, iv=EXCLUDED.iv, tag=EXCLUDED.tag, created_at=now() RETURNING id,name,created_at`, [orgId, v.name, e.ciphertext, e.iv, e.tag, a.userId])).rows[0];
    await audit(pool, { orgId, actorId: a.userId, action: 'secret.written', type: 'secret', id: r.id, requestId: a.requestId, metadata: { name: v.name } });
    return r;
  },
  async listSecrets(orgId: string) { return { data: (await pool.query('SELECT id,name,key_version,created_at FROM tenant_secrets WHERE org_id=$1 ORDER BY name', [orgId])).rows }; },
  async deleteSecret(orgId: string, a: Actor, name: string) {
    const r = await pool.query('DELETE FROM tenant_secrets WHERE org_id=$1 AND name=$2', [orgId, name]);
    if (!r.rowCount) throw notFound('Secret');
    await audit(pool, { orgId, actorId: a.userId, action: 'secret.deleted', type: 'secret', id: name, requestId: a.requestId });
  },

  // ---------- scoped API keys ----------
  async createApiKey(orgId: string, a: Actor, v: z.infer<typeof apiKeyCreate>) {
    const { prefix, key } = newApiKey();
    const r = (await pool.query('INSERT INTO api_keys(org_id,name,prefix,key_hash,scopes,created_by) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id,name,prefix,scopes,created_at', [orgId, v.name, prefix, hashKey(key), v.scopes, a.userId])).rows[0];
    await audit(pool, { orgId, actorId: a.userId, action: 'apikey.created', type: 'api_key', id: r.id, requestId: a.requestId, metadata: { scopes: v.scopes } });
    return { ...r, key }; // shown once
  },
  async listApiKeys(orgId: string) { return { data: (await pool.query('SELECT id,name,prefix,scopes,revoked_at,last_used_at,created_at FROM api_keys WHERE org_id=$1 ORDER BY created_at DESC', [orgId])).rows }; },
  async revokeApiKey(orgId: string, a: Actor, id: string) {
    const r = uuid.safeParse(id).success ? await pool.query('UPDATE api_keys SET revoked_at=now() WHERE org_id=$1 AND id=$2 AND revoked_at IS NULL', [orgId, id]) : { rowCount: 0 };
    if (!r.rowCount) throw notFound('API key');
    await audit(pool, { orgId, actorId: a.userId, action: 'apikey.revoked', type: 'api_key', id, requestId: a.requestId });
  },

  // ---------- subscription (SIMULATION, no payments) + usage ----------
  async getSubscription(orgId: string) { return ensureSubscription(pool, orgId); },
  async updateSubscription(orgId: string, a: Actor, v: z.infer<typeof subUpdate>) {
    await ensureSubscription(pool, orgId);
    const limit = PLANS[v.plan];
    const r = (await pool.query(`UPDATE subscriptions SET plan=$2, monthly_cost_limit_cents=$3, version=version+1, updated_at=now() WHERE org_id=$1 AND version=$4 AND spent_cents <= $3 RETURNING *`, [orgId, v.plan, limit, v.version])).rows[0];
    if (!r) throw conflict('SUBSCRIPTION_CONFLICT', 'Version changed or current spend exceeds the new plan limit');
    await audit(pool, { orgId, actorId: a.userId, action: 'subscription.changed', type: 'subscription', id: orgId, requestId: a.requestId, metadata: { plan: v.plan } });
    return r;
  },
  async resetPeriod(orgId: string, a: Actor) {
    await ensureSubscription(pool, orgId);
    const r = (await pool.query(`UPDATE subscriptions SET spent_cents=0, tokens_used=0, period_start=now(), version=version+1 WHERE org_id=$1 RETURNING *`, [orgId])).rows[0];
    await audit(pool, { orgId, actorId: a.userId, action: 'subscription.period_reset', type: 'subscription', id: orgId, requestId: a.requestId });
    return r;
  },
  async usage(orgId: string) {
    const sub = await ensureSubscription(pool, orgId);
    const byDay = (await pool.query(`SELECT date_trunc('day', created_at)::date AS day, sum(tokens_in+tokens_out)::int AS tokens, sum(cost_cents)::int AS cost_cents, count(*)::int AS calls
      FROM usage_ledger WHERE org_id=$1 AND created_at > now() - interval '30 days' GROUP BY 1 ORDER BY 1`, [orgId])).rows;
    const byAgent = (await pool.query(`SELECT a.id, a.name, count(e.id)::int AS executions, coalesce(sum(e.cost_cents),0)::int AS cost_cents, coalesce(sum(e.tokens_in+e.tokens_out),0)::int AS tokens
      FROM agents a LEFT JOIN executions e ON e.agent_id=a.id WHERE a.org_id=$1 GROUP BY a.id ORDER BY cost_cents DESC LIMIT 50`, [orgId])).rows;
    const byStatus = (await pool.query('SELECT status, count(*)::int n FROM executions WHERE org_id=$1 GROUP BY status', [orgId])).rows;
    return { subscription: sub, byDay, byAgent, byStatus: Object.fromEntries(byStatus.map((r) => [r.status, r.n])) };
  },
};
