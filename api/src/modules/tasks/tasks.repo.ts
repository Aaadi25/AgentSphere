import { onCommit, type Db } from '../../db/pool';
import { enqueueNotification } from '../../queue/queues';
import { publishOrgEvent } from '../../realtime/bus';
export const tasksRepo = {
  async insert(db: Db, orgId: string, v: any) {
    return (await db.query(`INSERT INTO tasks(org_id,project_id,milestone_id,parent_task_id,title,description,priority,assignee_id,due_date,created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
      [orgId, v.projectId, v.milestoneId ?? null, v.parentTaskId ?? null, v.title, v.description ?? '', v.priority ?? 'medium', v.assigneeId ?? null, v.dueDate ?? null, v.createdBy])).rows[0];
  },
  async get(db: Db, orgId: string, id: string) { return (await db.query('SELECT * FROM tasks WHERE org_id=$1 AND id=$2', [orgId, id])).rows[0]; },
  /** Compare-and-set. Returns undefined when the version no longer matches (=> caller reports 409). */
  async updateIfVersion(db: Db, orgId: string, id: string, version: number, set: Record<string, unknown>) {
    const cols = Object.keys(set); const params: unknown[] = [id, orgId, version];
    const sets = cols.map((c) => { params.push(set[c]); return `${c}=$${params.length}`; });
    if (set.status !== undefined) sets.push(`completed_at = CASE WHEN $${params.length + 1}::task_status = 'done' THEN now() ELSE NULL END`), params.push(set.status);
    return (await db.query(`UPDATE tasks SET ${sets.join(', ')}, version=version+1, updated_at=now() WHERE id=$1 AND org_id=$2 AND version=$3 RETURNING *`, params)).rows[0];
  },
  async list(db: Db, orgId: string, f: { projectId?: string; status?: string; assigneeId?: string; q?: string }, limit: number, offset: number) {
    const params: unknown[] = [orgId]; const w = ['org_id=$1'];
    const add = (sql: string, v: unknown) => { params.push(v); w.push(sql.replace('?', `$${params.length}`)); };
    if (f.projectId) add('project_id=?', f.projectId);
    if (f.status) add('status=?', f.status);
    if (f.assigneeId) add('assignee_id=?', f.assigneeId);
    if (f.q) add(`title ILIKE '%' || ? || '%'`, f.q.replace(/[%_\\]/g, '\\$&'));
    const where = w.join(' AND ');
    const total = (await db.query(`SELECT count(*)::int n FROM tasks WHERE ${where}`, params)).rows[0].n;
    const rows = (await db.query(`SELECT * FROM tasks WHERE ${where} ORDER BY created_at DESC, id LIMIT $${params.length + 1} OFFSET $${params.length + 2}`, [...params, limit, offset])).rows;
    return { rows, total };
  },
  async addActivity(db: Db, e: { orgId: string; projectId: string; taskId: string; actorId: string; type: string; version: number | null; changes: unknown; requestId?: string }) {
    await db.query(`INSERT INTO activity_events(org_id,project_id,task_id,actor_id,type,task_version,changes,request_id) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [e.orgId, e.projectId, e.taskId, e.actorId, e.type, e.version, JSON.stringify(e.changes), e.requestId ?? null]);
  },
  /** Idempotent: the (user_id, dedupe_key) unique constraint makes retries harmless. Returns true if newly created. */
  async notifyOnce(db: Db, n: { orgId: string; userId: string; type: string; dedupeKey: string; payload: unknown }) {
    const r = await db.query(`INSERT INTO notifications(org_id,user_id,type,dedupe_key,payload) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (user_id,dedupe_key) DO NOTHING RETURNING id`,
      [n.orgId, n.userId, n.type, n.dedupeKey, JSON.stringify(n.payload)]);
    if (r.rowCount !== 1) return false;
    const id = r.rows[0].id as string;
    onCommit(db, () => enqueueNotification(id));
    onCommit(db, () => publishOrgEvent(n.orgId, { type: 'notification.created', userId: n.userId, notificationId: id, notificationType: n.type }));
    return true;
  },
  async activity(db: Db, orgId: string, taskId: string, limit: number, offset: number) {
    return (await db.query('SELECT * FROM activity_events WHERE org_id=$1 AND task_id=$2 ORDER BY id LIMIT $3 OFFSET $4', [orgId, taskId, limit, offset])).rows;
  },
  async addComment(db: Db, orgId: string, taskId: string, authorId: string, text: string) {
    return (await db.query('INSERT INTO comments(org_id,task_id,author_id,body) VALUES ($1,$2,$3,$4) RETURNING *', [orgId, taskId, authorId, text])).rows[0];
  },
  async comments(db: Db, orgId: string, taskId: string) {
    return (await db.query('SELECT * FROM comments WHERE org_id=$1 AND task_id=$2 ORDER BY created_at, id', [orgId, taskId])).rows;
  },
};
