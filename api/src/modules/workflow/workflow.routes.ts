import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../../db/pool';
import { AppError, notFound } from '../../lib/errors';
import { asyncH, body, requirePermission, validate } from '../../middleware/core';

const uuid = z.string().uuid();
const PRIORITY = z.enum(['low', 'medium', 'high', 'urgent']);
const ruleSchema = z.object({
  projectId: uuid, name: z.string().trim().min(1).max(120),
  trigger: z.enum(['task.created', 'task.status_changed', 'task.assigned']),
  conditions: z.object({ toStatus: z.enum(['todo', 'in_progress', 'in_review', 'blocked', 'done', 'cancelled']).optional(), priority: PRIORITY.optional() }).strict().default({}),
  actions: z.array(z.discriminatedUnion('type', [z.object({ type: z.literal('notify'), userId: uuid }), z.object({ type: z.literal('set_priority'), priority: PRIORITY })])).min(1).max(5),
  enabled: z.boolean().default(true),
});
const patchSchema = z.object({ enabled: z.boolean() });
const MAX_RULES_PER_PROJECT = 50;

export const workflowRoutes = Router({ mergeParams: true });
workflowRoutes.get('/', requirePermission('project:read'), asyncH(async (req, res) => {
  res.json({ data: (await pool.query('SELECT id,project_id,name,trigger_event AS trigger,conditions,actions,enabled,created_at FROM workflow_rules WHERE org_id=$1 ORDER BY created_at DESC LIMIT 200', [req.member!.orgId])).rows });
}));
workflowRoutes.post('/', requirePermission('project:write'), validate(ruleSchema), asyncH(async (req, res) => {
  const v = body<z.infer<typeof ruleSchema>>(req); const orgId = req.member!.orgId;
  const project = await pool.query('SELECT 1 FROM projects WHERE org_id=$1 AND id=$2', [orgId, v.projectId]);
  if (!project.rowCount) throw notFound('Project');
  for (const a of v.actions) if (a.type === 'notify') { // a rule may only target members of THIS org
    if (!(await pool.query('SELECT 1 FROM memberships WHERE org_id=$1 AND user_id=$2', [orgId, a.userId])).rowCount) throw new AppError(422, 'INVALID_REFERENCE', 'Notify target is not a member of this organization');
  }
  const count = (await pool.query('SELECT count(*)::int n FROM workflow_rules WHERE org_id=$1 AND project_id=$2', [orgId, v.projectId])).rows[0].n;
  if (count >= MAX_RULES_PER_PROJECT) throw new AppError(422, 'RULE_LIMIT', `A project can have at most ${MAX_RULES_PER_PROJECT} rules`);
  const r = await pool.query(`INSERT INTO workflow_rules(org_id,project_id,name,trigger_event,conditions,actions,enabled,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id,project_id,name,trigger_event AS trigger,conditions,actions,enabled`,
    [orgId, v.projectId, v.name, v.trigger, JSON.stringify(v.conditions), JSON.stringify(v.actions), v.enabled, req.auth!.userId]);
  res.status(201).json({ data: r.rows[0] });
}));
workflowRoutes.patch('/:id', requirePermission('project:write'), validate(patchSchema), asyncH(async (req, res) => {
  const id = uuid.safeParse(req.params.id);
  const r = id.success ? await pool.query('UPDATE workflow_rules SET enabled=$3 WHERE org_id=$1 AND id=$2 RETURNING id,enabled', [req.member!.orgId, id.data, body<{ enabled: boolean }>(req).enabled]) : { rowCount: 0, rows: [] };
  if (!r.rowCount) throw notFound('Rule');
  res.json({ data: r.rows[0] });
}));
workflowRoutes.delete('/:id', requirePermission('project:write'), asyncH(async (req, res) => {
  const id = uuid.safeParse(req.params.id);
  const r = id.success ? await pool.query('DELETE FROM workflow_rules WHERE org_id=$1 AND id=$2', [req.member!.orgId, id.data]) : { rowCount: 0 };
  if (!r.rowCount) throw notFound('Rule');
  res.status(204).end();
}));
