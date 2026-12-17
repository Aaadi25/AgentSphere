import { Router, type RequestHandler } from 'express';
import { z } from 'zod';
import { pool } from '../../db/pool';
import { asyncH, body, query, requirePermission as perm, validate } from '../../middleware/core';
import { AppError, forbidden, unauthorized } from '../../lib/errors';
import { decideSchema, engine, runSchema, type Caller } from './engine';
import { knowledgeService as ks, retrieve, uploadSchema } from './knowledge.service';
import { agentCreate, agentUpdate, apiKeyCreate, page, platform as p, promptCreate, secretCreate, subUpdate, toolCreate, toolUpdate } from './platform.service';
import { hashKey, type ApiKeyScope } from './security';

const actor = (req: any) => ({ userId: req.auth.userId as string, role: req.member.role, requestId: req.id as string });
const caller = (req: any): Caller => ({ orgId: req.member.orgId, userId: req.auth.userId, role: req.member.role, requestId: req.id });
const org = (req: any) => req.member.orgId as string;
const P = (req: any, k: string) => String(req.params[k]);
const idem = (req: any) => { const k = req.get('idempotency-key'); if (k !== undefined && !/^[\w:-]{8,100}$/.test(k)) throw new AppError(400, 'VALIDATION_ERROR', 'Idempotency-Key must be 8-100 chars [A-Za-z0-9_:-]'); return k; };
const execList = page.extend({ agentId: z.string().uuid().optional(), status: z.enum(['running', 'awaiting_approval', 'completed', 'failed', 'cancelled', 'limit_exceeded']).optional() });

export const agentsphereRoutes = Router({ mergeParams: true });
const r = agentsphereRoutes;
// agents + prompt versions
r.get('/agents', perm('agent:read'), validate(page, 'query'), asyncH(async (req, res) => { res.json(await p.listAgents(org(req), query(req))); }));
r.post('/agents', perm('agent:write'), validate(agentCreate), asyncH(async (req, res) => { res.status(201).json({ data: await p.createAgent(org(req), actor(req), body(req)) }); }));
r.get('/agents/:id', perm('agent:read'), asyncH(async (req, res) => { res.json({ data: await p.getAgent(org(req), P(req, 'id')) }); }));
r.patch('/agents/:id', perm('agent:write'), validate(agentUpdate), asyncH(async (req, res) => { res.json({ data: await p.updateAgent(org(req), actor(req), P(req, 'id'), body(req)) }); }));
r.delete('/agents/:id', perm('agent:write'), asyncH(async (req, res) => { await p.deleteAgent(org(req), actor(req), P(req, 'id')); res.status(204).end(); }));
r.get('/agents/:id/prompts', perm('agent:read'), asyncH(async (req, res) => { res.json(await p.listPrompts(org(req), P(req, 'id'))); }));
r.post('/agents/:id/prompts', perm('agent:write'), validate(promptCreate), asyncH(async (req, res) => { res.status(201).json({ data: await p.createPrompt(org(req), actor(req), P(req, 'id'), body(req)) }); }));
r.post('/prompts/:pid/approve', perm('prompt:approve'), asyncH(async (req, res) => { res.json({ data: await p.reviewPrompt(org(req), actor(req), P(req, 'pid'), 'approve') }); }));
r.post('/prompts/:pid/activate', perm('agent:write'), asyncH(async (req, res) => { res.json({ data: await p.reviewPrompt(org(req), actor(req), P(req, 'pid'), 'activate') }); }));
// tool registry
r.get('/tools', perm('tool:read'), asyncH(async (req, res) => { res.json(await p.listTools(org(req))); }));
r.post('/tools', perm('tool:write'), validate(toolCreate), asyncH(async (req, res) => { res.status(201).json({ data: await p.createTool(org(req), actor(req), body(req)) }); }));
r.patch('/tools/:id', perm('tool:write'), validate(toolUpdate), asyncH(async (req, res) => { res.json({ data: await p.updateTool(org(req), actor(req), P(req, 'id'), body(req)) }); }));
// secrets + API keys (owner only)
r.get('/secrets', perm('secret:manage'), asyncH(async (req, res) => { res.json(await p.listSecrets(org(req))); }));
r.put('/secrets', perm('secret:manage'), validate(secretCreate), asyncH(async (req, res) => { res.json({ data: await p.putSecret(org(req), actor(req), body(req)) }); }));
r.delete('/secrets/:name', perm('secret:manage'), asyncH(async (req, res) => { await p.deleteSecret(org(req), actor(req), P(req, 'name')); res.status(204).end(); }));
r.get('/api-keys', perm('apikey:manage'), asyncH(async (req, res) => { res.json(await p.listApiKeys(org(req))); }));
r.post('/api-keys', perm('apikey:manage'), validate(apiKeyCreate), asyncH(async (req, res) => { res.status(201).json({ data: await p.createApiKey(org(req), actor(req), body(req)) }); }));
r.delete('/api-keys/:id', perm('apikey:manage'), asyncH(async (req, res) => { await p.revokeApiKey(org(req), actor(req), P(req, 'id')); res.status(204).end(); }));
// knowledge + retrieval
r.get('/knowledge', perm('knowledge:read'), validate(page, 'query'), asyncH(async (req, res) => { const q = query<any>(req); res.json(await ks.list(org(req), actor(req).role, q.page, q.limit)); }));
r.post('/knowledge', perm('knowledge:write'), validate(uploadSchema), asyncH(async (req, res) => { const out = await ks.upload(org(req), actor(req), body(req)); res.status(out.duplicate ? 200 : 201).json({ data: out.source, duplicate: out.duplicate }); }));
r.get('/knowledge/:id', perm('knowledge:read'), asyncH(async (req, res) => { res.json({ data: await ks.get(org(req), actor(req).role, P(req, 'id')) }); }));
r.post('/knowledge/:id/reindex', perm('knowledge:write'), asyncH(async (req, res) => { res.json({ data: await ks.reindex(org(req), actor(req), P(req, 'id')) }); }));
r.delete('/knowledge/:id', perm('knowledge:write'), asyncH(async (req, res) => { await ks.remove(org(req), actor(req), P(req, 'id')); res.status(204).end(); }));
r.post('/retrieval/search', perm('knowledge:read'), validate(z.object({ query: z.string().trim().min(1).max(500), limit: z.number().int().min(1).max(10).default(4) }).strict()), asyncH(async (req, res) => {
  const b = body<{ query: string; limit: number }>(req);
  res.json({ data: (await retrieve(pool, org(req), actor(req).role, b.query, b.limit)).map(({ chunkId, sourceId, sourceName, content, score }) => ({ chunkId, sourceId, sourceName, content, score })) });
}));
// executions + approvals
r.get('/executions', perm('execution:read'), validate(execList, 'query'), asyncH(async (req, res) => { res.json(await engine.list(org(req), query(req))); }));
r.post('/executions', perm('execution:run'), validate(runSchema), asyncH(async (req, res) => { const o = await engine.start(caller(req), body(req), idem(req)); res.status(o.replayed ? 200 : 201).json({ data: o.execution, replayed: o.replayed }); }));
r.get('/executions/:id', perm('execution:read'), asyncH(async (req, res) => { if (!z.string().uuid().safeParse(P(req, 'id')).success) throw new AppError(404, 'NOT_FOUND', 'Execution not found'); res.json({ data: await engine.get(org(req), P(req, 'id')) }); }));
r.post('/executions/:id/cancel', perm('execution:run'), asyncH(async (req, res) => { if (!z.string().uuid().safeParse(P(req, 'id')).success) throw new AppError(404, 'NOT_FOUND', 'Execution not found'); res.json({ data: await engine.cancel(caller(req), P(req, 'id')) }); }));
r.get('/approvals', perm('execution:read'), validate(z.object({ status: z.enum(['pending', 'approved', 'rejected']).default('pending') }), 'query'), asyncH(async (req, res) => { res.json(await engine.listApprovals(org(req), query<any>(req).status)); }));
r.post('/approvals/:id/decide', perm('approval:decide'), validate(decideSchema), asyncH(async (req, res) => { res.json({ data: await engine.decide(caller(req), P(req, 'id'), body(req)) }); }));
// usage + billing simulation
r.get('/usage', perm('usage:read'), asyncH(async (req, res) => { res.json({ data: await p.usage(org(req)) }); }));
r.get('/subscription', perm('usage:read'), asyncH(async (req, res) => { res.json({ data: await p.getSubscription(org(req)) }); }));
r.put('/subscription', perm('billing:manage'), validate(subUpdate), asyncH(async (req, res) => { res.json({ data: await p.updateSubscription(org(req), actor(req), body(req)) }); }));
r.post('/subscription/reset-period', perm('billing:manage'), asyncH(async (req, res) => { res.json({ data: await p.resetPeriod(org(req), actor(req)) }); }));

// ---------- machine access with scoped API keys: X-API-Key header, no user session ----------
const apiKeyAuth = (scope: ApiKeyScope): RequestHandler => (req, _res, next) => {
  const key = req.get('x-api-key');
  if (!key) return next(unauthorized('X-API-Key required'));
  pool.query('UPDATE api_keys SET last_used_at=now() WHERE key_hash=$1 AND revoked_at IS NULL RETURNING id, org_id, scopes', [hashKey(key)]).then((r) => {
    const k = r.rows[0];
    if (!k) return next(unauthorized('Invalid or revoked API key'));
    if (!k.scopes.includes(scope)) return next(forbidden(`API key lacks scope ${scope}`));
    (req as any).apiCaller = { orgId: k.org_id, userId: null, apiKeyId: k.id, role: 'operator', requestId: (req as any).id } satisfies Caller;
    next();
  }, next);
};
export const agentApiRoutes = Router();
agentApiRoutes.post('/executions', apiKeyAuth('executions:run'), validate(runSchema), asyncH(async (req, res) => {
  const o = await engine.start((req as any).apiCaller, body(req), idem(req)); res.status(o.replayed ? 200 : 201).json({ data: o.execution, replayed: o.replayed });
}));
agentApiRoutes.get('/executions/:id', apiKeyAuth('executions:read'), asyncH(async (req, res) => {
  if (!z.string().uuid().safeParse(P(req, 'id')).success) throw new AppError(404, 'NOT_FOUND', 'Execution not found');
  res.json({ data: await engine.get((req as any).apiCaller.orgId, P(req, 'id')) });
}));
