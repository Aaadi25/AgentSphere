'use client';
import { useState } from 'react';
import { ApiError, api } from '@/lib/api';
import { allowedStatuses, can, label, type Role } from '@/lib/roles';
import { PRIORITIES, type Member, type Task } from '@/lib/types';
import { ConflictDialog } from './ConflictDialog';
import { FormError, SelectField, SubmitButton, TextArea, TextField } from './Form';

type Form = { title: string; description: string; status: string; priority: string; assigneeId: string; dueDate: string };
const fromTask = (t: Task): Form => ({ title: t.title, description: t.description, status: t.status, priority: t.priority, assigneeId: t.assignee_id ?? '', dueDate: t.due_date?.slice(0, 10) ?? '' });

export function TaskEditor({ orgId, task, role, userId, members, latestVersion, onSaved }: { orgId: string; task: Task; role: Role; userId: string; members: Member[]; latestVersion?: number; onSaved: (t: Task) => void }) {
  const [form, setForm] = useState<Form>(fromTask(task));
  const [base, setBase] = useState<Task>(task);
  const [error, setError] = useState<string | null>(null); const [busy, setBusy] = useState(false); const [saved, setSaved] = useState(false);
  const [conflict, setConflict] = useState<{ mine: Record<string, unknown>; theirs: Task } | null>(null);
  const editAny = can(role, 'task:edit_any');
  const canEdit = editAny || (can(role, 'task:edit_own') && (base.assignee_id === userId || base.created_by === userId));
  const set = (k: keyof Form) => (v: string) => { setSaved(false); setForm((f) => ({ ...f, [k]: v })); };

  const changes = (): Record<string, unknown> => {
    const o = fromTask(base); const c: Record<string, unknown> = {};
    if (form.title !== o.title) c.title = form.title.trim();
    if (form.description !== o.description) c.description = form.description;
    if (form.status !== o.status) c.status = form.status;
    if (form.priority !== o.priority) c.priority = form.priority;
    if (form.assigneeId !== o.assigneeId) c.assigneeId = form.assigneeId || null;
    if (form.dueDate !== o.dueDate) c.dueDate = form.dueDate || null;
    return c;
  };
  async function save(version: number, patch: Record<string, unknown>) {
    setBusy(true); setError(null);
    try {
      const r = await api<{ data: Task }>(`orgs/${orgId}/tasks/${base.id}`, { method: 'PATCH', body: { version, ...patch } });
      setBase(r.data); setForm(fromTask(r.data)); setConflict(null); setSaved(true); onSaved(r.data);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'VERSION_CONFLICT') setConflict({ mine: patch, theirs: (e.details as { current: Task }).current });
      else setError(e instanceof Error ? e.message : 'Could not save');
    } finally { setBusy(false); }
  }
  const submit = (e: React.FormEvent) => { e.preventDefault(); if (!form.title.trim()) { setError('Title is required'); return; } const c = changes(); if (!Object.keys(c).length) { setError('No changes to save'); return; } void save(base.version, c); };

  return (
    <form onSubmit={submit} className="space-y-4" aria-label="Edit task" noValidate>
      <TextField label="Title" name="title" value={form.title} onChange={set('title')} disabled={!canEdit} />
      <TextArea label="Description" name="description" value={form.description} onChange={set('description')} disabled={!canEdit} />
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField label="Status" name="status" value={form.status} onChange={set('status')} disabled={!canEdit} options={allowedStatuses(base.status).map((s) => ({ value: s, label: label(s) }))} />
        <SelectField label="Priority" name="priority" value={form.priority} onChange={set('priority')} disabled={!canEdit} options={PRIORITIES.map((p) => ({ value: p, label: p }))} />
        <SelectField label="Assignee" name="assigneeId" value={form.assigneeId} onChange={set('assigneeId')} disabled={!editAny} options={[{ value: '', label: 'Unassigned' }, ...members.map((m) => ({ value: m.id, label: m.name }))]} />
        <TextField label="Due date" name="dueDate" type="date" value={form.dueDate} onChange={set('dueDate')} disabled={!canEdit} />
      </div>
      {latestVersion !== undefined && latestVersion > base.version && !conflict && <p role="status" className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">This task was updated by someone else (now version {latestVersion}). Your edits are kept; when you save, you can compare before anything is overwritten.</p>}
      <FormError message={error} />
      {saved && <p role="status" className="text-sm text-green-700">Saved (version {base.version}).</p>}
      {canEdit ? <SubmitButton busy={busy}>Save changes</SubmitButton> : <p className="text-sm text-slate-500">You can view this task but not edit it.</p>}
      {conflict && <ConflictDialog mine={conflict.mine} theirs={conflict.theirs}
        onClose={() => setConflict(null)}
        onKeepTheirs={() => { setBase(conflict.theirs); setForm(fromTask(conflict.theirs)); setConflict(null); onSaved(conflict.theirs); }}
        onApplyMine={() => void save(conflict.theirs.version, conflict.mine)} />}
    </form>
  );
}
