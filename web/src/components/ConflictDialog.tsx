'use client';
import { useEffect, useRef } from 'react';
import type { Task } from '@/lib/types';

export const FIELD_LABEL: Record<string, string> = { title: 'Title', description: 'Description', status: 'Status', priority: 'Priority', assigneeId: 'Assignee', dueDate: 'Due date' };
const theirsValue = (t: Task, k: string) => ({ title: t.title, description: t.description, status: t.status, priority: t.priority, assigneeId: t.assignee_id, dueDate: t.due_date?.slice(0, 10) ?? null } as Record<string, unknown>)[k];

/** Shown on 409 VERSION_CONFLICT: nobody's edit is silently lost; the user decides. */
export function ConflictDialog({ mine, theirs, onKeepTheirs, onApplyMine, onClose }: { mine: Record<string, unknown>; theirs: Task; onKeepTheirs: () => void; onApplyMine: () => void; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.focus(); const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div ref={ref} tabIndex={-1} role="alertdialog" aria-modal="true" aria-labelledby="conflict-title" className="w-full max-w-lg rounded-lg bg-white p-6 shadow-xl">
        <h2 id="conflict-title" className="text-lg font-semibold">Someone else changed this task</h2>
        <p className="mt-1 text-sm text-slate-600">Your changes were not saved, so nothing was overwritten. Compare and choose:</p>
        <table className="mt-4 w-full text-sm"><thead><tr className="text-left text-slate-500"><th className="py-1">Field</th><th>Your change</th><th>Current value</th></tr></thead>
          <tbody>{Object.entries(mine).map(([k, v]) => <tr key={k} className="border-t"><td className="py-1 font-medium">{FIELD_LABEL[k] ?? k}</td><td>{String(v ?? '—')}</td><td>{String(theirsValue(theirs, k) ?? '—')}</td></tr>)}</tbody></table>
        <div className="mt-6 flex flex-wrap justify-end gap-2">
          <button onClick={onClose} className="rounded border px-3 py-2 text-sm">Cancel</button>
          <button onClick={onKeepTheirs} className="rounded border px-3 py-2 text-sm">Use the current version</button>
          <button onClick={onApplyMine} className="rounded bg-brand-600 px-3 py-2 text-sm text-white hover:bg-brand-700">Apply my changes on top</button>
        </div>
      </div>
    </div>
  );
}
