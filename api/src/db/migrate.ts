import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
import { pool } from './pool';
export async function migrate(dir = path.resolve(__dirname_(), '../../migrations')) {
  await pool.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) {
    const c = await pool.connect();
    try {
      await c.query('SELECT pg_advisory_lock(727274)'); // one migrator at a time
      const done = await c.query('SELECT 1 FROM schema_migrations WHERE name=$1', [f]);
      if (done.rowCount) continue;
      await c.query('BEGIN');
      await c.query(fs.readFileSync(path.join(dir, f), 'utf8'));
      await c.query('INSERT INTO schema_migrations(name) VALUES ($1)', [f]);
      await c.query('COMMIT');
      console.log('applied', f);
    } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; }
    finally { await c.query('SELECT pg_advisory_unlock(727274)').catch(() => {}); c.release(); }
  }
}
function __dirname_() { return path.dirname(fileURLToPath(import.meta.url)); }
if (process.argv[1] && process.argv[1].endsWith('migrate.ts')) migrate().then(() => pool.end()).catch((e) => { console.error(e); process.exit(1); });
