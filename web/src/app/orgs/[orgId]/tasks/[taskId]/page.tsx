'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { FormError, SubmitButton, TextArea, useZodForm } from '@/components/Form';
import { useOrg } from '@/components/OrgContext';
import { Card, Empty, ErrorState, Loading } from '@/components/States';
import { TaskEditor } from '@/components/TaskEditor';
import { api } from '@/lib/api';
import { can } from '@/lib/roles';
import { commentSchema } from '@/lib/schemas';
import type { Member, Task } from '@/lib/types';

interface Activity { id: number; type: string; task_version: number | null; changes: Record<string, unknown>; created_at: string; actor_id: string | null }
interface Comment { id: string; author_id: string; body: string; created_at: string }
const when = (s: string) => new Date(s).toLocaleString();

function Comments({ taskId }: { taskId: string }) {
  const { orgId, role } = useOrg(); const qc = useQueryClient(); const f = useZodForm(commentSchema, { body: '' });
  const q = useQuery({ queryKey: ['comments', taskId], queryFn: () => api<{ data: Comment[] }>(`orgs/${orgId}/tasks/${taskId}/comments`).then((r) => r.data) });
  const m = useMutation({ mutationFn: (v: unknown) => api(`orgs/${orgId}/tasks/${taskId}/comments`, { method: 'POST', body: v }), onSuccess: () => { f.reset(); void qc.invalidateQueries({ queryKey: ['comments', taskId] }); void qc.invalidateQueries({ queryKey: ['activity', taskId] }); } });
  return (
    <Card title="Comments">
      {q.isLoading ? <Loading /> : q.isError ? <ErrorState error={q.error} /> : q.data!.length === 0 ? <Empty title="No comments yet" /> :
        <ul className="space-y-3">{q.data!.map((c) => <li key={c.id} className="rounded bg-slate-50 p-3 text-sm"><p className="whitespace-pre-wrap">{c.body}</p><p className="mt-1 text-xs text-slate-500">{when(c.created_at)}</p></li>)}</ul>}
      {can(role, 'comment') && <form className="mt-4 space-y-2" noValidate aria-label="Add comment" onSubmit={f.handleSubmit(async (v) => { await m.mutateAsync(v); })}>
        <TextArea label="Add a comment" name="body" rows={3} value={f.values.body!} onChange={(v) => f.set('body', v)} error={f.errors.body} /><FormError message={f.formError} /><SubmitButton busy={f.submitting}>Comment</SubmitButton></form>}
    </Card>
  );
}
function Timeline({ taskId }: { taskId: string }) {
  const { orgId } = useOrg();
  const q = useQuery({ queryKey: ['activity', taskId], queryFn: () => api<{ data: Activity[] }>(`orgs/${orgId}/tasks/${taskId}/activity`).then((r) => r.data) });
  if (q.isLoading) return <Loading />; if (q.isError) return <ErrorState error={q.error} />;
  return <ol className="space-y-2 text-sm">{q.data!.map((e) => <li key={e.id} className="border-l-2 border-brand-600 pl-3"><span className="font-medium">{e.type}</span>{e.task_version ? <span className="text-slate-500"> · v{e.task_version}</span> : null}<span className="block text-xs text-slate-500">{when(e.created_at)}</span>{Object.keys(e.changes ?? {}).length > 0 && <code className="block break-all text-xs text-slate-600">{JSON.stringify(e.changes)}</code>}</li>)}</ol>;
}
export default function TaskPage() {
  const { taskId } = useParams<{ taskId: string }>(); const { orgId, role, userId } = useOrg(); const qc = useQueryClient();
  const task = useQuery({ queryKey: ['task', orgId, taskId], queryFn: () => api<{ data: Task }>(`orgs/${orgId}/tasks/${taskId}`).then((r) => r.data) });
  const members = useQuery({ queryKey: ['members', orgId], queryFn: () => api<{ data: Member[] }>(`orgs/${orgId}/members`).then((r) => r.data) });
  if (task.isLoading || members.isLoading) return <Loading />;
  if (task.isError) return <ErrorState error={task.error} onRetry={() => task.refetch()} />;
  return (
    <div className="space-y-6">
      <header><Link href={`/orgs/${orgId}/projects/${task.data!.project_id}`} className="text-sm text-brand-700 hover:underline">← Back to project</Link><h1 className="text-2xl font-bold">{task.data!.title}</h1></header>
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {/* Not keyed by version: a live update must never wipe what the user is typing. A stale save is caught by the 409 compare dialog. */}
          <Card title="Details"><TaskEditor orgId={orgId} task={task.data!} role={role} userId={userId} members={members.data ?? []} latestVersion={task.data!.version} onSaved={(t) => { qc.setQueryData(['task', orgId, taskId], t); void qc.invalidateQueries({ queryKey: ['activity', taskId] }); }} /></Card>
          <Comments taskId={taskId} />
        </div>
        <Card title="Activity"><Timeline taskId={taskId} /></Card>
      </div>
    </div>
  );
}
