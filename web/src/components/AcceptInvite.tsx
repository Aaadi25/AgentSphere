'use client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter, useSearchParams } from 'next/navigation';
import { api, errorMessage } from '@/lib/api';
import { FormError } from './Form';

export function AcceptInvite() {
  const token = useSearchParams().get('token'); const router = useRouter(); const qc = useQueryClient();
  const m = useMutation({ mutationFn: () => api<{ data: { orgId: string } }>('invitations/accept', { method: 'POST', body: { token } }), onSuccess: async (r) => { await qc.invalidateQueries({ queryKey: ['me'] }); router.push(`/orgs/${r.data.orgId}`); } });
  if (!token) return <p role="alert" className="text-red-700">This invitation link is missing its token.</p>;
  return <div className="space-y-4"><p className="text-sm text-slate-600">You must be signed in with the email address that was invited.</p><FormError message={m.isError ? errorMessage(m.error) : null} />
    <button onClick={() => m.mutate()} disabled={m.isPending} className="rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white disabled:opacity-60">{m.isPending ? 'Joining…' : 'Accept invitation'}</button></div>;
}
