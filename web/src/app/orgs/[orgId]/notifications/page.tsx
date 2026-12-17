'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useOrg } from '@/components/OrgContext';
import { Badge, Card, Empty, ErrorState, Loading } from '@/components/States';
import { api } from '@/lib/api';
import type { Page } from '@/lib/types';

interface N { id: string; type: string; payload: { title?: string }; read_at: string | null; created_at: string }
const TEXT: Record<string, string> = { 'task.assigned': 'Assigned to you', 'task.completed': 'Completed', 'task.due_soon': 'Due soon', 'workflow.notify': 'Workflow' };
export default function Notifications() {
  const { orgId } = useOrg(); const qc = useQueryClient();
  const q = useQuery({ queryKey: ['notifications', orgId], queryFn: () => api<Page<N>>(`orgs/${orgId}/notifications?limit=50`) });
  const read = useMutation({ mutationFn: (id: string) => api(`orgs/${orgId}/notifications/${id}/read`, { method: 'POST' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }) });
  return (
    <div className="space-y-6"><h1 className="text-2xl font-bold">Notifications</h1>
      <Card title="Inbox">{q.isLoading ? <Loading /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : q.data!.data.length === 0 ? <Empty title="You're all caught up" /> :
        <ul className="divide-y">{q.data!.data.map((n) => <li key={n.id} className="flex items-center justify-between py-3"><div><Badge tone={n.read_at ? 'slate' : 'indigo'}>{TEXT[n.type] ?? n.type}</Badge><p className={`mt-1 text-sm ${n.read_at ? 'text-slate-500' : 'font-medium'}`}>{n.payload.title ?? 'Notification'}</p><p className="text-xs text-slate-400">{new Date(n.created_at).toLocaleString()}</p></div>{!n.read_at && <button onClick={() => read.mutate(n.id)} className="rounded border px-3 py-1 text-sm">Mark read</button>}</li>)}</ul>}</Card></div>
  );
}
