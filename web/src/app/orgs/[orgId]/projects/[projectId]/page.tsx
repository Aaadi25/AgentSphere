'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useState } from 'react';
import { FormError, SelectField, SubmitButton, TextField, useZodForm } from '@/components/Form';
import { useOrg } from '@/components/OrgContext';
import { Badge, Card, Empty, ErrorState, Loading } from '@/components/States';
import { api } from '@/lib/api';
import { can, label, STATUSES } from '@/lib/roles';
import { taskCreateSchema } from '@/lib/schemas';
import { PRIORITIES, type Page, type Project, type Task } from '@/lib/types';

const tone = (p: string) => (p === 'urgent' ? 'red' : p === 'high' ? 'amber' : 'slate') as 'red' | 'amber' | 'slate';
function NewTask({ projectId }: { projectId: string }) {
  const { orgId } = useOrg(); const qc = useQueryClient(); const f = useZodForm(taskCreateSchema, { title: '', priority: 'medium', dueDate: '' });
  const m = useMutation({ mutationFn: (v: { title: string; priority: string; dueDate?: string }) => api(`orgs/${orgId}/tasks`, { method: 'POST', body: { projectId, ...v } }), onSuccess: () => { f.reset(); void qc.invalidateQueries({ queryKey: ['tasks'] }); } });
  return (
    <form className="grid gap-3 sm:grid-cols-[1fr_9rem_10rem_auto] sm:items-start" noValidate aria-label="New task" onSubmit={f.handleSubmit(async (v) => { await m.mutateAsync(v as { title: string; priority: string; dueDate?: string }); })}>
      <TextField label="Title" name="title" value={f.values.title!} onChange={(v) => f.set('title', v)} error={f.errors.title} />
      <SelectField label="Priority" name="priority" value={f.values.priority!} onChange={(v) => f.set('priority', v)} options={PRIORITIES.map((p) => ({ value: p, label: p }))} />
      <TextField label="Due date" name="dueDate" type="date" value={f.values.dueDate!} onChange={(v) => f.set('dueDate', v)} />
      <div className="sm:pt-6"><SubmitButton busy={f.submitting}>Add task</SubmitButton></div>
      <div className="sm:col-span-4"><FormError message={f.formError} /></div>
    </form>
  );
}
export default function ProjectPage() {
  const { projectId } = useParams<{ projectId: string }>(); const { orgId, role } = useOrg(); const [status, setStatus] = useState('');
  const project = useQuery({ queryKey: ['project', orgId, projectId], queryFn: () => api<{ data: Project }>(`orgs/${orgId}/projects/${projectId}`).then((r) => r.data) });
  const tasks = useQuery({ queryKey: ['tasks', 'project', orgId, projectId, status], queryFn: () => api<Page<Task>>(`orgs/${orgId}/tasks?projectId=${projectId}&limit=100${status ? `&status=${status}` : ''}`) });
  if (project.isLoading) return <Loading />; if (project.isError) return <ErrorState error={project.error} onRetry={() => project.refetch()} />;
  return (
    <div className="space-y-6">
      <header><Link href={`/orgs/${orgId}/projects`} className="text-sm text-brand-700 hover:underline">← Projects</Link><h1 className="text-2xl font-bold">{project.data!.name} <Badge tone="indigo">{project.data!.key}</Badge></h1></header>
      {can(role, 'task:create') && <Card title="Add a task"><NewTask projectId={projectId} /></Card>}
      <Card title="Tasks" action={<label className="text-sm">Status <select aria-label="Filter by status" value={status} onChange={(e) => setStatus(e.target.value)} className="ml-1 rounded border px-2 py-1"><option value="">All</option>{STATUSES.map((s) => <option key={s} value={s}>{label(s)}</option>)}</select></label>}>
        {tasks.isLoading && <Loading />}{tasks.isError && <ErrorState error={tasks.error} onRetry={() => tasks.refetch()} />}
        {tasks.data && (tasks.data.data.length === 0 ? <Empty title="No tasks here" hint="Tasks appear instantly as teammates add them." /> :
          <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="text-slate-500"><tr><th className="py-2">Task</th><th>Status</th><th>Priority</th><th>Due</th></tr></thead>
            <tbody>{tasks.data.data.map((t) => <tr key={t.id} className="border-t"><td className="py-2"><Link className="text-brand-700 hover:underline" href={`/orgs/${orgId}/tasks/${t.id}`}>{t.title}</Link></td><td>{label(t.status)}</td><td><Badge tone={tone(t.priority)}>{t.priority}</Badge></td><td>{t.due_date?.slice(0, 10) ?? '—'}</td></tr>)}</tbody></table></div>)}
      </Card>
    </div>
  );
}
