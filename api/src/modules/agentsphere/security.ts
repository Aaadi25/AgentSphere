// Tenant secret encryption (AES-256-GCM), scoped API keys (sha256-hashed, shown once), audit helper, output guard.
import crypto from 'node:crypto';
import { config } from '../../config';
import { pool, type Db } from '../../db/pool';
import { redact, sanitizeOutput } from '../ai/text';

const KEY = crypto.createHash('sha256').update(config.SECRETS_ENCRYPTION_KEY ?? `derived:${config.JWT_ACCESS_SECRET}`).digest();
export function encryptSecret(plain: string) {
  const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  const ciphertext = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return { ciphertext, iv, tag: c.getAuthTag() };
}
export function decryptSecret(r: { ciphertext: Buffer; iv: Buffer; tag: Buffer }) {
  const d = crypto.createDecipheriv('aes-256-gcm', KEY, r.iv); d.setAuthTag(r.tag);
  return Buffer.concat([d.update(r.ciphertext), d.final()]).toString('utf8');
}
export async function orgSecretValues(db: Db, orgId: string): Promise<string[]> {
  const r = await db.query('SELECT ciphertext, iv, tag FROM tenant_secrets WHERE org_id=$1', [orgId]);
  return r.rows.map(decryptSecret);
}
export async function resolveSecret(db: Db, orgId: string, name: string): Promise<string | null> {
  const r = (await db.query('SELECT ciphertext, iv, tag FROM tenant_secrets WHERE org_id=$1 AND name=$2', [orgId, name])).rows[0];
  return r ? decryptSecret(r) : null;
}

export const API_KEY_SCOPES = ['executions:run', 'executions:read', 'knowledge:read'] as const;
export type ApiKeyScope = (typeof API_KEY_SCOPES)[number];
export const hashKey = (k: string) => crypto.createHash('sha256').update(k).digest('hex');
export function newApiKey() { const prefix = crypto.randomBytes(4).toString('hex'); return { prefix, key: `as_${prefix}_${crypto.randomBytes(24).toString('base64url')}` }; }

export const audit = (db: Db, e: { orgId: string | null; actorId?: string | null; action: string; type: string; id?: string | null; outcome?: 'success' | 'denied' | 'failure'; requestId?: string; metadata?: object }) =>
  db.query(`INSERT INTO audit_logs(org_id,actor_id,action,resource_type,resource_id,outcome,request_id,metadata) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [e.orgId, e.actorId ?? null, e.action, e.type, e.id ?? null, e.outcome ?? 'success', e.requestId ?? null, e.metadata ?? {}]);

/** Model output is untrusted: strip active content, redact secret-like strings AND every real tenant secret value. */
export function guardOutput(text: string, secrets: string[]): { text: string; redacted: boolean } {
  let out = sanitizeOutput(redact(text)); let redacted = out !== text.trim();
  for (const s of secrets) if (s.length >= 4 && out.includes(s)) { out = out.split(s).join('[secret]'); redacted = true; }
  return { text: out.slice(0, 4000), redacted };
}
export { pool };
