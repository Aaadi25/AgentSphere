'use client';
import { useQuery } from '@tanstack/react-query';
import { useOrg } from '@/components/OrgContext';
import { Card, Empty, ErrorState, Forbidden, Loading } from '@/components/States';
import { api, ApiError } from '@/lib/api';
import { ORG_NAV } from '@/lib/roles';

interface ProjectHealth { project_id: string; total: number; done: number; open: number; overdue: number; completion_rate: number; health_score: number }
interface Workload { assignee_id: string; total: number; open: number; overdue: number }
const report = <T,>(orgId: string, name: string) => api<{ data: T }>(`orgs/${orgId}/analytics/${name}`).then((r) => r.data);
function Bar({ value, max, tone }: { value: number; max: number; tone: string }) { return <div className="h-2 w-full rounded bg-slate-100" role="img" aria-label={`${value} of ${max}`}><div className={`h-2 rounded ${tone}`} style={{ width: `${max ? Math.round((value / max) * 100) : 0}%` }} /></div>; }

export default function Analytics() {
  const { orgId, role } = useOrg(); const allowed = ORG_NAV.find((n) => n.href === '/analytics')!.roles.includes(role);
  const health = useQuery({ queryKey: ['analytics', 'health', orgId], enabled: allowed, queryFn: () => report<{ projects: ProjectHealth[] }>(orgId, 'project-health') });
  const load = useQuery({ queryKey: ['analytics', 'workload', orgId], enabled: allowed, queryFn: () => report<{ assignees: Workload[] }>(orgId, 'workload') });
  const delivery = useQuery({ queryKey: ['analytics', 'delivery', orgId], enabled: allowed, queryFn: () => report<{ weeks: { week: string; completed: number }[] }>(orgId, 'delivery') });
  if (!allowed) return <Forbidden what="analytics" />;
  const down = [health, load, delivery].find((q) => q.error instanceof ApiError && q.error.code === 'ANALYTICS_UNAVAILABLE');
  return (
    <div className="space-y-6"><h1 className="text-2xl font-bold">Analytics</h1>
      {down && <ErrorState error={down.error} onRetry={() => { void health.refetch(); void load.refetch(); void delivery.refetch(); }} />}
      <Card title="Project health">{health.isLoading ? <Loading /> : health.isError ? null : health.data!.projects.length === 0 ? <Empty title="No data yet" /> :
        <table className="w-full text-left text-sm"><thead className="text-slate-500"><tr><th className="py-2">Project</th><th>Health</th><th>Done</th><th>Overdue</th></tr></thead><tbody>{health.data!.projects.map((p) => <tr key={p.project_id} className="border-t"><td className="py-2 font-mono text-xs">{p.project_id.slice(0, 8)}</td><td className="w-48"><Bar value={p.health_score} max={100} tone={p.health_score >= 70 ? 'bg-green-500' : p.health_score >= 40 ? 'bg-amber-500' : 'bg-red-500'} /><span className="text-xs">{p.health_score}</span></td><td>{p.done}/{p.total}</td><td>{p.overdue}</td></tr>)}</tbody></table>}</Card>
      <Card title="Workload">{load.isLoading ? <Loading /> : load.isError ? null : <ul className="space-y-2 text-sm">{load.data!.assignees.map((a) => <li key={a.assignee_id}><div className="flex justify-between"><span className="font-mono text-xs">{a.assignee_id === 'unassigned' ? 'Unassigned' : a.assignee_id.slice(0, 8)}</span><span>{a.open} open · {a.overdue} overdue</span></div><Bar value={a.open} max={Math.max(...load.data!.assignees.map((x) => x.open), 1)} tone="bg-brand-600" /></li>)}</ul>}</Card>
      <Card title="Weekly delivery">{delivery.isLoading ? <Loading /> : delivery.isError ? null : delivery.data!.weeks.length === 0 ? <Empty title="Nothing completed yet" /> : <ul className="space-y-1 text-sm">{delivery.data!.weeks.map((w) => <li key={w.week} className="flex items-center gap-3"><span className="w-20 font-mono text-xs">{w.week}</span><div className="flex-1"><Bar value={w.completed} max={Math.max(...delivery.data!.weeks.map((x) => x.completed), 1)} tone="bg-green-500" /></div><span>{w.completed}</span></li>)}</ul>}</Card>
    </div>
  );
}
