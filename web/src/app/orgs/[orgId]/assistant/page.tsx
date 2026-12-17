'use client';
import { useMutation, useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useRef, useState } from 'react';
import { useOrg } from '@/components/OrgContext';
import { Badge, Card, Loading } from '@/components/States';
import { api, ApiError, errorMessage } from '@/lib/api';
import { can } from '@/lib/roles';
import { askStream, type AskResult } from '@/lib/stream';
import type { Page, Project } from '@/lib/types';

interface Turn { id: number; question: string; text: string; status: 'streaming' | 'done' | 'cancelled' | 'error'; error?: string; result?: AskResult; rated?: 1 | -1 }
interface Run { id: string; status: string; node: string; plan: { tool: string; args: Record<string, unknown> }[]; steps: { step_index: number; tool: string; result: unknown }[]; error: string | null }
const TOOL_TEXT: Record<string, string> = { create_task: 'Create task', get_project_summary: 'Read project summary', search_tasks: 'Search tasks' };

function Ask() {
  const { orgId } = useOrg(); const [q, setQ] = useState(''); const [turns, setTurns] = useState<Turn[]>([]); const ac = useRef<AbortController | null>(null); const next = useRef(1);
  const busy = turns.some((t) => t.status === 'streaming');
  const patch = (id: number, p: Partial<Turn>) => setTurns((ts) => ts.map((t) => (t.id === id ? { ...t, ...p } : t)));
  async function submit(e: React.FormEvent) {
    e.preventDefault(); const question = q.trim(); if (question.length < 3 || busy) return;
    const id = next.current++; setQ(''); setTurns((ts) => [...ts, { id, question, text: '', status: 'streaming' }]);
    ac.current = new AbortController();
    try {
      const r = await askStream(orgId, question, ac.current.signal, { token: (t) => setTurns((ts) => ts.map((x) => (x.id === id ? { ...x, text: x.text + t } : x))) });
      patch(id, { status: 'done', result: r, text: r.answer });
    } catch (err) {
      if (ac.current?.signal.aborted) patch(id, { status: 'cancelled' });
      else patch(id, { status: 'error', error: err instanceof ApiError && err.code === 'AI_DISABLED' ? 'AI features are turned off for this workspace.' : err instanceof ApiError && err.code === 'AI_UNAVAILABLE' ? 'The assistant is unavailable right now. Everything else in App keeps working.' : errorMessage(err) });
    }
  }
  const rate = useMutation({ mutationFn: (v: { turn: Turn; rating: 1 | -1; correction?: string }) => api(`orgs/${orgId}/ai/feedback`, { method: 'POST', body: { requestId: v.turn.result!.requestId, rating: v.rating, correction: v.correction || undefined } }), onSuccess: (_d, v) => patch(v.turn.id, { rated: v.rating }) });
  const [fix, setFix] = useState<Record<number, string>>({});
  return (
    <Card title="Ask about your workspace">
      <ul className="mb-4 space-y-4" aria-live="polite">
        {turns.map((t) => (
          <li key={t.id} className="rounded-md border border-slate-200 p-3">
            <p className="text-sm font-medium">You: {t.question}</p>
            <p className="mt-2 whitespace-pre-wrap text-sm">{t.status === 'error' ? <span role="alert" className="text-red-700">{t.error}</span> : t.text || (t.status === 'streaming' ? 'Searching your records…' : '')}{t.status === 'cancelled' && <span className="text-slate-500"> (stopped)</span>}</p>
            {t.result && <>
              <p className="mt-2 text-xs text-slate-500">{t.result.disclaimer} {t.result.grounded && <>Confidence {Math.round(t.result.confidence * 100)}%.</>}</p>
              {t.result.sources.length > 0 && <ul className="mt-2 space-y-1 text-xs">{t.result.sources.map((s) => <li key={s.n}><Badge>[{s.n}] {s.type}</Badge>{' '}{s.taskId ? <Link className="text-brand-700 underline" href={`/orgs/${orgId}/tasks/${s.taskId}`}>{s.snippet}</Link> : s.snippet}</li>)}</ul>}
              {t.result.flaggedSources > 0 && <p className="mt-1 text-xs text-amber-700">{t.result.flaggedSources} record(s) were left out because they contained instruction-like text.</p>}
              <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                {t.rated ? <span className="text-green-700">Thanks for the feedback.</span> : <>
                  <button className="rounded border px-2 py-1" aria-label="Helpful" onClick={() => rate.mutate({ turn: t, rating: 1 })}>👍</button>
                  <button className="rounded border px-2 py-1" aria-label="Not helpful" onClick={() => rate.mutate({ turn: t, rating: -1, correction: fix[t.id] })}>👎</button>
                  <input aria-label="Correction (optional)" placeholder="What should the answer have been? (optional)" maxLength={2000} value={fix[t.id] ?? ''} onChange={(e) => setFix({ ...fix, [t.id]: e.target.value })} className="min-w-0 flex-1 rounded border px-2 py-1" /></>}
              </div></>}
          </li>))}
      </ul>
      <form onSubmit={submit} className="flex gap-2" aria-label="Ask the assistant">
        <label className="sr-only" htmlFor="q">Question</label>
        <input id="q" value={q} onChange={(e) => setQ(e.target.value)} maxLength={500} placeholder="e.g. What is the quarterly budget review about?" className="min-w-0 flex-1 rounded-md border border-slate-300 px-3 py-2 text-sm" />
        {busy ? <button type="button" onClick={() => ac.current?.abort()} className="rounded-md border px-4 py-2 text-sm">Stop</button> : <button disabled={q.trim().length < 3} className="rounded-md bg-brand-600 px-4 py-2 text-sm text-white disabled:opacity-50">Ask</button>}
      </form>
    </Card>
  );
}

function Agent() {
  const { orgId, role } = useOrg(); const [goal, setGoal] = useState(''); const [projectId, setProjectId] = useState(''); const [run, setRun] = useState<Run | null>(null); const [err, setErr] = useState<string | null>(null);
  const projects = useQuery({ queryKey: ['ai-agent-projects', orgId], queryFn: () => api<Page<Project>>(`orgs/${orgId}/projects?limit=100`).then((r) => r.data) });
  const call = useMutation({
    mutationFn: (p: { path: string; body?: unknown }) => api<{ data: Run }>(`orgs/${orgId}/ai/agent/${p.path}`, { method: 'POST', body: p.body }).then((r) => r.data),
    onSuccess: (r) => { setRun(r); setErr(null); }, onError: (e) => setErr(e instanceof ApiError && e.code === 'AI_UNAVAILABLE' ? 'The assistant is unavailable right now. You can create tasks manually from the project page.' : errorMessage(e)),
  });
  if (!can(role, 'task:create')) return <Card title="Task assistant"><p className="text-sm text-slate-600">Your role can ask questions but cannot start task actions.</p></Card>;
  return (
    <Card title="Task assistant (needs your approval)">
      <p className="mb-3 text-sm text-slate-600">Describe what you want, e.g. <em>create tasks: Draft launch email; Book venue</em>. The assistant only proposes; nothing is created until you approve.</p>
      <form className="grid gap-2 sm:grid-cols-[12rem_1fr_auto]" aria-label="Plan with the assistant" onSubmit={(e) => { e.preventDefault(); if (goal.trim().length >= 3 && projectId) call.mutate({ path: 'runs', body: { goal: goal.trim(), projectId } }); }}>
        <select aria-label="Project" value={projectId} onChange={(e) => setProjectId(e.target.value)} className="rounded border px-2 py-2 text-sm"><option value="">Project…</option>{projects.data?.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
        <input aria-label="Goal" value={goal} onChange={(e) => setGoal(e.target.value)} maxLength={1000} className="rounded border px-3 py-2 text-sm" placeholder="Goal" />
        <button disabled={call.isPending || !projectId || goal.trim().length < 3} className="rounded-md bg-brand-600 px-4 py-2 text-sm text-white disabled:opacity-50">Plan</button>
      </form>
      {err && <p role="alert" className="mt-3 text-sm text-red-700">{err}</p>}
      {run && <div className="mt-4 rounded-md border border-slate-200 p-3 text-sm" aria-live="polite">
        <p className="flex items-center gap-2"><Badge tone={run.status === 'completed' ? 'green' : run.status === 'escalated' || run.status === 'failed' ? 'red' : 'amber'}>{run.status.replace('_', ' ')}</Badge></p>
        {run.error && <p role="alert" className="mt-2 text-red-700">{run.status === 'escalated' ? `Blocked for safety: ${run.error}` : run.error}</p>}
        <ol className="mt-2 list-decimal space-y-1 pl-5">{run.plan.map((s, i) => <li key={i}>{TOOL_TEXT[s.tool] ?? s.tool}{typeof s.args.title === 'string' ? `: “${s.args.title}”` : ''}{run.steps.some((x) => x.step_index === i) && <span className="text-green-700"> ✓</span>}</li>)}</ol>
        {run.status === 'awaiting_approval' && <div className="mt-3 flex gap-2"><button onClick={() => call.mutate({ path: `runs/${run.id}/approve` })} disabled={call.isPending} className="rounded-md bg-brand-600 px-3 py-1.5 text-white">Approve and run</button><button onClick={() => call.mutate({ path: `runs/${run.id}/reject` })} disabled={call.isPending} className="rounded-md border px-3 py-1.5">Reject</button></div>}
      </div>}
    </Card>
  );
}

export default function Assistant() {
  const { orgId } = useOrg();
  const status = useQuery({ queryKey: ['ai-status', orgId], queryFn: () => api<{ data: { enabled: boolean; mock: boolean; model: string } }>(`orgs/${orgId}/ai/status`).then((r) => r.data) });
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3"><h1 className="text-2xl font-bold">AI assistant</h1>{status.data?.mock && <Badge tone="amber">Demo model (mock)</Badge>}</div>
      {status.isLoading ? <Loading /> : status.data && !status.data.enabled ? <div role="status" className="rounded-lg border border-slate-200 bg-white p-6 text-slate-700">AI features are turned off for this deployment. All other features work as usual.</div> : <><Ask /><Agent /></>}
    </div>
  );
}
