'use client';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { ErrorState, Loading } from '@/components/States';
import { api } from '@/lib/api';
import { ROLE_LABEL } from '@/lib/roles';
import type { Me } from '@/lib/types';

export default function OrgPicker() {
  const router = useRouter();
  const me = useQuery({ queryKey: ['me'], queryFn: () => api<{ data: Me }>('auth/me').then((r) => r.data) });
  useEffect(() => { if (me.data?.memberships.length === 1 && !me.data.isPlatformAdmin) router.replace(`/orgs/${me.data.memberships[0]!.org_id}`); }, [me.data, router]);
  if (me.isLoading) return <Loading />;
  if (me.isError) return <div className="p-6"><ErrorState error={me.error} onRetry={() => me.refetch()} /></div>;
  return (
    <main className="mx-auto max-w-md p-6">
      <h1 className="mb-4 text-2xl font-bold">Choose an organization</h1>
      <ul className="space-y-2">{me.data!.memberships.map((m) => <li key={m.org_id}><Link href={`/orgs/${m.org_id}`} className="flex items-center justify-between rounded-lg border bg-white p-4 hover:border-brand-600"><span className="font-medium">{m.name}</span><span className="text-sm text-slate-500">{ROLE_LABEL[m.role]}</span></Link></li>)}</ul>
      {me.data!.memberships.length === 0 && <p className="text-sm text-slate-600">You are not a member of any organization yet. Ask an owner for an invitation.</p>}
      {me.data!.isPlatformAdmin && <p className="mt-6"><Link className="text-brand-700 underline" href="/admin">Open platform admin</Link></p>}
    </main>
  );
}
