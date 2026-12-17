'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { FormError, SubmitButton, TextField, useZodForm } from '@/components/Form';
import { useOrg } from '@/components/OrgContext';
import { Badge, Card, Empty, ErrorState, Loading } from '@/components/States';
import { api, ApiError, errorMessage } from '@/lib/api';
import { can, ROLE_LABEL } from '@/lib/roles';
import { nameSchema } from '@/lib/schemas';
import type { Member } from '@/lib/types';

interface Team { id: string; name: string; member_count: number }
function AddMember({ teamId, members }: { teamId: string; members: Member[] }) {
  const { orgId } = useOrg(); const qc = useQueryClient(); const [userId, setUserId] = useState('');
  const m = useMutation({ mutationFn: () => api(`orgs/${orgId}/teams/${teamId}/members`, { method: 'POST', body: { userId } }), onSuccess: () => qc.invalidateQueries({ queryKey: ['teams'] }) });
  return <div className="mt-2 flex gap-2"><select aria-label="Member to add" value={userId} onChange={(e) => setUserId(e.target.value)} className="rounded border px-2 py-1 text-sm"><option value="">Select a member…</option>{members.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>
    <button disabled={!userId || m.isPending} onClick={() => m.mutate()} className="rounded border px-3 py-1 text-sm disabled:opacity-50">Add</button>{m.isError && <span role="alert" className="text-sm text-red-600">{errorMessage(m.error)}</span>}</div>;
}
export default function TeamPage() {
  const { orgId, role } = useOrg(); const qc = useQueryClient(); const f = useZodForm(nameSchema, { name: '' });
  const teams = useQuery({ queryKey: ['teams', orgId], queryFn: () => api<{ data: Team[] }>(`orgs/${orgId}/teams`).then((r) => r.data) });
  const members = useQuery({ queryKey: ['members', orgId], queryFn: () => api<{ data: Member[] }>(`orgs/${orgId}/members`).then((r) => r.data) });
  const create = useMutation({ mutationFn: (v: unknown) => api(`orgs/${orgId}/teams`, { method: 'POST', body: v }), onSuccess: () => { f.reset(); void qc.invalidateQueries({ queryKey: ['teams'] }); } });
  const canWrite = can(role, 'team:write');
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Teams</h1>
      {canWrite && <Card title="New team"><form className="flex items-start gap-3" noValidate aria-label="New team" onSubmit={f.handleSubmit(async (v) => { try { await create.mutateAsync(v); } catch (e) { if (e instanceof ApiError && e.code === 'TEAM_NAME_TAKEN') f.setErrors({ name: 'A team with this name already exists' }); else throw e; } })}>
        <div className="flex-1"><TextField label="Team name" name="name" value={f.values.name!} onChange={(v) => f.set('name', v)} error={f.errors.name} /></div><div className="pt-6"><SubmitButton busy={f.submitting}>Create</SubmitButton></div></form><FormError message={f.formError} /></Card>}
      <Card title="Teams">{teams.isLoading ? <Loading /> : teams.isError ? <ErrorState error={teams.error} onRetry={() => teams.refetch()} /> : teams.data!.length === 0 ? <Empty title="No teams yet" /> :
        <ul className="divide-y">{teams.data!.map((t) => <li key={t.id} className="py-3"><div className="flex justify-between"><span className="font-medium">{t.name}</span><Badge>{t.member_count} members</Badge></div>{canWrite && members.data && <AddMember teamId={t.id} members={members.data} />}</li>)}</ul>}</Card>
      <Card title="People">{members.isLoading ? <Loading /> : members.isError ? <ErrorState error={members.error} /> : <ul className="divide-y text-sm">{members.data!.map((m) => <li key={m.id} className="flex justify-between py-2"><span>{m.name} <span className="text-slate-500">{m.email}</span></span><Badge tone="indigo">{ROLE_LABEL[m.role]}</Badge></li>)}</ul>}</Card>
    </div>
  );
}
