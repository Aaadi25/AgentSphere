import type { Db } from '../../db/pool';
export const projectsRepo = {
  async create(db: Db, orgId: string, v: any) {
    return (await db.query(`INSERT INTO projects(org_id,key,name,description,manager_id,start_date,due_date,created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`, [orgId, v.key, v.name, v.description ?? '', v.managerId ?? null, v.startDate ?? null, v.dueDate ?? null, v.createdBy])).rows[0];
  },
  async list(db: Db, orgId: string, limit: number, offset: number, status?: string) {
    const params: any[] = [orgId]; let where = 'org_id=$1';
    if (status) { params.push(status); where += ` AND status=$${params.length}`; }
    const total = (await db.query(`SELECT count(*)::int AS n FROM projects WHERE ${where}`, params)).rows[0].n;
    const rows = (await db.query(`SELECT * FROM projects WHERE ${where} ORDER BY created_at DESC, id LIMIT $${params.length + 1} OFFSET $${params.length + 2}`, [...params, limit, offset])).rows;
    return { rows, total };
  },
  async get(db: Db, orgId: string, id: string) { return (await db.query('SELECT * FROM projects WHERE org_id=$1 AND id=$2', [orgId, id])).rows[0]; },
};
