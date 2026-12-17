'use client';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useOrg } from '@/components/OrgContext';
import { Badge, Card, Empty, ErrorState, Forbidden, Loading } from '@/components/States';
import { api } from '@/lib/api';
import { can } from '@/lib/roles';
import type { Page } from '@/lib/types';

interface Row { id: number; actor_id: string | null; action: string; resource_type: string | null; outcome: 'success' | 'denied' | 'failure'; request_id: string | null; created_at: string }
export default function Audit() {
  const { orgId, role } = useOrg(); const [outcome, setOutcome] = useState(''); const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ['audit', orgId, outcome, page], enabled: can(role, 'audit'), queryFn: () => api<Page<Row>>(`orgs/${orgId}/audit-logs?limit=25&page=${page}${outcome ? `&outcome=${outcome}` : ''}`) });
  if (!can(role, 'audit')) return <Forbidden what="the audit log" />;
  const pages = q.data ? Math.max(1, Math.ceil(q.data.meta.total / 25)) : 1;
  return (
    <div className="space-y-6"><h1 className="text-2xl font-bold">Audit log</h1>
      <Card title="Events" action={<label className="text-sm">Outcome <select aria-label="Filter by outcome" value={outcome} onChange={(e) => { setOutcome(e.target.value); setPage(1); }} className="ml-1 rounded border px-2 py-1"><option value="">All</option><option value="success">Success</option><option value="denied">Denied</option><option value="failure">Failure</option></select></label>}>
        {q.isLoading ? <Loading /> : q.isError ? <ErrorState error={q.error} onRetry={() => q.refetch()} /> : q.data!.data.length === 0 ? <Empty title="No events" /> :
          <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="text-slate-500"><tr><th className="py-2">When</th><th>Action</th><th>Outcome</th><th>Request</th></tr></thead>
            <tbody>{q.data!.data.map((r) => <tr key={r.id} className="border-t"><td className="py-2">{new Date(r.created_at).toLocaleString()}</td><td>{r.action}</td><td><Badge tone={r.outcome === 'success' ? 'green' : r.outcome === 'denied' ? 'amber' : 'red'}>{r.outcome}</Badge></td><td className="font-mono text-xs">{r.request_id?.slice(0, 8) ?? '—'}</td></tr>)}</tbody></table></div>}
        <div className="mt-3 flex items-center justify-between text-sm"><button disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="rounded border px-3 py-1 disabled:opacity-50">Previous</button><span>Page {page} of {pages}</span><button disabled={page >= pages} onClick={() => setPage((p) => p + 1)} className="rounded border px-3 py-1 disabled:opacity-50">Next</button></div>
      </Card></div>
  );
}
