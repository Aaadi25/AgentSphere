import type { Db } from '../../db/pool';
export const authRepo = {
  async findUserByEmail(db: Db, email: string) {
    return (await db.query('SELECT id,email,name,password_hash,is_platform_admin,is_active FROM users WHERE email=$1', [email])).rows[0];
  },
  async createUser(db: Db, v: { email: string; name: string; hash: string }) {
    return (await db.query('INSERT INTO users(email,name,password_hash) VALUES ($1,$2,$3) RETURNING id,email,name', [v.email, v.name, v.hash])).rows[0];
  },
  async createOrg(db: Db, v: { name: string; slug: string }) {
    return (await db.query('INSERT INTO organizations(name,slug) VALUES ($1,$2) RETURNING id,name,slug', [v.name, v.slug])).rows[0];
  },
  async addMember(db: Db, orgId: string, userId: string, role: string) {
    await db.query('INSERT INTO memberships(org_id,user_id,role) VALUES ($1,$2,$3)', [orgId, userId, role]);
  },
  async insertRefresh(db: Db, v: { userId: string; familyId: string; hash: string; expires: Date }) {
    await db.query('INSERT INTO refresh_tokens(user_id,family_id,token_hash,expires_at) VALUES ($1,$2,$3,$4)', [v.userId, v.familyId, v.hash, v.expires]);
  },
  /** Row lock serialises concurrent refreshes of the same token. */
  async lockRefresh(db: Db, hash: string) {
    return (await db.query('SELECT id,user_id,family_id,expires_at,revoked_at FROM refresh_tokens WHERE token_hash=$1 FOR UPDATE', [hash])).rows[0];
  },
  async revokeToken(db: Db, id: string) { await db.query('UPDATE refresh_tokens SET revoked_at=now() WHERE id=$1 AND revoked_at IS NULL', [id]); },
  async revokeFamily(db: Db, familyId: string) { await db.query('UPDATE refresh_tokens SET revoked_at=now() WHERE family_id=$1 AND revoked_at IS NULL', [familyId]); },
  async getUser(db: Db, id: string) { return (await db.query('SELECT id,is_platform_admin,is_active FROM users WHERE id=$1', [id])).rows[0]; },
  async listMemberships(db: Db, userId: string) {
    return (await db.query('SELECT o.id AS org_id,o.name,o.slug,m.role FROM memberships m JOIN organizations o ON o.id=m.org_id WHERE m.user_id=$1 ORDER BY o.name', [userId])).rows;
  },
};
