import pg from 'pg';
import { config } from '../config';
// return int8 (bigserial) as number: ids stay far below 2^53
pg.types.setTypeParser(20, (v) => Number(v));
export const pool = new pg.Pool({ connectionString: config.DATABASE_URL, max: 10, connectionTimeoutMillis: 15_000, statement_timeout: 10_000, idle_in_transaction_session_timeout: 15_000 });
export type Db = pg.Pool | pg.PoolClient;
type AfterCommit = () => Promise<void> | void;
const AFTER = Symbol('afterCommit');
/** Run side effects (queue jobs, realtime events) only once the transaction has really committed. */
export function onCommit(db: Db, fn: AfterCommit) {
  const list = (db as any)[AFTER] as AfterCommit[] | undefined;
  if (list) list.push(fn); else void Promise.resolve().then(fn).catch(() => {}); // not in a transaction: run now
}
export async function tx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  const hooks: AfterCommit[] = []; (c as any)[AFTER] = hooks;
  let result: T;
  try { await c.query('BEGIN'); result = await fn(c); await c.query('COMMIT'); }
  catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; }
  finally { (c as any)[AFTER] = undefined; c.release(); }
  for (const h of hooks) { try { await h(); } catch { /* side effects are best-effort; a sweeper job recovers missed notifications */ } }
  return result;
}
