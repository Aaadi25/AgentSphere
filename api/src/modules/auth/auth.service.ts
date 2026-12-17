import argon2 from 'argon2';
import jwt from 'jsonwebtoken';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { config } from '../../config';
import { pool, tx } from '../../db/pool';
import { AppError, conflict, unauthorized } from '../../lib/errors';
import { authRepo } from './auth.repo';

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
// real argon2 hash computed once, so unknown-email logins cost the same as real ones (timing equalisation)
const DUMMY_HASH = argon2.hash('dummy-password-for-timing', { type: argon2.argon2id });

function signAccess(userId: string, sessionId: string, isAdmin: boolean) {
  return jwt.sign({ sid: sessionId, adm: isAdmin }, config.JWT_ACCESS_SECRET, { algorithm: 'HS256', subject: userId, expiresIn: config.ACCESS_TOKEN_TTL_SECONDS });
}
async function issueTokens(db: any, user: { id: string; is_platform_admin: boolean }, familyId = randomUUID()) {
  const refreshToken = randomBytes(32).toString('base64url');
  await authRepo.insertRefresh(db, { userId: user.id, familyId, hash: sha256(refreshToken), expires: new Date(Date.now() + config.REFRESH_TOKEN_TTL_DAYS * 86400_000) });
  return { accessToken: signAccess(user.id, familyId, user.is_platform_admin), refreshToken, expiresIn: config.ACCESS_TOKEN_TTL_SECONDS };
}
const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'org';

export const authService = {
  async signup(v: { email: string; password: string; name: string; orgName: string }) {
    const hash = await argon2.hash(v.password, { type: argon2.argon2id });
    try {
      return await tx(async (c) => {
        const user = await authRepo.createUser(c, { email: v.email, name: v.name, hash });
        const org = await authRepo.createOrg(c, { name: v.orgName, slug: `${slugify(v.orgName)}-${randomBytes(3).toString('hex')}` });
        await authRepo.addMember(c, org.id, user.id, 'owner');
        await c.query(`INSERT INTO audit_logs(org_id,actor_id,action,resource_type,resource_id) VALUES ($1,$2,'org.create','organization',$3)`, [org.id, user.id, String(org.id)]);
        const tokens = await issueTokens(c, { id: user.id, is_platform_admin: false });
        return { user, organization: org, ...tokens };
      });
    } catch (e: any) {
      if (e.code === '23505' && String(e.constraint).includes('users_email')) throw conflict('EMAIL_TAKEN', 'An account with this email already exists');
      throw e;
    }
  },

  async login(email: string, password: string, meta: { requestId: string; ip?: string }) {
    const user = await authRepo.findUserByEmail(pool, email);
    const ok = await argon2.verify(user?.password_hash ?? (await DUMMY_HASH), password).catch(() => false);
    if (!user || !ok || !user.is_active) {
      await pool.query(`INSERT INTO audit_logs(actor_id,action,outcome,request_id,ip) VALUES ($1,'auth.login','failure',$2,$3)`, [user?.id ?? null, meta.requestId, meta.ip]).catch(() => {});
      throw unauthorized('Invalid email or password'); // identical for unknown email / wrong password
    }
    const tokens = await issueTokens(pool, user);
    return { user: { id: user.id, email: user.email, name: user.name }, memberships: await authRepo.listMemberships(pool, user.id), ...tokens };
  },

  /** Rotation + reuse detection. Everything is inside one transaction guarded by a row lock. */
  async refresh(presented: string) {
    let reuse = false;
    const result = await tx(async (c) => {
      const row = await authRepo.lockRefresh(c, sha256(presented));
      if (!row) throw unauthorized('Invalid refresh token');
      if (row.revoked_at) { reuse = true; await authRepo.revokeFamily(c, row.family_id); return null; }
      if (new Date(row.expires_at) < new Date()) throw unauthorized('Refresh token expired');
      const user = await authRepo.getUser(c, row.user_id);
      if (!user?.is_active) throw unauthorized('Account disabled');
      await authRepo.revokeToken(c, row.id);
      return issueTokens(c, user, row.family_id);
    });
    if (reuse || !result) throw new AppError(401, 'TOKEN_REUSE_DETECTED', 'Refresh token was already used; all sessions in this family were revoked');
    return result;
  },

  async logout(presented: string) {
    await tx(async (c) => {
      const row = await authRepo.lockRefresh(c, sha256(presented));
      if (row) await authRepo.revokeFamily(c, row.family_id);
    });
  },
  me: async (userId: string) => {
    const u = (await pool.query('SELECT id,email,name,is_platform_admin FROM users WHERE id=$1', [userId])).rows[0];
    return { user: { id: u.id, email: u.email, name: u.name }, isPlatformAdmin: u.is_platform_admin as boolean, memberships: await authRepo.listMemberships(pool, userId) };
  },
};
