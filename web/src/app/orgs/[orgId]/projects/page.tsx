'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { FormError, SubmitButton, TextField, useZodForm } from '@/components/Form';
import { useOrg } from '@/components/OrgContext';
import { Badge, Card, Empty, ErrorState, Loading } from '@/components/States';
import { api, ApiError } from '@/lib/api';
import { projectSchema } from '@/lib/schemas';
import { can } from '@/lib/roles';
import type { Page, Project } from '@/lib/types';

function NewProject() {
  const { orgId } = useOrg(); const qc = useQueryClient(); const f = useZodForm(projectSchema, { key: '', name: '' });
  const m = useMutation({ mutationFn: (v: unknown) => api(`orgs/${orgId}/projects`, { method: 'POST', body: v }), onSuccess: () => { f.reset(); void qc.invalidateQueries({ queryKey: ['projects'] }); } });
  return (
    <form className="grid gap-3 sm:grid-cols-[8rem_1fr_auto] sm:items-start" noValidate aria-label="New project"
      onSubmit={f.handleSubmit(async (v) => { try { await m.mutateAsync(v); } catch (e) { if (e instanceof ApiError && e.code === 'PROJECT_KEY_TAKEN') f.setErrors({ key: 'This key is already used' }); else throw e; } })}>
      <TextField label="Key" name="key" value={f.values.key!} onChange={(v) => f.set('key', v.toUpperCase())} error={f.errors.key} />
      <TextField label="Name" name="name" value={f.values.name!} onChange={(v) => f.set('name', v)} error={f.errors.name} />
      <div className="sm:pt-6"><SubmitButton busy={f.submitting}>Create project</SubmitButton></div>
      <div className="sm:col-span-3"><FormError message={f.formError} /></div>
    </form>
  );
}
export default function Projects() {
  const { orgId, role } = useOrg();
  const q = useQuery({ queryKey: ['projects', orgId], queryFn: () => api<Page<Project>>(`orgs/${orgId}/projects?limit=100`) });
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Projects</h1>
      {can(role, 'project:write') && <Card title="New project"><NewProject /></Card>}
      {q.isLoading && <Loading />}{q.isError && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.data && (q.data.data.length === 0 ? <Empty title="No projects yet" hint={can(role, 'project:write') ? 'Create your first project above.' : 'A project manager will add projects here.'} /> :
        <ul className="grid gap-3 sm:grid-cols-2">{q.data.data.map((p) => <li key={p.id}><Link href={`/orgs/${orgId}/projects/${p.id}`} className="block rounded-lg border bg-white p-4 hover:border-brand-600"><div className="flex items-center justify-between"><span className="font-semibold">{p.name}</span><Badge tone="indigo">{p.key}</Badge></div><p className="mt-1 text-sm text-slate-500">{p.status.replace('_', ' ')}</p></Link></li>)}</ul>)}
    </div>
  );
}
