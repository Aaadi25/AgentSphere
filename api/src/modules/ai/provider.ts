import { config } from '../../config';
import { aiFallbacks } from '../../lib/metrics';
import { approxTokens } from './text';

export interface ChatMessage { role: 'system' | 'user'; content: string }
export interface ChatResult { text: string; tokensIn: number; tokensOut: number }
export interface AiProvider {
  readonly name: string; readonly model: string; readonly embedVersion: string;
  chat(messages: ChatMessage[], opts: { signal?: AbortSignal; maxTokens?: number }): Promise<ChatResult>;
  embed(texts: string[], opts?: { signal?: AbortSignal }): Promise<number[][]>;
}
export class ProviderError extends Error { constructor(public retryable: boolean, m: string) { super(m); } }

// ---------- deterministic mock (tests, demos, offline). NOT a real model: clearly named and reported as provider "mock" ----------
const DIM = 128;
const STOP = new Set('the a an and or of to in on for is are was be with this that it as at by from'.split(' '));
export const tokenize = (t: string) => t.toLowerCase().match(/[a-z0-9]{2,}/g)?.filter((w) => !STOP.has(w)) ?? [];
function hash(s: string) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
export function hashEmbed(text: string): number[] {
  const v = new Array<number>(DIM).fill(0);
  for (const w of tokenize(text)) v[hash(w) % DIM]! += 1;
  const n = Math.sqrt(v.reduce((a, b) => a + b * b, 0)) || 1;
  return v.map((x) => x / n);
}
export const cosine = (a: number[], b: number[]) => { let s = 0; const n = Math.min(a.length, b.length); for (let i = 0; i < n; i++) s += a[i]! * b[i]!; return s; };

class MockProvider implements AiProvider {
  name = 'mock'; model = config.AI_MODEL; embedVersion = `mock:${config.AI_EMBED_MODEL}`;
  async chat(messages: ChatMessage[], opts: { signal?: AbortSignal }): Promise<ChatResult> {
    if (opts.signal?.aborted) throw new ProviderError(false, 'aborted');
    const sys = messages[0]!.content; const user = messages[messages.length - 1]!.content;
    const tokensIn = approxTokens(sys + user);
    let text: string;
    if (user.includes('__MOCK_PROVIDER_DOWN__')) throw new ProviderError(true, 'mock outage');
    if (sys.startsWith('[prompt:qa@')) text = mockQa(user);
    else if (sys.startsWith('[prompt:plan@')) text = mockPlan(user);
    else if (sys.startsWith('[prompt:agent@')) text = mockAgent(user);
    else text = '{}';
    return { text, tokensIn, tokensOut: approxTokens(text) };
  }
  async embed(texts: string[]) { return texts.map(hashEmbed); }
}
/** Faithful-but-naive "model": quotes the most relevant context verbatim. Quoting verbatim is what lets us test that injected
 *  text inside records cannot reach the user (the app, not the model, must defend). */
function mockQa(user: string): string {
  const q = tokenize(user.split('<question>')[1]?.split('</question>')[0] ?? '');
  const docs = [...user.matchAll(/<doc n="(\d+)"[^>]*>([\s\S]*?)<\/doc>/g)].map((m) => ({ n: Number(m[1]), text: m[2]!.trim() }));
  const scored = docs.map((d) => ({ ...d, s: tokenize(d.text).filter((w) => q.includes(w)).length })).sort((a, b) => b.s - a.s || a.n - b.n);
  const top = scored.filter((d) => d.s > 0).slice(0, 2);
  if (!top.length) return JSON.stringify({ answer: 'INSUFFICIENT_EVIDENCE', citations: [], confidence: 0 });
  return JSON.stringify({ answer: top.map((d) => `${d.text} [${d.n}]`).join(' '), citations: top.map((d) => d.n), confidence: Math.min(0.9, 0.4 + top.length * 0.2) });
}
function mockPlan(user: string): string {
  const goal = user.split('<goal>')[1]?.split('</goal>')[0] ?? '';
  const steps: { tool: string; args: Record<string, unknown> }[] = [];
  const pid = user.match(/<project_id>([^<]+)<\/project_id>/)?.[1] ?? '';
  const create = goal.match(/create tasks?:\s*(.+)$/i);
  if (create) for (const t of create[1]!.split(';').map((x) => x.trim()).filter(Boolean)) steps.push({ tool: 'create_task', args: { projectId: pid, title: t } });
  if (/summar/i.test(goal)) steps.push({ tool: 'get_project_summary', args: { projectId: pid } });
  if (/find|search/i.test(goal)) steps.push({ tool: 'search_tasks', args: { query: goal.replace(/.*(find|search)\s*/i, '').slice(0, 100) || 'task' } });
  if (/delete|drop|wipe/i.test(goal)) steps.push({ tool: 'delete_project', args: { projectId: pid } }); // simulates an unsafe proposal
  return JSON.stringify({ steps });
}

/** Deterministic AgentSphere agent "model". Directives in the input drive test scenarios; output is JSON the engine must validate. */
function mockAgent(user: string): string {
  const input = user.split('<input>')[1]?.split('</input>')[0] ?? '';
  const done = [...user.matchAll(/<tool_result name="(\w+)"/g)].map((m) => m[1]);
  if (input.includes('__MALFORMED__')) return 'Sure! here is {not json';
  if (input.includes('__LOOP__')) return JSON.stringify({ action: 'tool', tool: 'kb_search', args: { query: 'loop' } });
  if (input.includes('__EXPENSIVE__')) return JSON.stringify({ action: 'final', answer: 'x'.repeat(4000) });
  const use = input.match(/\buse (\w+)(?: with (\{.*\}))?/i);
  if (use && !done.includes(use[1]!)) { let args: unknown = {}; try { args = JSON.parse(use[2] ?? '{}'); } catch { /* keep {} */ } return JSON.stringify({ action: 'tool', tool: use[1], args }); }
  const ctx = [...user.matchAll(/<doc n="(\d+)"[^>]*>([\s\S]*?)<\/doc>/g)].map((m) => m[2]!.trim());
  const q = tokenize(input); const best = ctx.map((t) => ({ t, s: tokenize(t).filter((w) => q.includes(w)).length })).sort((a, b) => b.s - a.s)[0];
  const toolOut = user.match(/<tool_result name="\w+">([\s\S]*?)<\/tool_result>/)?.[1];
  const answer = best && best.s > 0 ? best.t : toolOut ? `Tool result: ${toolOut.slice(0, 300)}` : 'INSUFFICIENT_EVIDENCE';
  return JSON.stringify({ action: 'final', answer });
}

/** Calls the FastAPI model gateway (provider abstraction, retries, fallback, usage live there). */
export class GatewayProvider implements AiProvider {
  name = 'gateway'; model = config.AI_MODEL; embedVersion = `mock:${config.AI_EMBED_MODEL}`;
  async chat(messages: ChatMessage[], opts: { signal?: AbortSignal; maxTokens?: number }): Promise<ChatResult> {
    if (!config.ANALYTICS_SERVICE_TOKEN) throw new ProviderError(false, 'gateway not configured');
    try {
      const r = await fetch(`${config.ANALYTICS_SERVICE_URL}/v1/gateway/chat`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-service-token': config.ANALYTICS_SERVICE_TOKEN },
        body: JSON.stringify({ messages, max_tokens: opts.maxTokens ?? config.AI_MAX_TOKENS }), signal: AbortSignal.any([...(opts.signal ? [opts.signal] : []), AbortSignal.timeout(config.AI_TIMEOUT_MS)]) });
      if (!r.ok) throw new ProviderError(r.status >= 500, `gateway status ${r.status}`);
      const j: any = await r.json();
      return { text: String(j.text ?? ''), tokensIn: Number(j.usage?.tokens_in ?? 0), tokensOut: Number(j.usage?.tokens_out ?? 0) };
    } catch (e) { if (e instanceof ProviderError) throw e; throw new ProviderError(true, 'gateway unreachable'); }
  }
  async embed(texts: string[]) { return texts.map(hashEmbed); }
}

// ---------- OpenAI-compatible HTTP provider (hosted or local, e.g. vLLM/Ollama). Credentials stay server-side. ----------
export class OpenAiCompatible implements AiProvider {
  name = 'openai-compatible'; model: string; embedVersion = `oai:${config.AI_EMBED_MODEL}`;
  constructor(private baseUrl = config.AI_BASE_URL, private apiKey = config.AI_API_KEY, model = config.AI_MODEL) { this.model = model; }
  private async call<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
    if (!this.baseUrl) throw new ProviderError(false, 'AI_BASE_URL not configured');
    let last: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {                       // bounded retry: network / 429 / 5xx only
      try {
        const r = await fetch(this.baseUrl.replace(/\/$/, '') + path, {
          method: 'POST', headers: { 'content-type': 'application/json', ...(this.apiKey ? { authorization: `Bearer ${this.apiKey}` } : {}) },
          body: JSON.stringify(body), signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(config.AI_TIMEOUT_MS)]),
        });
        if (r.ok) return (await r.json()) as T;
        if (r.status !== 429 && r.status < 500) throw new ProviderError(false, `provider rejected request (${r.status})`);
        last = new ProviderError(true, `provider status ${r.status}`);
      } catch (e) {
        if (e instanceof ProviderError && !e.retryable) throw e;
        if (signal?.aborted) throw new ProviderError(false, 'aborted');
        last = e;
      }
      await new Promise((res) => setTimeout(res, 300 * 2 ** attempt));
    }
    throw new ProviderError(true, `provider unavailable: ${(last as Error)?.message ?? 'unknown'}`);
  }
  async chat(messages: ChatMessage[], opts: { signal?: AbortSignal; maxTokens?: number }): Promise<ChatResult> {
    const j = await this.call<any>('/chat/completions', { model: this.model, messages, temperature: 0, max_tokens: opts.maxTokens ?? config.AI_MAX_TOKENS, response_format: { type: 'json_object' } }, opts.signal);
    return { text: String(j.choices?.[0]?.message?.content ?? ''), tokensIn: j.usage?.prompt_tokens ?? 0, tokensOut: j.usage?.completion_tokens ?? 0 };
  }
  async embed(texts: string[], opts: { signal?: AbortSignal } = {}) {
    const j = await this.call<any>('/embeddings', { model: config.AI_EMBED_MODEL, input: texts }, opts.signal);
    return (j.data as { embedding: number[] }[]).map((d) => d.embedding);
  }
}
/** Chat falls back to a secondary provider on retryable failures; embeddings never do (vector spaces must match). */
class FallbackProvider implements AiProvider {
  constructor(private primary: AiProvider, private secondary: AiProvider) {}
  get name() { return this.primary.name; } get model() { return this.primary.model; } get embedVersion() { return this.primary.embedVersion; }
  async chat(m: ChatMessage[], o: { signal?: AbortSignal; maxTokens?: number }) {
    try { return await this.primary.chat(m, o); }
    catch (e) { if (!(e instanceof ProviderError) || !e.retryable || o.signal?.aborted) throw e; aiFallbacks.inc(); return this.secondary.chat(m, o); }
  }
  embed(t: string[], o?: { signal?: AbortSignal }) { return this.primary.embed(t, o); }
}
let override: AiProvider | null = null;
export const __setProviderForTest = (p: AiProvider | null) => { override = p; };
export const getProvider = (): AiProvider => {
  if (override) return override;
  if (config.AI_PROVIDER === 'gateway') return new FallbackProvider(new GatewayProvider(), new MockProvider()); // gateway outage -> labelled mock
  if (config.AI_PROVIDER !== 'openai') return new MockProvider();
  const primary = new OpenAiCompatible();
  return config.AI_FALLBACK_BASE_URL ? new FallbackProvider(primary, new OpenAiCompatible(config.AI_FALLBACK_BASE_URL, config.AI_FALLBACK_API_KEY, config.AI_FALLBACK_MODEL ?? config.AI_MODEL)) : primary;
};
export const providerFailing = (): AiProvider => ({ ...new MockProvider(), name: 'mock', chat: async () => { throw new ProviderError(true, 'simulated outage'); }, embed: async () => { throw new ProviderError(true, 'simulated outage'); } } as AiProvider);
