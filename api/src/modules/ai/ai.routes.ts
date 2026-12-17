import { Router } from 'express';
import { z } from 'zod';
import { config } from '../../config';
import { AppError } from '../../lib/errors';
import { asyncH, body, requirePermission, validate } from '../../middleware/core';
import { approveRun, createRun, createRunSchema, getRun, rejectRun } from './agent.service';
import { ask, askSchema, assertEnabled, saveFeedback } from './ask.service';
import { reindexOrg } from './indexer';
import { PROMPTS } from './prompts';
import { getProvider } from './provider';
import { getTool, mayUse, toolCatalog } from './tools';
import { aiToolCalls } from '../../lib/metrics';
import { callAnalytics } from '../analytics/analytics.client';
import { logRequest } from './ask.service';

export const aiRoutes = Router({ mergeParams: true });
const u = (req: any) => ({ userId: req.auth.userId as string, role: req.member.role, requestId: req.id as string });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Per-user sliding window; protects provider cost. (Single-instance memory: see README known limitations.)
const hits = new Map<string, number[]>(); let limitOverride: number | null = null;
export const __setAiLimitForTest = (n: number | null) => { limitOverride = n; hits.clear(); };
const limiter = (req: any, _res: any, next: any) => {
  const key = `${req.member.orgId}:${req.auth.userId}`; const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < 60_000);
  if (recent.length >= (limitOverride ?? config.AI_RATE_LIMIT_PER_MIN)) return next(new AppError(429, 'RATE_LIMITED', 'Too many AI requests. Please wait a minute.'));
  recent.push(now); hits.set(key, recent); next();
};

aiRoutes.get('/status', (_req, res) => { const p = getProvider(); res.json({ data: { enabled: config.AI_ENABLED, provider: p.name, model: p.model, mock: p.name === 'mock', prompts: PROMPTS.map(({ id, version, owner, rationale }) => ({ id, version, owner, rationale })), activeQa: config.AI_PROMPT_QA_VERSION, activePlan: config.AI_PROMPT_PLAN_VERSION } }); });
aiRoutes.get('/tools', (_req, res) => { res.json({ data: toolCatalog() }); });
aiRoutes.post('/reindex', requirePermission('project:write'), asyncH(async (req, res) => { assertEnabled(); res.json({ data: await reindexOrg(req.member!.orgId) }); }));

aiRoutes.post('/ask', limiter, validate(askSchema), asyncH(async (req, res) => {
  const ac = new AbortController(); res.on('close', () => { if (!res.writableEnded) ac.abort(); }); // user pressed Stop / left the page
  const r = await ask(req.member!.orgId, u(req), body(req), ac.signal);
  if (!String(req.header('accept')).includes('text/event-stream')) { res.json({ data: r }); return; }
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no' });
  const send = (event: string, data: unknown) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  send('meta', { requestId: r.requestId, grounded: r.grounded, sources: r.sources, promptVersion: r.promptVersion });
  // answer is fully validated + sanitised first, then revealed progressively
  for (const w of r.answer.match(/\S+\s*/g) ?? []) { if (ac.signal.aborted) return; send('token', { text: w }); await sleep(12); }
  send('done', r); res.end();
}));

aiRoutes.post('/feedback', validate(z.object({ requestId: z.string().uuid(), rating: z.union([z.literal(1), z.literal(-1)]), correction: z.string().trim().max(2000).optional() }).strict()), asyncH(async (req, res) => {
  await saveFeedback(req.member!.orgId, req.auth!.userId, body(req)); res.status(204).end();
}));

aiRoutes.post('/agent/runs', limiter, requirePermission('task:read'), validate(createRunSchema), asyncH(async (req, res) => { res.status(201).json({ data: await createRun(req.member!.orgId, u(req), body(req)) }); }));
aiRoutes.get('/agent/runs/:runId', asyncH(async (req, res) => { res.json({ data: await getRun(req.member!.orgId, u(req), String(req.params.runId)) }); }));
aiRoutes.post('/agent/runs/:runId/approve', asyncH(async (req, res) => { res.json({ data: await approveRun(req.member!.orgId, u(req), String(req.params.runId)) }); }));
aiRoutes.post('/agent/runs/:runId/reject', asyncH(async (req, res) => { res.json({ data: await rejectRun(req.member!.orgId, u(req), String(req.params.runId)) }); }));

// Triage suggestion from the Python AI service. A suggestion only: the form works without it.
aiRoutes.post('/triage', limiter, requirePermission('task:create'), validate(z.object({ title: z.string().trim().min(1).max(300), description: z.string().max(20000).optional() }).strict()), asyncH(async (req, res) => {
  assertEnabled(); const t0 = Date.now(); const m = u(req);
  try {
    const r = await callAnalytics('/v1/ai/triage', body(req), req.id);
    await logRequest({ orgId: req.member!.orgId, userId: m.userId, requestId: m.requestId, kind: 'triage', status: 'ok', latencyMs: Date.now() - t0 });
    res.json({ data: r });
  } catch (e) {
    await logRequest({ orgId: req.member!.orgId, userId: m.userId, requestId: m.requestId, kind: 'triage', status: 'error', errorCode: (e as any)?.code, latencyMs: Date.now() - t0 }).catch(() => {});
    throw new AppError(503, 'AI_UNAVAILABLE', 'Suggestions are temporarily unavailable. You can fill the form manually.');
  }
}));

// MCP-compatible adapter (JSON-RPC 2.0: tools/list, tools/call). Read-only tools only; write tools must go through an approved agent run.
aiRoutes.post('/mcp', limiter, validate(z.object({ jsonrpc: z.literal('2.0'), id: z.union([z.string(), z.number()]), method: z.enum(['tools/list', 'tools/call']), params: z.object({ name: z.string().max(60), arguments: z.record(z.string(), z.unknown()).optional() }).optional() })), asyncH(async (req, res) => {
  assertEnabled(); const m = body<{ id: string | number; method: string; params?: { name: string; arguments?: Record<string, unknown> } }>(req);
  const rpcErr = (code: number, message: string): void => { res.json({ jsonrpc: '2.0', id: m.id, error: { code, message } }); };
  if (m.method === 'tools/list') { res.json({ jsonrpc: '2.0', id: m.id, result: { tools: toolCatalog().filter((t) => t.access === 'read').map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })) } }); return; }
  const tool = m.params && getTool(m.params.name);
  if (!tool) { aiToolCalls.inc({ tool: 'unknown', outcome: 'blocked' }); return rpcErr(-32601, 'Unknown tool'); }
  if (tool.access === 'write') { aiToolCalls.inc({ tool: tool.name, outcome: 'blocked' }); return rpcErr(-32001, 'Write tools require human approval: start an agent run instead'); }
  if (!mayUse(req.member!.role, tool)) return rpcErr(-32002, 'Not permitted for your role');
  const args = tool.schema.safeParse(m.params!.arguments ?? {}); if (!args.success) return rpcErr(-32602, 'Invalid arguments');
  if ('projectId' in args.data && !(await (await import('../../db/pool')).pool.query('SELECT 1 FROM projects WHERE org_id=$1 AND id=$2', [req.member!.orgId, args.data.projectId])).rowCount) return rpcErr(-32602, 'Project not found');
  const result = await tool.run({ orgId: req.member!.orgId, userId: u(req).userId, role: u(req).role, requestId: req.id }, args.data);
  aiToolCalls.inc({ tool: tool.name, outcome: 'ok' });
  res.json({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: JSON.stringify(result) }] } });
}));
