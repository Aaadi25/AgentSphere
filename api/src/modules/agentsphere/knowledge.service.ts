// Knowledge ingestion + retrieval. The Python service owns parsing/chunking (/v1/pipeline/process); Node owns persistence,
// embeddings (provider interface) and tenant-filtered retrieval. Retrieval filters org, lifecycle and access scope IN SQL
// before any similarity scoring, so another tenant's, unauthorized or deleted chunks are never candidates.
import crypto from 'node:crypto';
import { z } from 'zod';
import { config } from '../../config';
import { pool, tx, type Db } from '../../db/pool';
import { AppError, notFound } from '../../lib/errors';
import { can, type Role } from '../../domain/rbac';
import { logger } from '../../lib/logger';
import { cosine, getProvider } from '../ai/provider';
import { chunkText, looksLikeInjection } from '../ai/text';
import { audit } from './security';

const EXT: Record<string, string[]> = { 'text/plain': ['txt'], 'text/markdown': ['md', 'markdown'], 'text/csv': ['csv'], 'application/json': ['json'] };
export const uploadSchema = z.object({
  name: z.string().trim().min(1).max(200),
  filename: z.string().trim().min(1).max(200).regex(/^[\w ().-]+$/, 'filename has invalid characters'),
  mimeType: z.enum(['text/plain', 'text/markdown', 'text/csv', 'application/json']),
  content: z.string().min(1).max(200_000),
  accessScope: z.enum(['org', 'builders']).default('org'),
}).strict().refine((v) => EXT[v.mimeType]!.includes(v.filename.split('.').pop()!.toLowerCase()), { message: 'file extension does not match mimeType', path: ['filename'] });

type Actor = { userId: string; role: Role; requestId?: string };
const scopesFor = (role: Role) => (can(role, 'knowledge:write') ? ['org', 'builders'] : ['org']);

/** Python pipeline first; deterministic local chunker if the service is not configured/reachable (recorded in `pipeline`). */
async function processText(text: string, filename: string, mimeType: string, requestId?: string) {
  if (config.ANALYTICS_SERVICE_TOKEN) {
    try {
      const r = await fetch(`${config.ANALYTICS_SERVICE_URL}/v1/pipeline/process`, { method: 'POST', signal: AbortSignal.timeout(8000),
        headers: { 'content-type': 'application/json', 'x-service-token': config.ANALYTICS_SERVICE_TOKEN, 'x-request-id': requestId ?? '' },
        body: JSON.stringify({ text, filename, mime_type: mimeType }) });
      if (r.status === 422) { const j: any = await r.json().catch(() => ({})); throw new AppError(422, 'INVALID_DOCUMENT', String(j.detail?.[0]?.msg ?? j.detail ?? 'Document rejected by pipeline')); }
      if (r.ok) { const j: any = await r.json(); return { pipeline: 'python', chunks: (j.chunks as { content: string; metadata: object }[]) }; }
    } catch (e) { if (e instanceof AppError) throw e; logger.warn({ err: String(e) }, 'pipeline unavailable, using node fallback'); }
  }
  if (mimeType === 'application/json') { try { JSON.parse(text); } catch { throw new AppError(422, 'INVALID_DOCUMENT', 'File is not valid JSON'); } }
  return { pipeline: 'node-fallback', chunks: chunkText(text, 500).map((content, i) => ({ content, metadata: { filename, chunk: i } })) };
}

async function index(sourceId: string, orgId: string, requestId?: string) {
  const src = (await pool.query(`UPDATE knowledge_sources SET status='processing', updated_at=now() WHERE id=$1 AND org_id=$2 AND deleted_at IS NULL RETURNING *`, [sourceId, orgId])).rows[0];
  if (!src) throw notFound('Knowledge source');
  try {
    const { pipeline, chunks } = await processText(src.raw_text, src.filename, src.mime_type, requestId);
    if (!chunks.length) throw new AppError(422, 'INVALID_DOCUMENT', 'Document has no extractable text');
    const p = getProvider(); const vecs = await p.embed(chunks.map((c) => c.content));
    return await tx(async (c) => {                       // re-index is repeatable: old chunks replaced atomically
      await c.query('DELETE FROM knowledge_chunks WHERE source_id=$1', [sourceId]);
      for (const [i, ch] of chunks.entries())
        await c.query('INSERT INTO knowledge_chunks(org_id,source_id,chunk_index,content,metadata,embedding,embedding_version) VALUES ($1,$2,$3,$4,$5,$6,$7)',
          [orgId, sourceId, i, ch.content, { ...ch.metadata, suspicious: looksLikeInjection(ch.content) }, vecs[i], p.embedVersion]);
      return (await c.query(`UPDATE knowledge_sources SET status='ready', error=NULL, chunk_count=$2, index_version=index_version+1, pipeline=$3, updated_at=now() WHERE id=$1 RETURNING *`, [sourceId, chunks.length, pipeline])).rows[0];
    });
  } catch (e) {
    const msg = e instanceof AppError ? e.message : 'Processing failed';
    await pool.query(`UPDATE knowledge_sources SET status='failed', error=$2, updated_at=now() WHERE id=$1`, [sourceId, msg]);
    throw e instanceof AppError ? e : new AppError(502, 'INGESTION_FAILED', msg);
  }
}

const pub = ({ raw_text: _r, ...s }: any) => s;
export const knowledgeService = {
  async upload(orgId: string, a: Actor, v: z.infer<typeof uploadSchema>) {
    const hash = crypto.createHash('sha256').update(v.content).digest('hex');
    const dup = (await pool.query('SELECT * FROM knowledge_sources WHERE org_id=$1 AND content_hash=$2 AND deleted_at IS NULL', [orgId, hash])).rows[0];
    if (dup) return { source: pub(dup), duplicate: true };  // idempotent upload: same bytes -> same source
    const s = (await pool.query(`INSERT INTO knowledge_sources(org_id,name,filename,mime_type,raw_text,content_hash,access_scope,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [orgId, v.name, v.filename, v.mimeType, v.content, hash, v.accessScope, a.userId])).rows[0];
    await audit(pool, { orgId, actorId: a.userId, action: 'knowledge.uploaded', type: 'knowledge_source', id: s.id, requestId: a.requestId, metadata: { filename: v.filename } });
    return { source: pub(await index(s.id, orgId, a.requestId)), duplicate: false };
  },
  async reindex(orgId: string, a: Actor, id: string) {
    await this.get(orgId, a.role, id);
    const r = pub(await index(id, orgId, a.requestId));
    await audit(pool, { orgId, actorId: a.userId, action: 'knowledge.reindexed', type: 'knowledge_source', id, requestId: a.requestId, metadata: { indexVersion: r.index_version } });
    return r;
  },
  async get(orgId: string, role: Role, id: string) {
    const r = z.string().uuid().safeParse(id).success ? (await pool.query('SELECT * FROM knowledge_sources WHERE org_id=$1 AND id=$2 AND deleted_at IS NULL AND access_scope = ANY($3)', [orgId, id, scopesFor(role)])).rows[0] : null;
    if (!r) throw notFound('Knowledge source');
    return pub(r);
  },
  async list(orgId: string, role: Role, page: number, limit: number) {
    const w = 'org_id=$1 AND deleted_at IS NULL AND access_scope = ANY($2)';
    const total = (await pool.query(`SELECT count(*)::int n FROM knowledge_sources WHERE ${w}`, [orgId, scopesFor(role)])).rows[0].n;
    const rows = (await pool.query(`SELECT * FROM knowledge_sources WHERE ${w} ORDER BY created_at DESC LIMIT $3 OFFSET $4`, [orgId, scopesFor(role), limit, (page - 1) * limit])).rows;
    return { data: rows.map(pub), meta: { page, limit, total } };
  },
  async remove(orgId: string, a: Actor, id: string) {
    await this.get(orgId, a.role, id);
    await tx(async (c) => {
      await c.query('UPDATE knowledge_sources SET deleted_at=now() WHERE id=$1 AND org_id=$2', [id, orgId]);
      await c.query('UPDATE knowledge_chunks SET deleted_at=now() WHERE source_id=$1 AND org_id=$2', [id, orgId]);
      await audit(c, { orgId, actorId: a.userId, action: 'knowledge.deleted', type: 'knowledge_source', id, requestId: a.requestId });
    });
  },
};

export interface Hit { chunkId: number; sourceId: string; sourceName: string; content: string; score: number; suspicious: boolean }
export async function retrieve(db: Db, orgId: string, role: Role, query: string, k = 4): Promise<Hit[]> {
  const rows = (await db.query(`SELECT c.id, c.source_id, s.name, c.content, c.embedding, c.metadata FROM knowledge_chunks c JOIN knowledge_sources s ON s.id=c.source_id AND s.org_id=c.org_id
    WHERE c.org_id=$1 AND c.deleted_at IS NULL AND s.deleted_at IS NULL AND s.status='ready' AND s.access_scope = ANY($2) LIMIT 2000`, [orgId, scopesFor(role)])).rows;
  if (!rows.length) return [];
  const [qv] = await getProvider().embed([query]);
  return rows.map((r) => ({ chunkId: Number(r.id), sourceId: r.source_id, sourceName: r.name, content: r.content, suspicious: !!r.metadata?.suspicious, score: cosine(qv!, r.embedding) }))
    .filter((h) => h.score > 0).sort((a, b) => b.score - a.score).slice(0, k);
}
