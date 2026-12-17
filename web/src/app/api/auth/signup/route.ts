import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { apiUrl } from '@/lib/env';
import { sameOrigin, setSession } from '@/lib/session';

export const dynamic = 'force-dynamic';
const schema = z.object({ email: z.string().email().max(254), password: z.string().min(10).max(128), name: z.string().min(1).max(120), orgName: z.string().min(2).max(120) });

// Forwards credentials to the API and stores the returned tokens in httpOnly cookies. Tokens are NEVER sent to the browser.
export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return NextResponse.json({ error: { code: 'FORBIDDEN', message: 'Cross-site request blocked' } }, { status: 403 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid request', details: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) } }, { status: 400 });
  const r = await fetch(`${apiUrl()}/api/v1/auth/signup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(parsed.data), cache: 'no-store', signal: AbortSignal.timeout(10000) }).catch(() => null);
  if (!r) return NextResponse.json({ error: { code: 'UPSTREAM_UNAVAILABLE', message: 'The service is temporarily unavailable' } }, { status: 502 });
  const json = await r.json().catch(() => ({}));
  if (!r.ok) return NextResponse.json(json, { status: r.status });
  const { accessToken, refreshToken, expiresIn, ...safe } = json.data;
  const res = NextResponse.json({ data: safe });
  setSession(res, { accessToken, refreshToken, expiresIn });
  return res;
}
