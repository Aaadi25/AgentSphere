'use client';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useOrg } from '@/components/OrgContext';
import { Badge, Card, Empty, ErrorState, Loading } from '@/components/States';
import { api } from '@/lib/api';
import { label, ROLE_LABEL } from '@/lib/roles';
import type { Page, Project, Task } from '@/lib/types';

function Stat({ title, value }: { title: string; value: number | string }) {
  return <div className="rounded-lg border bg-white p-4"><p className="text-sm text-slate-500">{title}</p><p className="mt-1 text-2xl font-bold">{value}</p></div>;
}
function useTotal(orgId: string, qs: string, key: string) {
  return useQuery({ queryKey: ['tasks', key, orgId], queryFn: () => api<Page<unknown>>(`orgs/${orgId}/${qs}`).then((r) => r.meta.total) });
}
function Overview() {
  const { orgId, role } = useOrg();
  const projects = useQuery({ queryKey: ['projects', 'count', orgId], queryFn: () => api<Page<Project>>(`orgs/${orgId}/projects?limit=1`).then((r) => r.meta.total) });
  const todo = useTotal(orgId, 'tasks?limit=1&status=todo', 'todo'); const prog = useTotal(orgId, 'tasks?limit=1&status=in_progress', 'prog'); const done = useTotal(orgId, 'tasks?limit=1&status=done', 'done');
  const err = projects.error ?? todo.error;
  if (err) return <ErrorState error={err} onRetry={() => { void projects.refetch(); void todo.refetch(); }} />;
  return <div className="grid grid-cols-2 gap-4 lg:grid-cols-4"><Stat title="Projects" value={projects.data ?? '…'} /><Stat title="To do" value={todo.data ?? '…'} /><Stat title="In progress" value={prog.data ?? '…'} /><Stat title="Done" value={done.data ?? '…'} />{role === 'auditor' && <p className="col-span-full text-sm text-slate-500">You have read-only access, including the audit log.</p>}</div>;
}
function MyTasks() {
  const { orgId, userId } = useOrg();
  const q = useQuery({ queryKey: ['tasks', 'mine', orgId, userId], queryFn: () => api<Page<Task>>(`orgs/${orgId}/tasks?assigneeId=${userId}&limit=50`).then((r) => r.data.filter((t) => !['done', 'cancelled'].includes(t.status))) });
  if (q.isLoading) return <Loading />; if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  if (!q.data!.length) return <Empty title="Nothing assigned to you" hint="New assignments appear here instantly." />;
  return <ul className="divide-y">{q.data!.map((t) => <li key={t.id} className="flex items-center justify-between py-2"><Link className="text-brand-700 hover:underline" href={`/orgs/${orgId}/tasks/${t.id}`}>{t.title}</Link><Badge>{label(t.status)}</Badge></li>)}</ul>;
}
export default function OrgHome() {
  const { orgName, role } = useOrg();
  return (
    <div className="space-y-6">
      <header><h1 className="text-2xl font-bold">{orgName}</h1><p className="text-sm text-slate-600">Signed in as {ROLE_LABEL[role]}</p></header>
      {role !== 'member' && <Overview />}
      {role !== 'auditor' && <Card title="My open tasks"><MyTasks /></Card>}
    </div>
  );
}
