import { z } from 'zod';
import { pool } from '../../db/pool';
import { AppError, conflict, notFound } from '../../lib/errors';
const uuid = z.string().uuid();
export const teamSchema = z.object({ name: z.string().trim().min(1).max(120) });
export const teamMemberSchema = z.object({ userId: uuid });

export const teamsService = {
  async members(orgId: string) {
    return (await pool.query(`SELECT u.id, u.name, u.email, m.role FROM memberships m JOIN users u ON u.id = m.user_id WHERE m.org_id=$1 AND u.is_active ORDER BY u.name LIMIT 500`, [orgId])).rows;
  },
  async create(orgId: string, name: string) {
    try { return (await pool.query('INSERT INTO teams(org_id,name) VALUES ($1,$2) RETURNING *', [orgId, name])).rows[0]; }
    catch (e: any) { if (e.code === '23505') throw conflict('TEAM_NAME_TAKEN', 'A team with this name already exists'); throw e; }
  },
  async list(orgId: string) {
    return (await pool.query(`SELECT t.*, (SELECT count(*)::int FROM team_members tm WHERE tm.team_id=t.id AND tm.org_id=t.org_id) AS member_count FROM teams t WHERE t.org_id=$1 ORDER BY t.name`, [orgId])).rows;
  },
  async addMember(orgId: string, teamId: string, userId: string) {
    if (!uuid.safeParse(teamId).success) throw notFound('Team');
    try {
      await pool.query('INSERT INTO team_members(org_id,team_id,user_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [orgId, teamId, userId]);
    } catch (e: any) {
      if (e.code === '23503') throw new AppError(422, 'INVALID_REFERENCE', 'Team not found, or user is not a member of this organization');
      throw e;
    }
  },
  async removeMember(orgId: string, teamId: string, userId: string) {
    if (!uuid.safeParse(teamId).success || !uuid.safeParse(userId).success) throw notFound('Team member');
    const r = await pool.query('DELETE FROM team_members WHERE org_id=$1 AND team_id=$2 AND user_id=$3', [orgId, teamId, userId]);
    if (!r.rowCount) throw notFound('Team member');
  },
};
