import { ApiError } from './api';

export interface AskSource { n: number; type: string; id: string; taskId: string | null; snippet: string }
export interface AskResult { requestId: string; answer: string; grounded: boolean; confidence: number; sources: AskSource[]; flaggedSources: number; disclaimer: string; promptVersion: string; provider: string }

/** Parses a text/event-stream buffer into complete events; returns the unconsumed remainder. */
export function parseSSE(buf: string): { events: { event: string; data: unknown }[]; rest: string } {
  const parts = buf.split('\n\n'); const rest = parts.pop() ?? ''; const events: { event: string; data: unknown }[] = [];
  for (const p of parts) {
    const event = /^event: (.+)$/m.exec(p)?.[1]; const data = /^data: (.+)$/m.exec(p)?.[1];
    if (event && data) { try { events.push({ event, data: JSON.parse(data) }); } catch { /* ignore malformed frame */ } }
  }
  return { events, rest };
}

/** Streams an AI answer through the BFF proxy. Abort the signal to cancel (the server stops too). */
export async function askStream(orgId: string, question: string, signal: AbortSignal, on: { meta?: (m: unknown) => void; token?: (t: string) => void }): Promise<AskResult> {
  const res = await fetch(`/api/proxy/orgs/${orgId}/ai/ask`, { method: 'POST', signal, credentials: 'same-origin', headers: { 'content-type': 'application/json', accept: 'text/event-stream' }, body: JSON.stringify({ question }) })
    .catch((e) => { if (signal.aborted) throw e; throw new ApiError(0, 'NETWORK_ERROR', 'Cannot reach the server. Check your connection and try again.'); });
  if (!res.ok || !res.body) { const j = await res.json().catch(() => null); throw new ApiError(res.status, j?.error?.code ?? 'ERROR', j?.error?.message ?? 'Something went wrong'); }
  const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = ''; let done: AskResult | null = null;
  for (;;) {
    const { value, done: end } = await reader.read(); if (end) break;
    buf += dec.decode(value, { stream: true });
    const { events, rest } = parseSSE(buf); buf = rest;
    for (const e of events) { if (e.event === 'meta') on.meta?.(e.data); else if (e.event === 'token') on.token?.((e.data as { text: string }).text); else if (e.event === 'done') done = e.data as AskResult; }
  }
  if (!done) throw new ApiError(0, 'STREAM_INTERRUPTED', 'The answer was interrupted. Please try again.');
  return done;
}
