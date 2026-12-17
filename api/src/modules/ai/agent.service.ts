// Bounded agent workflow as an explicit state machine (LangGraph-equivalent in TypeScript, persisted checkpoints):
//   plan -> validate -> [await_approval] -> execute -> done            (any node can end in failed / escalated / rejected)
// The model only PROPOSES. Validation, permissions, approval and execution are ordinary server code.
import { z } from 'zod';
import { config } from '../../config';
import { pool, tx } from '../../db/pool';
import { can, type Role } from '../../domain/rbac';
import { AppError, notFound } from '../../lib/errors';
import { aiToolCalls } from '../../lib/metrics';
import { assertEnabled, checkBudget, logRequest } from './ask.service';
import { getPrompt } from './prompts';
import { getProvider, ProviderError } from './provider';
import { getTool, mayUse } from './tools';

export const MAX_STEPS = 5;
export const createRunSchema = z.object({ goal: z.string().trim().min(3).max(1000), projectId: z.string().uuid() }).strict();
const planSchema = z.object({ steps: z.array(z.object({ tool: z.string().max(60), args: z.record(z.string(), z.unknown()) })).max(MAX_STEPS) });
type U = { userId: string; role: Role; requestId?: string };
type Step = { tool: string; args: Record<string, unknown> };

const audit = (orgId: string, u: U, action: string, runId: string, metadata: object, outcome = 'success') =>
  pool.query(`INSERT INTO audit_logs(org_id,actor_id,action,resource_type,resource_id,outcome,request_id,metadata) VALUES ($1,$2,$3,'ai_agent_run',$4,$5,$6,$7)`, [orgId, u.userId, action, runId, outcome, u.requestId ?? null, metadata]);
const setState = (runId: string, status: string, node: string, extra: { error?: string; plan?: Step[] } = {}) =>
  pool.query('UPDATE ai_agent_runs SET status=$2, node=$3, error=COALESCE($4,error), plan=COALESCE($5::jsonb,plan), updated_at=now() WHERE id=$1', [runId, status, node, extra.error ?? null, extra.plan ? JSON.stringify(extra.plan) : null]);

export async function createRun(orgId: string, u: U, input: z.infer<typeof createRunSchema>) {
  assertEnabled(); await checkBudget(orgId);
  if (!(await pool.query('SELECT 1 FROM projects WHERE org_id=$1 AND id=$2', [orgId, input.projectId])).rowCount) throw notFound('Project');
  const prompt = getPrompt('plan', config.AI_PROMPT_PLAN_VERSION); const t0 = Date.now();
  const runId = (await pool.query(`INSERT INTO ai_agent_runs(org_id,user_id,project_id,goal,status,node,prompt_version) VALUES ($1,$2,$3,$4,'executing','plan',$5) RETURNING id`, [orgId, u.userId, input.projectId, input.goal, prompt.version])).rows[0].id as string;

  // node: plan
  let steps: Step[];
  try {
    const r = await getProvider().chat([{ role: 'system', content: prompt.system }, { role: 'user', content: `<project_id>${input.projectId}</project_id>\n<goal>${input.goal}</goal>` }], {});
    steps = planSchema.parse(JSON.parse(r.text)).steps;
    await logRequest({ orgId, userId: u.userId, requestId: u.requestId, kind: 'agent_plan', promptVersion: prompt.version, status: 'ok', latencyMs: Date.now() - t0, tokensIn: r.tokensIn, tokensOut: r.tokensOut });
  } catch (e) {
    const unavailable = e instanceof ProviderError; const code = unavailable ? 'AI_UNAVAILABLE' : 'AI_BAD_OUTPUT';
    await setState(runId, 'failed', 'plan', { error: code });
    await logRequest({ orgId, userId: u.userId, requestId: u.requestId, kind: 'agent_plan', promptVersion: prompt.version, status: 'error', errorCode: code, latencyMs: Date.now() - t0 }).catch(() => {});
    throw new AppError(unavailable ? 503 : 502, code, unavailable ? 'The AI assistant is temporarily unavailable. You can keep working normally.' : 'The AI service returned an unusable plan.');
  }

  // node: validate (allowlist, argument schema, same-project binding, per-step permission)
  for (const s of steps) {
    const tool = getTool(s.tool);
    let problem: string | null = null;
    if (!tool) problem = `Unknown or disallowed tool "${s.tool.slice(0, 40)}"`;
    else if (!mayUse(u.role, tool)) problem = `Your role may not use ${tool.name}`;
    else { const p = tool.schema.safeParse(s.args); if (!p.success) problem = `Invalid arguments for ${tool.name}`; else if ('projectId' in p.data && p.data.projectId !== input.projectId) problem = `${tool.name} may only target the selected project`; else s.args = p.data; }
    if (problem) {
      aiToolCalls.inc({ tool: tool?.name ?? 'unknown', outcome: 'blocked' });
      await setState(runId, 'escalated', 'validate', { error: problem, plan: steps });
      await audit(orgId, u, 'ai.agent.blocked', runId, { reason: problem, proposed: steps.map((x) => x.tool) }, 'denied');
      return getRun(orgId, u, runId);
    }
  }
  if (!steps.length) { await setState(runId, 'failed', 'validate', { error: 'EMPTY_PLAN' }); return getRun(orgId, u, runId); }
  await setState(runId, 'executing', 'validate', { plan: steps });
  await audit(orgId, u, 'ai.agent.proposed', runId, { proposed: steps });

  // human-in-the-loop gate: any write step waits for explicit approval
  if (steps.some((s) => getTool(s.tool)!.access === 'write')) { await setState(runId, 'awaiting_approval', 'await_approval'); return getRun(orgId, u, runId); }
  await execute(orgId, u, runId, steps);
  return getRun(orgId, u, runId);
}

async function execute(orgId: string, u: U, runId: string, steps: Step[]) {
  await setState(runId, 'executing', 'execute');
  try {
    for (const [i, s] of steps.entries()) {
      const tool = getTool(s.tool)!;
      await tx(async (c) => {
        // claim the step; the PK means a retry / double approval can never run it twice. Claim and write commit together.
        const claimed = await c.query('INSERT INTO ai_agent_steps(run_id,step_index,tool,args) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING RETURNING step_index', [runId, i, s.tool, s.args]);
        if (!claimed.rowCount) return;
        const result = await tool.run({ orgId, userId: u.userId, role: u.role, requestId: u.requestId, db: c }, s.args);
        if (JSON.stringify(result).length > 20_000) throw new Error('tool output too large');     // validate tool output before it goes anywhere
        await c.query('UPDATE ai_agent_steps SET result=$3 WHERE run_id=$1 AND step_index=$2', [runId, i, JSON.stringify(result)]);
        aiToolCalls.inc({ tool: tool.name, outcome: 'ok' });
      });
    }
    await setState(runId, 'completed', 'done');
  } catch (e: any) {
    await setState(runId, 'failed', 'execute', { error: 'STEP_FAILED' });
    await audit(orgId, u, 'ai.agent.failed', runId, { message: String(e?.message ?? e).slice(0, 200) }, 'failure');
  }
}

async function loadRun(orgId: string, u: U, runId: string) {
  const r = z.string().uuid().safeParse(runId).success ? (await pool.query('SELECT * FROM ai_agent_runs WHERE org_id=$1 AND id=$2', [orgId, runId])).rows[0] : null;
  if (!r || (r.user_id !== u.userId && !can(u.role, 'project:write'))) throw notFound('Agent run');
  return r;
}
export async function getRun(orgId: string, u: U, runId: string) {
  const r = await loadRun(orgId, u, runId);
  const steps = (await pool.query('SELECT step_index, tool, result FROM ai_agent_steps WHERE run_id=$1 ORDER BY step_index', [runId])).rows;
  return { id: r.id, goal: r.goal, projectId: r.project_id, status: r.status, node: r.node, plan: r.plan, steps, error: r.error, approvedBy: r.approved_by, promptVersion: r.prompt_version, createdAt: r.created_at };
}

export async function approveRun(orgId: string, u: U, runId: string) {
  assertEnabled();
  const r = await loadRun(orgId, u, runId);
  if (r.status === 'completed') return getRun(orgId, u, runId);                     // retry-safe: already done, nothing re-executed
  if (!['awaiting_approval', 'executing'].includes(r.status)) throw new AppError(409, 'INVALID_STATE', `Run is ${r.status} and cannot be approved`);
  const plan = r.plan as Step[];
  for (const s of plan) { const t = getTool(s.tool); if (!t || !mayUse(u.role, t)) throw new AppError(403, 'FORBIDDEN', 'You do not have permission for every step of this plan'); } // approver's own permissions
  const claimed = await pool.query(`UPDATE ai_agent_runs SET status='executing', node='execute', approved_by=$3, approved_at=COALESCE(approved_at, now()), updated_at=now() WHERE org_id=$1 AND id=$2 AND status IN ('awaiting_approval','executing') RETURNING id`, [orgId, runId, u.userId]);
  if (!claimed.rowCount) throw new AppError(409, 'INVALID_STATE', 'Run can no longer be approved');
  await audit(orgId, u, 'ai.agent.approved', runId, { approvedSteps: plan.map((s) => s.tool) });
  await execute(orgId, u, runId, plan);                                              // resume-safe: already-claimed steps are skipped
  return getRun(orgId, u, runId);
}
export async function rejectRun(orgId: string, u: U, runId: string) {
  await loadRun(orgId, u, runId);
  const r = await pool.query(`UPDATE ai_agent_runs SET status='rejected', node='done', updated_at=now() WHERE org_id=$1 AND id=$2 AND status='awaiting_approval' RETURNING id`, [orgId, runId]);
  if (!r.rowCount) throw new AppError(409, 'INVALID_STATE', 'Only runs awaiting approval can be rejected');
  await audit(orgId, u, 'ai.agent.rejected', runId, {});
  return getRun(orgId, u, runId);
}
