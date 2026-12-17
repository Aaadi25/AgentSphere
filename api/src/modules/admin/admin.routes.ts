import { Router } from 'express';
import { z } from 'zod';
import { pool, tx } from '../../db/pool';
import { forbidden, notFound } from '../../lib/errors';
import { asyncH, authenticate, body, query, validate } from '../../middleware/core';
import { replayFailedJob } from '../../queue/failed';

const page = z.object({ page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(20) });
export const adminRoutes = Router();
// Verified against the DB on every call (not just the JWT claim) so revoking admin rights is immediate.
adminRoutes.use(authenticate);
adminRoutes.use(async (req, _res, next) => {
  try { const r = await pool.query('SELECT is_platform_admin, is_active FROM users WHERE id=$1', [req.auth!.userId]); next(r.rows[0]?.is_platform_admin && r.rows[0]?.is_active ? undefined : forbidden('Platform administrator access required')); } catch (e) { next(e); }
});
// Platform admins manage the platform, NOT tenant content: only counts and metadata are exposed here.
adminRoutes.get('/overview', asyncH(async (_req, res) => {
  const q = async (t: string) => (await pool.query(`SELECT count(*)::int n FROM ${t}`)).rows[0].n;
  res.json({ data: { organizations: await q('organizations'), users: await q('users'), tasks: await q('tasks'), failedJobs: (await pool.query('SELECT count(*)::int n FROM failed_jobs WHERE replayed_at IS NULL')).rows[0].n } });
}));
adminRoutes.get('/organizations', validate(page, 'query'), asyncH(async (req, res) => {
  const q = query<z.infer<typeof page>>(req);
  const total = (await pool.query('SELECT count(*)::int n FROM organizations')).rows[0].n;
  const rows = (await pool.query(`SELECT o.id,o.name,o.slug,o.created_at,(SELECT count(*)::int FROM memberships m WHERE m.org_id=o.id) AS member_count FROM organizations o ORDER BY o.created_at DESC LIMIT $1 OFFSET $2`, [q.limit, (q.page - 1) * q.limit])).rows;
  res.json({ data: rows, meta: { page: q.page, limit: q.limit, total } });
}));
adminRoutes.patch('/users/:id/active', validate(z.object({ isActive: z.boolean() })), asyncH(async (req, res) => {
  const id = z.string().uuid().safeParse(req.params.id); if (!id.success) throw notFound('User');
  const { isActive } = body<{ isActive: boolean }>(req);
  await tx(async (c) => {
    const r = await c.query('UPDATE users SET is_active=$2 WHERE id=$1 AND is_platform_admin=false RETURNING id', [id.data, isActive]);
    if (!r.rowCount) throw notFound('User');
    if (!isActive) await c.query('UPDATE refresh_tokens SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [id.data]); // kill sessions
    await c.query(`INSERT INTO audit_logs(actor_id,action,resource_type,resource_id,request_id) VALUES ($1,$2,'user',$3,$4)`, [req.auth!.userId, isActive ? 'admin.user.enable' : 'admin.user.disable', id.data, req.id]);
  });
  res.status(204).end();
}));
adminRoutes.get('/failed-jobs', asyncH(async (_req, res) => { res.json({ data: (await pool.query('SELECT id,queue,job_id,name,error,attempts,failed_at,replayed_at FROM failed_jobs ORDER BY id DESC LIMIT 100')).rows }); }));
adminRoutes.post('/failed-jobs/:id/replay', asyncH(async (req, res) => {
  const id = Number(req.params.id); if (!Number.isInteger(id)) throw notFound('Failed job');
  await replayFailedJob(id);
  await pool.query(`INSERT INTO audit_logs(actor_id,action,resource_type,resource_id,request_id) VALUES ($1,'admin.job.replay','failed_job',$2,$3)`, [req.auth!.userId, String(id), req.id]);
  res.status(202).json({ data: { replayed: true } });
}));
