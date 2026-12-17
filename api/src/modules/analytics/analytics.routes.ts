import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../../db/pool';
import { asyncH, query, requirePermission, validate } from '../../middleware/core';
import { callAnalytics } from './analytics.client';

const REPORTS: Record<string, string> = { 'project-health': '/v1/analytics/project-health', workload: '/v1/analytics/workload', 'cycle-time': '/v1/analytics/cycle-time', delivery: '/v1/analytics/delivery' };
const schema = z.object({ projectId: z.string().uuid().optional() });
const MAX = 10_000;
const iso = (d: unknown) => (d instanceof Date ? d.toISOString() : null);

export const analyticsRoutes = Router({ mergeParams: true });
// The API owns the data: it reads ONE org's tasks and sends them to the stateless analytics service.
analyticsRoutes.get('/:report', requirePermission('project:read'), validate(schema, 'query'), asyncH(async (req, res) => {
  const path = REPORTS[String(req.params.report)];
  if (!path) { res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Unknown report', requestId: req.id } }); return; }
  const { projectId } = query<z.infer<typeof schema>>(req);
  const p: unknown[] = [req.member!.orgId]; let where = 'org_id=$1';
  if (projectId) { p.push(projectId); where += ' AND project_id=$2'; }
  const rows = (await pool.query(`SELECT id,project_id,assignee_id,status,created_at,completed_at,to_char(due_date,'YYYY-MM-DD') AS due_date FROM tasks WHERE ${where} ORDER BY created_at LIMIT ${MAX + 1}`, p)).rows;
  const truncated = rows.length > MAX; rows.length = Math.min(rows.length, MAX);
  const tasks = rows.map((r) => ({ task_id: r.id, project_id: r.project_id, assignee_id: r.assignee_id, status: r.status, created_at: iso(r.created_at), completed_at: iso(r.completed_at), due_date: r.due_date }));
  const data = await callAnalytics(path, { tasks }, req.id);
  res.json({ data, meta: { tasksAnalyzed: tasks.length, truncated } });
}));
