import { Redis } from 'ioredis';
import { config } from '../config';
import { logger } from '../lib/logger';

export interface OrgEvent { type: string; userId?: string; [k: string]: unknown }
const channel = (orgId: string) => `ws-org-${orgId}`;

// Producer: fail fast when Redis is down (no offline queue), so an outage never blocks a request.
let pub: Redis | undefined;
function publisher() {
  pub ??= new Redis(config.REDIS_URL, { enableOfflineQueue: false, maxRetriesPerRequest: 1, lazyConnect: false });
  pub.on('error', () => {}); // handled per call
  return pub;
}
export async function publishOrgEvent(orgId: string, evt: OrgEvent): Promise<void> {
  try { await publisher().publish(channel(orgId), JSON.stringify(evt)); }
  catch (err) { logger.warn({ err: String(err), orgId }, 'realtime publish failed (non-fatal)'); }
}

// Consumer: one shared subscriber connection, fan-out to in-process listeners per org channel.
type Listener = (e: OrgEvent) => void;
const listeners = new Map<string, Set<Listener>>();
let sub: Redis | undefined;
function subscriber() {
  if (!sub) {
    sub = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });
    sub.on('error', () => {});
    sub.on('message', (ch, msg) => {
      try { const e = JSON.parse(msg) as OrgEvent; listeners.get(ch)?.forEach((l) => l(e)); } catch { /* ignore malformed */ }
    });
    sub.on('ready', () => { for (const ch of listeners.keys()) void sub!.subscribe(ch).catch(() => {}); }); // resubscribe after reconnect
  }
  return sub;
}
export function subscribeOrg(orgId: string, l: Listener): () => void {
  const ch = channel(orgId);
  let set = listeners.get(ch);
  if (!set) { set = new Set(); listeners.set(ch, set); void subscriber().subscribe(ch).catch(() => {}); }
  set.add(l);
  return () => {
    set!.delete(l);
    if (!set!.size) { listeners.delete(ch); void sub?.unsubscribe(ch).catch(() => {}); }
  };
}
export async function closeRealtime() { await pub?.quit().catch(() => {}); await sub?.quit().catch(() => {}); pub = sub = undefined; listeners.clear(); }
