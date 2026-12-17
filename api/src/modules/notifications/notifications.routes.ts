import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../../db/pool';
import { notFound } from '../../lib/errors';
import { asyncH, query, validate } from '../../middleware/core';

const listSchema = z.object({ page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(20), unread: z.enum(['true', 'false']).optional() });
export const notificationRoutes = Router({ mergeParams: true });
// Always scoped to the caller: users only ever see their own notifications
notificationRoutes.get('/', validate(listSchema, 'query'), asyncH(async (req, res) => {
  const q = query<z.infer<typeof listSchema>>(req);
  const where = `org_id=$1 AND user_id=$2${q.unread === 'true' ? ' AND read_at IS NULL' : ''}`;
  const total = (await pool.query(`SELECT count(*)::int n FROM notifications WHERE ${where}`, [req.member!.orgId, req.auth!.userId])).rows[0].n;
  const rows = (await pool.query(`SELECT id,type,payload,read_at,created_at FROM notifications WHERE ${where} ORDER BY created_at DESC, id LIMIT $3 OFFSET $4`, [req.member!.orgId, req.auth!.userId, q.limit, (q.page - 1) * q.limit])).rows;
  res.json({ data: rows, meta: { page: q.page, limit: q.limit, total } });
}));
notificationRoutes.post('/:id/read', asyncH(async (req, res) => {
  const id = z.string().uuid().safeParse(req.params.id);
  const r = id.success ? await pool.query('UPDATE notifications SET read_at=COALESCE(read_at, now()) WHERE id=$1 AND org_id=$2 AND user_id=$3 RETURNING id', [id.data, req.member!.orgId, req.auth!.userId]) : { rowCount: 0 };
  if (!r.rowCount) throw notFound('Notification');
  res.status(204).end();
}));
