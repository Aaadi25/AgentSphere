import { z } from 'zod';
import { config } from '../../config';
import { pool } from '../../db/pool';
import { AppError } from '../../lib/errors';
import { aiBudgetBlocked, aiLatency, aiRequests, aiRetrievalScore, aiTokens } from '../../lib/metrics';
import { retrieve } from './indexer';
import { getPrompt } from './prompts';
import { getProvider, ProviderError } from './provider';
import { looksLikeInjection, redact, sanitizeOutput } from './text';

export const askSchema = z.object({ question: z.string().trim().min(3).max(500), projectId: z.string().uuid().optional() }).strict();
const modelOut = z.object({ answer: z.string().min(1).max(4000), citations: z.array(z.number().int()).max(10), confidence: z.number().min(0).max(1) });
const REFUSAL = "I couldn't find enough information in your workspace records to answer that.";
export const DISCLAIMER = 'AI-generated from the linked records. Verify against the sources before acting on it.';

export function assertEnabled() { if (!config.AI_ENABLED) throw new AppError(503, 'AI_DISABLED', 'AI features are turned off. The rest of App is unaffected.'); }
/** Cost control: per-organization rolling 24h token budget. Exhausting it disables AI for that org only. */
export async function checkBudget(orgId: string) {
  const used = (await pool.query(`SELECT COALESCE(sum(COALESCE(tokens_in,0)+COALESCE(tokens_out,0)),0)::int AS n FROM ai_requests WHERE org_id=$1 AND created_at > now() - interval '24 hours'`, [orgId])).rows[0].n as number;
  if (used >= config.AI_DAILY_TOKEN_BUDGET) { aiBudgetBlocked.inc(); throw new AppError(429, 'AI_BUDGET_EXCEEDED', 'The daily AI usage limit for your organization has been reached. Core features are unaffected.'); }
}
export async function logRequest(r: { orgId: string; userId: string; requestId?: string; kind: 'ask' | 'agent_plan' | 'triage'; promptVersion?: string; status: 'ok' | 'refused' | 'error' | 'disabled'; errorCode?: string; latencyMs: number; tokensIn?: number; tokensOut?: number; sources?: number }) {
  const p = getProvider();
  aiRequests.inc({ kind: r.kind, status: r.status }); aiLatency.observe({ kind: r.kind }, r.latencyMs / 1000);
  if (r.tokensIn) aiTokens.inc({ direction: 'in' }, r.tokensIn); if (r.tokensOut) aiTokens.inc({ direction: 'out' }, r.tokensOut);
  // metadata only: never the question, the records or the answer
  return (await pool.query(`INSERT INTO ai_requests(org_id,user_id,request_id,kind,prompt_version,provider,model,status,error_code,latency_ms,tokens_in,tokens_out,sources) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
    [r.orgId, r.userId, r.requestId ?? null, r.kind, r.promptVersion ?? null, p.name, p.model, r.status, r.errorCode ?? null, Math.round(r.latencyMs), r.tokensIn ?? null, r.tokensOut ?? null, r.sources ?? null])).rows[0].id as string;
}

export async function ask(orgId: string, u: { userId: string; role: string; requestId?: string }, input: z.infer<typeof askSchema>, signal?: AbortSignal) {
  assertEnabled(); await checkBudget(orgId);
  const t0 = Date.now(); const prompt = getPrompt('qa', config.AI_PROMPT_QA_VERSION);
  const fail = async (status: 'error', code: string, http: number, msg: string): Promise<never> => { await logRequest({ orgId, userId: u.userId, requestId: u.requestId, kind: 'ask', promptVersion: prompt.version, status, errorCode: code, latencyMs: Date.now() - t0 }).catch(() => {}); throw new AppError(http, code, msg); };
  try {
    const hits = await retrieve(orgId, u.role, input.question, { projectId: input.projectId });
    aiRetrievalScore.observe(hits[0]?.score ?? 0);
    const flagged = hits.filter((h) => looksLikeInjection(h.content)).length;       // indirect prompt-injection screen
    const safe = hits.filter((h) => !looksLikeInjection(h.content)).map((h, i) => ({ ...h, n: i + 1 }));
    let answer = REFUSAL, citations: number[] = [], confidence = 0, tokensIn = 0, tokensOut = 0;
    if (safe.length) {
      const ctx = safe.map((h) => `<doc n="${h.n}" type="${h.sourceType}">${redact(h.content)}</doc>`).join('\n');
      const r = await getProvider().chat([{ role: 'system', content: prompt.system }, { role: 'user', content: `<context>\n${ctx}\n</context>\n<question>${redact(input.question)}</question>` }], { signal });
      tokensIn = r.tokensIn; tokensOut = r.tokensOut;
      let parsed; try { parsed = modelOut.parse(JSON.parse(r.text)); } catch { return await fail('error', 'AI_BAD_OUTPUT', 502, 'The AI service returned an unusable response. Please try again.'); }
      const valid = parsed.citations.filter((c) => safe.some((h) => h.n === c));
      if (parsed.answer.trim() !== 'INSUFFICIENT_EVIDENCE' && valid.length) { answer = sanitizeOutput(parsed.answer); citations = [...new Set(valid)]; confidence = parsed.confidence; } // ungrounded text is never presented as an answer
    }
    const grounded = citations.length > 0;
    const sources = safe.filter((h) => citations.includes(h.n)).map((h) => ({ n: h.n, type: h.sourceType, id: h.sourceId, taskId: h.taskId, projectId: h.projectId, snippet: redact(h.content).slice(0, 160) }));
    const requestId = await logRequest({ orgId, userId: u.userId, requestId: u.requestId, kind: 'ask', promptVersion: prompt.version, status: grounded ? 'ok' : 'refused', latencyMs: Date.now() - t0, tokensIn, tokensOut, sources: sources.length });
    return { requestId, answer, grounded, confidence, sources, flaggedSources: flagged, promptVersion: prompt.version, provider: getProvider().name, model: getProvider().model, disclaimer: DISCLAIMER };
  } catch (e) {
    if (e instanceof AppError) throw e;
    if (e instanceof ProviderError) return fail('error', 'AI_UNAVAILABLE', 503, 'The AI assistant is temporarily unavailable. You can keep working normally.');
    throw e;
  }
}

export async function saveFeedback(orgId: string, userId: string, v: { requestId: string; rating: 1 | -1; correction?: string }) {
  const own = (await pool.query('SELECT 1 FROM ai_requests WHERE org_id=$1 AND id=$2 AND user_id=$3', [orgId, v.requestId, userId])).rowCount;
  if (!own) throw new AppError(404, 'NOT_FOUND', 'AI request not found');
  await pool.query(`INSERT INTO ai_feedback(org_id,ai_request_id,user_id,rating,correction) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (ai_request_id,user_id) DO UPDATE SET rating=$4, correction=$5`, [orgId, v.requestId, userId, v.rating, v.correction ? redact(v.correction) : null]);
}
