'use client';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { api } from '@/lib/api';
import type { Me } from '@/lib/types';
import { ErrorState, Forbidden, Loading } from './States';

// Platform-administrator layout: separate from the tenant layouts and gated on the isPlatformAdmin flag.
export function AdminShell({ children }: { children: ReactNode }) {
  const me = useQuery({ queryKey: ['me'], queryFn: () => api<{ data: Me }>('auth/me').then((r) => r.data) });
  if (me.isLoading) return <Loading />; if (me.isError) return <div className="p-6"><ErrorState error={me.error} onRetry={() => me.refetch()} /></div>;
  if (!me.data!.isPlatformAdmin) return <div className="mx-auto max-w-lg p-8"><Forbidden what="platform administration" /><Link className="mt-4 inline-block text-brand-700 underline" href="/orgs">Back to my organizations</Link></div>;
  return (<div className="min-h-screen"><header className="border-b bg-slate-900 px-6 py-3 text-white"><nav aria-label="Admin" className="flex items-center justify-between"><span className="font-semibold">App · Platform admin</span><Link className="text-sm underline" href="/orgs">My organizations</Link></nav></header><main id="main" className="mx-auto max-w-5xl p-6">{children}</main></div>);
}
