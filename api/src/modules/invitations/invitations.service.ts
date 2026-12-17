import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { pool, tx } from '../../db/pool';
import { AppError, conflict, notFound } from '../../lib/errors';

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
export const createInviteSchema = z.object({ email: z.string().trim().toLowerCase().email().max(254), role: z.enum(['ai_builder', 'operator', 'auditor', 'project_manager', 'member']) });
export const acceptSchema = z.object({ token: z.string().min(20).max(200) });

export const invitationsService = {
  /** The raw token is returned once (an email provider would send it, see A08); only its hash is stored. */
  async create(orgId: string, actorId: string, v: z.infer<typeof createInviteSchema>) {
    const token = randomBytes(32).toString('base64url');
    try {
      const r = await pool.query(`INSERT INTO invitations(org_id,email,role,token_hash,invited_by,expires_at)
        SELECT $1,$2,$3,$4,$5, now() + interval '7 days'
        WHERE NOT EXISTS (SELECT 1 FROM memberships m JOIN users u ON u.id=m.user_id WHERE m.org_id=$1 AND u.email=$2)
        RETURNING id,email,role,status,expires_at`, [orgId, v.email, v.role, sha256(token), actorId]);
      if (!r.rowCount) throw conflict('ALREADY_MEMBER', 'This person is already a member of the organization');
      await pool.query(`INSERT INTO audit_logs(org_id,actor_id,action,resource_type,resource_id) VALUES ($1,$2,'invitation.create','invitation',$3)`, [orgId, actorId, String(r.rows[0].id)]);
      return { ...r.rows[0], token };
    } catch (e: any) {
      if (e.code === '23505') throw conflict('INVITE_PENDING', 'A pending invitation already exists for this email');
      throw e;
    }
  },
  async list(orgId: string) { return (await pool.query(`SELECT id,email,role,status,expires_at,created_at FROM invitations WHERE org_id=$1 ORDER BY created_at DESC LIMIT 200`, [orgId])).rows; },
  async revoke(orgId: string, id: string) {
    const ok = z.string().uuid().safeParse(id).success;
    const r = ok ? await pool.query(`UPDATE invitations SET status='revoked' WHERE org_id=$1 AND id=$2 AND status='pending' RETURNING id`, [orgId, id]) : { rowCount: 0 };
    if (!r.rowCount) throw notFound('Pending invitation');
  },
  /** Row lock makes double-clicks / concurrent accepts safe: exactly one wins. */
  async accept(userId: string, token: string) {
    return tx(async (c) => {
      const inv = (await c.query('SELECT * FROM invitations WHERE token_hash=$1 FOR UPDATE', [sha256(token)])).rows[0];
      const user = (await c.query('SELECT email FROM users WHERE id=$1', [userId])).rows[0];
      if (!inv || inv.status !== 'pending' || !user || inv.email !== user.email) throw new AppError(400, 'INVALID_INVITATION', 'Invitation is invalid, expired or already used');
      if (new Date(inv.expires_at) < new Date()) { await c.query(`UPDATE invitations SET status='expired' WHERE id=$1`, [inv.id]); throw new AppError(400, 'INVALID_INVITATION', 'Invitation is invalid, expired or already used'); }
      await c.query('INSERT INTO memberships(org_id,user_id,role) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [inv.org_id, userId, inv.role]);
      await c.query(`UPDATE invitations SET status='accepted' WHERE id=$1`, [inv.id]);
      await c.query(`INSERT INTO audit_logs(org_id,actor_id,action,resource_type,resource_id) VALUES ($1,$2,'invitation.accept','invitation',$3)`, [inv.org_id, userId, String(inv.id)]);
      return { orgId: inv.org_id, role: inv.role };
    });
  },
};
