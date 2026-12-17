import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../../db/pool';
import { asyncH, query, requirePermission, validate } from '../../middleware/core';

const schema = z.object({ page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(50), action: z.string().max(100).optional(), outcome: z.enum(['success', 'denied', 'failure']).optional() });
export const auditRoutes = Router({ mergeParams: true });
auditRoutes.get('/', requirePermission('audit:read'), validate(schema, 'query'), asyncH(async (req, res) => {
  const q = query<z.infer<typeof schema>>(req); const p: unknown[] = [req.member!.orgId]; const w = ['org_id=$1'];
  if (q.action) { p.push(q.action); w.push(`action=$${p.length}`); }
  if (q.outcome) { p.push(q.outcome); w.push(`outcome=$${p.length}`); }
  const where = w.join(' AND ');
  const total = (await pool.query(`SELECT count(*)::int n FROM audit_logs WHERE ${where}`, p)).rows[0].n;
  const rows = (await pool.query(`SELECT id,actor_id,action,resource_type,resource_id,outcome,request_id,created_at FROM audit_logs WHERE ${where} ORDER BY id DESC LIMIT $${p.length + 1} OFFSET $${p.length + 2}`, [...p, q.limit, (q.page - 1) * q.limit])).rows;
  res.json({ data: rows, meta: { page: q.page, limit: q.limit, total } });
}));
