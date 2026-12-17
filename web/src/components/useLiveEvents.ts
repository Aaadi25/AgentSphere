'use client';
import { useEffect, useRef } from 'react';

/** Live updates over Server-Sent Events (read with fetch so the httpOnly session cookie is used). Reconnects with backoff. */
export function useLiveEvents(orgId: string, onEvent: (type: string, data: Record<string, unknown>) => void) {
  const cb = useRef(onEvent); cb.current = onEvent;
  useEffect(() => {
    let stop = false; let ac: AbortController | null = null; let delay = 1000;
    async function connect() {
      while (!stop) {
        ac = new AbortController();
        try {
          const res = await fetch(`/api/proxy/orgs/${orgId}/events`, { signal: ac.signal, headers: { accept: 'text/event-stream' } });
          if (!res.ok || !res.body) throw new Error(`status ${res.status}`);
          delay = 1000; const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = '';
          for (;;) {
            const { value, done } = await reader.read(); if (done) break;
            buf += dec.decode(value, { stream: true });
            let i; while ((i = buf.indexOf('\n\n')) >= 0) {
              const block = buf.slice(0, i); buf = buf.slice(i + 2);
              const type = /^event: (.+)$/m.exec(block)?.[1]; const data = /^data: (.+)$/m.exec(block)?.[1];
              if (type && data) { try { cb.current(type, JSON.parse(data)); } catch { /* ignore malformed */ } }
            }
          }
        } catch { /* fall through to retry */ }
        if (stop) return;
        await new Promise((r) => setTimeout(r, delay)); delay = Math.min(delay * 2, 15000);
      }
    }
    void connect();
    return () => { stop = true; ac?.abort(); };
  }, [orgId]);
}
