'use client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { api } from '@/lib/api';
import { ROLE_LABEL } from '@/lib/roles';
import type { Me } from '@/lib/types';
import { OrgContext } from './OrgContext';
import { RoleNav } from './RoleNav';
import { Badge, ErrorState, Loading } from './States';
import { useLiveEvents } from './useLiveEvents';

export function OrgShell({ children }: { children: ReactNode }) {
  const { orgId } = useParams<{ orgId: string }>();
  const me = useQuery({ queryKey: ['me'], queryFn: () => api<{ data: Me }>('auth/me').then((r) => r.data) });
  const qc = useQueryClient(); const router = useRouter(); const [open, setOpen] = useState(false);
  useLiveEvents(orgId, (type) => {
    if (type.startsWith('task') || type.startsWith('comment')) { void qc.invalidateQueries({ queryKey: ['tasks'] }); void qc.invalidateQueries({ queryKey: ['task'] }); void qc.invalidateQueries({ queryKey: ['activity'] }); void qc.invalidateQueries({ queryKey: ['comments'] }); }
    if (type === 'notification.created') void qc.invalidateQueries({ queryKey: ['notifications'] });
  });
  if (me.isLoading) return <Loading label="Loading your workspace…" />;
  if (me.isError) return <div className="p-6"><ErrorState error={me.error} onRetry={() => me.refetch()} /></div>;
  const m = me.data!.memberships.find((x) => x.org_id === orgId);
  if (!m) return <div className="mx-auto max-w-md p-8 text-center"><h1 className="text-xl font-semibold">Organization not found</h1><p className="mt-2 text-sm text-slate-600">You are not a member of this organization.</p><Link className="mt-4 inline-block text-brand-700 underline" href="/orgs">Choose another organization</Link></div>;
  const signOut = async () => { await fetch('/api/auth/logout', { method: 'POST' }); qc.clear(); router.push('/login'); };
  return (
    <OrgContext.Provider value={{ orgId, orgName: m.name, role: m.role, userId: me.data!.user.id }}>
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:rounded focus:bg-white focus:p-2">Skip to content</a>
      <div className="min-h-screen md:flex">
        <header className="flex items-center justify-between border-b bg-white px-4 py-3 md:hidden">
          <span className="font-semibold">{m.name}</span>
          <button aria-expanded={open} aria-controls="sidebar" onClick={() => setOpen((o) => !o)} className="rounded border px-3 py-1 text-sm">Menu</button>
        </header>
        <aside id="sidebar" className={`${open ? 'block' : 'hidden'} w-full border-r bg-white p-4 md:block md:w-64 md:shrink-0`}>
          <div className="mb-4 hidden md:block"><p className="font-semibold text-slate-900">{m.name}</p><Badge tone="indigo">{ROLE_LABEL[m.role]}</Badge></div>
          <RoleNav orgId={orgId} role={m.role} onNavigate={() => setOpen(false)} />
          <div className="mt-6 space-y-2 border-t pt-4 text-sm">
            <p className="truncate text-slate-500" title={me.data!.user.email}>{me.data!.user.name}</p>
            {me.data!.memberships.length > 1 && <Link href="/orgs" className="block text-brand-700 hover:underline">Switch organization</Link>}
            {me.data!.isPlatformAdmin && <Link href="/admin" className="block text-brand-700 hover:underline">Platform admin</Link>}
            <button onClick={signOut} className="text-slate-600 hover:underline">Sign out</button>
          </div>
        </aside>
        <main id="main" className="flex-1 bg-slate-50 p-4 md:p-8" tabIndex={-1}>{children}</main>
      </div>
    </OrgContext.Provider>
  );
}
