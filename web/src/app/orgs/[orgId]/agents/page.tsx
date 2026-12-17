'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useOrg } from '@/components/OrgContext';
import { Badge, Card, Empty, ErrorState, Loading } from '@/components/States';
import { api } from '@/lib/api';

interface Agent { id: string; name: string; status: string; max_steps: number; run_budget_cents: number }
interface Exec { id: string; agent_id: string; status: string; error_code: string | null; steps_used: number; cost_cents: number; created_at: string }
interface Approval { id: string; tool_name: string; args: unknown; input: string }
interface Step { step_index: number; kind: string; tool_name: string | null; status: string; cost_cents: number; output: unknown }
const tone = (s: string) => (s === 'completed' || s === 'ok' || s === 'active' ? 'green' : s === 'awaiting_approval' || s === 'pending' || s === 'draft' ? 'amber' : 'red');

/** Agents, run console, execution trace, approvals and usage. Every rule is enforced by the API; the UI only shows results. */
export default function Agents() {
  const { orgId } = useOrg(); const qc = useQueryClient();
  const [agentId, setAgentId] = useState(''); const [input, setInput] = useState(''); const [sel, setSel] = useState<string | null>(null);
  const agents = useQuery({ queryKey: ['agents', orgId], queryFn: () => api<{ data: Agent[] }>(`orgs/${orgId}/agents?limit=50`) });
  const execs = useQuery({ queryKey: ['execs', orgId], queryFn: () => api<{ data: Exec[] }>(`orgs/${orgId}/executions?limit=20`) });
  const approvals = useQuery({ queryKey: ['approvals', orgId], queryFn: () => api<{ data: Approval[] }>(`orgs/${orgId}/approvals`) });
  const usage = useQuery({ queryKey: ['usage', orgId], queryFn: () => api<{ data: { subscription: { plan: string; spent_cents: number; monthly_cost_limit_cents: number; tokens_used: number } } }>(`orgs/${orgId}/usage`) });
  const trace = useQuery({ queryKey: ['trace', sel], enabled: !!sel, queryFn: () => api<{ data: { steps: Step[]; output: string | null } }>(`orgs/${orgId}/executions/${sel}`) });
  const refresh = () => ['execs', 'approvals', 'usage', 'trace'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
  const runM = useMutation({ mutationFn: () => api<{ data: Exec }>(`orgs/${orgId}/executions`, { method: 'POST', body: JSON.stringify({ agentId, input }) }), onSuccess: (r) => { setSel(r.data.id); refresh(); } });
  const decide = useMutation({ mutationFn: (v: { id: string; decision: string }) => api(`orgs/${orgId}/approvals/${v.id}/decide`, { method: 'POST', body: JSON.stringify({ decision: v.decision }) }), onSuccess: refresh });
  const sub = usage.data?.data.subscription;
  return (
    <div className="space-y-6"><h1 className="text-2xl font-bold">Agents & runs</h1>
      {sub && <div className="grid gap-4 sm:grid-cols-3">
        <Card title="Plan (simulated billing)"><p className="text-xl font-semibold capitalize">{sub.plan}</p></Card>
        <Card title="Spend this period"><p className="text-xl font-semibold">{sub.spent_cents}¢ / {sub.monthly_cost_limit_cents}¢</p></Card>
        <Card title="Tokens used"><p className="text-xl font-semibold">{sub.tokens_used}</p></Card></div>}
      <Card title="Agents">
        {agents.isLoading ? <Loading /> : agents.isError ? <ErrorState error={agents.error} onRetry={() => agents.refetch()} /> : !agents.data!.data.length ? <Empty title="No agents yet" /> :
          <ul className="divide-y text-sm">{agents.data!.data.map((a) => <li key={a.id} className="flex items-center justify-between py-2"><span>{a.name} · max {a.max_steps} steps · budget {a.run_budget_cents}¢</span><Badge tone={tone(a.status)}>{a.status}</Badge></li>)}</ul>}
      </Card>
      <Card title="Run an agent">
        <form className="flex flex-col gap-2 sm:flex-row" onSubmit={(e) => { e.preventDefault(); runM.mutate(); }}>
          <label className="sr-only" htmlFor="ag">Agent</label>
          <select id="ag" required value={agentId} onChange={(e) => setAgentId(e.target.value)} className="rounded border px-2 py-1"><option value="">Choose agent</option>{agents.data?.data.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
          <label className="sr-only" htmlFor="in">Input</label>
          <input id="in" required maxLength={4000} value={input} onChange={(e) => setInput(e.target.value)} placeholder="Ask something…" className="flex-1 rounded border px-2 py-1" />
          <button disabled={runM.isPending} className="rounded bg-brand-600 px-4 py-1 text-white disabled:opacity-50">Run</button>
        </form>
        {runM.isError && <p role="alert" className="mt-2 text-sm text-red-700">{(runM.error as Error).message}</p>}
      </Card>
      <Card title="Pending approvals">
        {approvals.isLoading ? <Loading /> : !approvals.data?.data.length ? <Empty title="Nothing waiting" /> :
          <ul className="divide-y text-sm">{approvals.data.data.map((a) => <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 py-2"><span><b>{a.tool_name}</b> <code className="text-xs">{JSON.stringify(a.args)}</code></span>
            <span className="flex gap-2"><button onClick={() => decide.mutate({ id: a.id, decision: 'approve' })} className="rounded bg-emerald-600 px-3 py-1 text-white">Approve</button><button onClick={() => decide.mutate({ id: a.id, decision: 'reject' })} className="rounded border px-3 py-1">Reject</button></span></li>)}</ul>}
        {decide.isError && <p role="alert" className="mt-2 text-sm text-red-700">{(decide.error as Error).message}</p>}
      </Card>
      <Card title="Executions">
        {execs.isLoading ? <Loading /> : !execs.data?.data.length ? <Empty title="No runs yet" /> :
          <ul className="divide-y text-sm">{execs.data.data.map((e) => <li key={e.id}><button onClick={() => setSel(e.id)} className="flex w-full items-center justify-between py-2 text-left hover:bg-slate-50"><span className="font-mono text-xs">{e.id.slice(0, 8)} · {e.steps_used} steps · {e.cost_cents}¢ {e.error_code ?? ''}</span><Badge tone={tone(e.status)}>{e.status}</Badge></button></li>)}</ul>}
      </Card>
      {sel && <Card title="Execution trace">
        {trace.isLoading ? <Loading /> : trace.data && <><ol className="space-y-1 text-sm">{trace.data.data.steps.map((s) => <li key={s.step_index} className="flex items-center gap-2"><Badge tone={tone(s.status)}>{s.kind}</Badge>{s.tool_name && <b>{s.tool_name}</b>}<code className="truncate text-xs">{JSON.stringify(s.output)?.slice(0, 140)}</code></li>)}</ol>
          {trace.data.data.output && <p className="mt-3 whitespace-pre-wrap rounded bg-slate-50 p-3 text-sm">{trace.data.data.output}</p>}</>}
      </Card>}
    </div>
  );
}
