// Server-side tool handlers. A tenant registers a tool by picking one of these handlers; nothing accepts a URL, SQL or shell
// string (no SSRF / injection surface). External APIs here are MOCKS (clearly labelled mock: true).
import { z } from 'zod';
import type { Db } from '../../db/pool';
import type { Role } from '../../domain/rbac';
import { resolveSecret } from './security';
import { retrieve } from './knowledge.service';

export interface ToolCtx { db: Db; orgId: string; role: Role; executionId: string }
export interface Builtin { access: 'read' | 'write'; description: string; schema: z.ZodType<any>; run(c: ToolCtx, args: any, secretName?: string | null): Promise<unknown> }
export const BUILTINS: Record<string, Builtin> = {
  kb_search: { access: 'read', description: 'Search this tenant\'s knowledge base.', schema: z.object({ query: z.string().trim().min(1).max(200) }).strict(),
    async run(c, a) { const hits = await retrieve(c.db, c.orgId, c.role, a.query, 3); return { hits: hits.map((h) => ({ source: h.sourceName, text: h.content.slice(0, 300) })) }; } },
  weather_lookup: { access: 'read', description: 'MOCK external weather API (deterministic synthetic data).', schema: z.object({ city: z.string().trim().min(2).max(60).regex(/^[\p{L} .-]+$/u) }).strict(),
    async run(c, a, secretName) {
      const key = secretName ? await resolveSecret(c.db, c.orgId, secretName) : null; // used server-side only, never returned
      if (secretName && !key) throw new Error('TOOL_SECRET_MISSING');
      const t = [...a.city].reduce((s: number, ch: string) => s + ch.charCodeAt(0), 0) % 35;
      return { mock: true, city: a.city, tempC: t, authenticated: !!key };
    } },
  send_email: { access: 'write', description: 'MOCK email sender (writes to an outbox, sends nothing). Only *.example.test recipients.',
    schema: z.object({ to: z.string().email().max(200).refine((v) => v.endsWith('.example.test'), 'only synthetic *.example.test recipients'), subject: z.string().min(1).max(200), body: z.string().min(1).max(4000) }).strict(),
    async run(_c, a) { return { mock: true, outbox: true, to: a.to, subject: a.subject }; } },
  create_ticket: { access: 'write', description: 'MOCK ticketing API.', schema: z.object({ title: z.string().min(1).max(200), priority: z.enum(['low', 'medium', 'high']).default('medium') }).strict(),
    async run(c, a) { return { mock: true, ticketId: `T-${c.executionId.slice(0, 8)}`, title: a.title, priority: a.priority }; } },
};
export const HANDLERS = Object.keys(BUILTINS) as [string, ...string[]];
export const builtinJsonSchema = (h: string) => z.toJSONSchema(BUILTINS[h]!.schema);
