import { pool } from '../db/pool';
// Usage: npm run create-admin -- someone@example.com   (user must already exist; there is no public way to become admin)
const email = process.argv[2]?.trim().toLowerCase();
if (!email) { console.error('usage: npm run create-admin -- <email>'); process.exit(2); }
const r = await pool.query('UPDATE users SET is_platform_admin=true WHERE email=$1 RETURNING id', [email]);
console.log(r.rowCount ? `promoted ${email} to platform admin` : `no user with email ${email}`);
await pool.end();
process.exit(r.rowCount ? 0 : 1);
