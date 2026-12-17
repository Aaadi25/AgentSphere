import { NextRequest, NextResponse } from 'next/server';
import { apiUrl } from '@/lib/env';
import { RT, clearSession, sameOrigin } from '@/lib/session';

export const dynamic = 'force-dynamic';
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return NextResponse.json({ error: { code: 'FORBIDDEN', message: 'Cross-site request blocked' } }, { status: 403 });
  const rt = req.cookies.get(RT)?.value;
  if (rt) await fetch(`${apiUrl()}/api/v1/auth/logout`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ refreshToken: rt }), cache: 'no-store', signal: AbortSignal.timeout(5000) }).catch(() => {});
  const res = new NextResponse(null, { status: 204 });
  clearSession(res); // cookies are cleared even if the API was unreachable
  return res;
}
