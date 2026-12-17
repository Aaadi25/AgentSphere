'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { FormError, SelectField, SubmitButton, TextField, useZodForm } from '@/components/Form';
import { useOrg } from '@/components/OrgContext';
import { Badge, Card, Empty, ErrorState, Forbidden, Loading } from '@/components/States';
import { api, ApiError, errorMessage } from '@/lib/api';
import { can } from '@/lib/roles';
import { inviteSchema } from '@/lib/schemas';

interface Invite { id: string; email: string; role: string; status: string; expires_at: string }
export default function Invitations() {
  const { orgId, role } = useOrg(); const qc = useQueryClient(); const [link, setLink] = useState<string | null>(null);
  const f = useZodForm(inviteSchema, { email: '', role: 'member' });
  const list = useQuery({ queryKey: ['invitations', orgId], enabled: can(role, 'invite'), queryFn: () => api<{ data: Invite[] }>(`orgs/${orgId}/invitations`).then((r) => r.data) });
  const create = useMutation({ mutationFn: (v: unknown) => api<{ data: { token: string } }>(`orgs/${orgId}/invitations`, { method: 'POST', body: v }), onSuccess: (r) => { setLink(`${window.location.origin}/invite/accept?token=${r.data.token}`); f.reset(); void qc.invalidateQueries({ queryKey: ['invitations'] }); } });
  const revoke = useMutation({ mutationFn: (id: string) => api(`orgs/${orgId}/invitations/${id}`, { method: 'DELETE' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['invitations'] }) });
  if (!can(role, 'invite')) return <Forbidden what="invitations" />;
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Invitations</h1>
      <Card title="Invite someone">
        <form className="grid gap-3 sm:grid-cols-[1fr_12rem_auto] sm:items-start" noValidate aria-label="Invite" onSubmit={f.handleSubmit(async (v) => { try { await create.mutateAsync(v); } catch (e) { if (e instanceof ApiError && (e.code === 'INVITE_PENDING' || e.code === 'ALREADY_MEMBER')) f.setErrors({ email: e.message }); else throw e; } })}>
          <TextField label="Email" name="email" type="email" value={f.values.email!} onChange={(v) => f.set('email', v)} error={f.errors.email} />
          <SelectField label="Role" name="role" value={f.values.role!} onChange={(v) => f.set('role', v)} options={[{ value: 'member', label: 'Team member' }, { value: 'project_manager', label: 'Project manager' }, { value: 'auditor', label: 'Auditor' }]} />
          <div className="sm:pt-6"><SubmitButton busy={f.submitting}>Send invitation</SubmitButton></div><div className="sm:col-span-3"><FormError message={f.formError} /></div>
        </form>
        {link && <div role="status" className="mt-4 rounded bg-green-50 p-3 text-sm text-green-900"><p>Invitation created. If email delivery is not configured, share this link (shown only once):</p><code className="mt-1 block break-all">{link}</code></div>}
      </Card>
      <Card title="Invitations">{list.isLoading ? <Loading /> : list.isError ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : list.data!.length === 0 ? <Empty title="No invitations yet" /> :
        <ul className="divide-y text-sm">{list.data!.map((i) => <li key={i.id} className="flex items-center justify-between py-2"><span>{i.email} <Badge>{i.role.replace('_', ' ')}</Badge></span><span className="flex items-center gap-3"><Badge tone={i.status === 'pending' ? 'amber' : i.status === 'accepted' ? 'green' : 'slate'}>{i.status}</Badge>{i.status === 'pending' && <button onClick={() => revoke.mutate(i.id)} className="text-red-600 hover:underline">Revoke</button>}</span></li>)}</ul>}
        {revoke.isError && <p role="alert" className="mt-2 text-sm text-red-600">{errorMessage(revoke.error)}</p>}</Card>
    </div>
  );
}
