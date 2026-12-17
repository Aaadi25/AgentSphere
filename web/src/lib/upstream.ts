import { apiUrl } from './env';
import type { Tokens } from './session';

export async function callRefresh(rt: string): Promise<Tokens | null> {
  try {
    const r = await fetch(`${apiUrl()}/api/v1/auth/refresh`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ refreshToken: rt }), cache: 'no-store', signal: AbortSignal.timeout(8000) });
    if (!r.ok) return null;
    return (await r.json()).data as Tokens;
  } catch { return null; }
}
