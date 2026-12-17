import { z } from 'zod';
import { pool } from '../../db/pool';
import { AppError, notFound } from '../../lib/errors';
const uuid = z.string().uuid();
export const milestoneSchema = z.object({ name: z.string().trim().min(1).max(160), dueDate: z.string().date().optional() });
export const milestoneService = {
  async create(orgId: string, projectId: string, v: z.infer<typeof milestoneSchema>) {
    if (!uuid.safeParse(projectId).success) throw notFound('Project');
    try { return (await pool.query('INSERT INTO milestones(org_id,project_id,name,due_date) VALUES ($1,$2,$3,$4) RETURNING *', [orgId, projectId, v.name, v.dueDate ?? null])).rows[0]; }
    catch (e: any) { if (e.code === '23503') throw notFound('Project'); throw e; }
  },
  async list(orgId: string, projectId: string) {
    if (!uuid.safeParse(projectId).success) throw notFound('Project');
    return (await pool.query(`SELECT m.*, (SELECT count(*)::int FROM tasks t WHERE t.org_id=m.org_id AND t.milestone_id=m.id) AS task_count,
      (SELECT count(*)::int FROM tasks t WHERE t.org_id=m.org_id AND t.milestone_id=m.id AND t.status='done') AS done_count
      FROM milestones m WHERE m.org_id=$1 AND m.project_id=$2 ORDER BY m.due_date NULLS LAST, m.created_at`, [orgId, projectId])).rows;
  },
  async complete(orgId: string, id: string) {
    if (!uuid.safeParse(id).success) throw notFound('Milestone');
    const open = (await pool.query(`SELECT count(*)::int n FROM tasks WHERE org_id=$1 AND milestone_id=$2 AND status NOT IN ('done','cancelled')`, [orgId, id])).rows[0].n;
    if (open > 0) throw new AppError(422, 'OPEN_TASKS', `${open} task(s) in this milestone are not finished`);
    const r = await pool.query('UPDATE milestones SET completed_at=COALESCE(completed_at, now()) WHERE org_id=$1 AND id=$2 RETURNING *', [orgId, id]);
    if (!r.rowCount) throw notFound('Milestone');
    return r.rows[0];
  },
};
