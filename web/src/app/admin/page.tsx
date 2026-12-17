'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge, Card, Empty, ErrorState, Loading } from '@/components/States';
import { api, errorMessage } from '@/lib/api';

interface Overview { organizations: number; users: number; tasks: number; failedJobs: number }
interface OrgRow { id: string; name: string; slug: string; member_count: number; created_at: string }
interface Failed { id: number; job_id: string; name: string; error: string; attempts: number; failed_at: string; replayed_at: string | null }
export default function AdminHome() {
  const qc = useQueryClient();
  const ov = useQuery({ queryKey: ['admin', 'overview'], queryFn: () => api<{ data: Overview }>('admin/overview').then((r) => r.data) });
  const orgs = useQuery({ queryKey: ['admin', 'orgs'], queryFn: () => api<{ data: OrgRow[] }>('admin/organizations?limit=50').then((r) => r.data) });
  const failed = useQuery({ queryKey: ['admin', 'failed'], queryFn: () => api<{ data: Failed[] }>('admin/failed-jobs').then((r) => r.data) });
  const replay = useMutation({ mutationFn: (id: number) => api(`admin/failed-jobs/${id}/replay`, { method: 'POST' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['admin'] }) });
  return (
    <div className="space-y-6"><h1 className="text-2xl font-bold">Platform administration</h1>
      <p className="text-sm text-slate-600">Platform administrators see platform health and organization metadata only, never tenant tasks, files or comments.</p>
      {ov.isError ? <ErrorState error={ov.error} /> : <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">{(['organizations', 'users', 'tasks', 'failedJobs'] as const).map((k) => <div key={k} className="rounded-lg border bg-white p-4"><p className="text-sm capitalize text-slate-500">{k === 'failedJobs' ? 'Failed jobs' : k}</p><p className="mt-1 text-2xl font-bold">{ov.data?.[k] ?? '…'}</p></div>)}</div>}
      <Card title="Organizations">{orgs.isLoading ? <Loading /> : orgs.isError ? <ErrorState error={orgs.error} /> : <table className="w-full text-left text-sm"><thead className="text-slate-500"><tr><th className="py-2">Name</th><th>Slug</th><th>Members</th><th>Created</th></tr></thead><tbody>{orgs.data!.map((o) => <tr key={o.id} className="border-t"><td className="py-2">{o.name}</td><td className="font-mono text-xs">{o.slug}</td><td>{o.member_count}</td><td>{new Date(o.created_at).toLocaleDateString()}</td></tr>)}</tbody></table>}</Card>
      <Card title="Failed background jobs (dead-letter ledger)">{failed.isLoading ? <Loading /> : failed.isError ? <ErrorState error={failed.error} /> : failed.data!.length === 0 ? <Empty title="No failed jobs" /> :
        <ul className="divide-y text-sm">{failed.data!.map((j) => <li key={j.id} className="flex items-center justify-between py-2"><span><Badge tone="red">{j.name}</Badge> <span className="text-slate-600">{j.error}</span> <span className="text-xs text-slate-400">({j.attempts} attempts)</span></span>{j.replayed_at ? <Badge tone="green">replayed</Badge> : <button onClick={() => replay.mutate(j.id)} disabled={replay.isPending} className="rounded border px-3 py-1">Replay</button>}</li>)}</ul>}
        {replay.isError && <p role="alert" className="mt-2 text-sm text-red-600">{errorMessage(replay.error)}</p>}</Card>
    </div>
  );
}
