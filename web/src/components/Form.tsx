'use client';
import { useId, useState, type FormEvent, type ReactNode } from 'react';
import type { z } from 'zod';

export type Errors = Record<string, string>;
/** Reusable form state with schema validation, visible per-field errors and a server error slot. */
export function useZodForm<S extends z.ZodType<Record<string, unknown>>>(schema: S, initial: Record<string, string>) {
  const [values, setValues] = useState<Record<string, string>>(initial);
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const set = (name: string, v: string) => setValues((x) => ({ ...x, [name]: v }));
  const handleSubmit = (onValid: (data: z.infer<S>) => Promise<void>) => async (e: FormEvent) => {
    e.preventDefault(); setFormError(null);
    const clean = Object.fromEntries(Object.entries(values).filter(([, v]) => v !== ''));
    const r = schema.safeParse(clean);
    if (!r.success) { setErrors(Object.fromEntries(r.error.issues.map((i) => [String(i.path[0]), i.message]))); return; }
    setErrors({}); setSubmitting(true);
    try { await onValid(r.data as z.infer<S>); } catch (err) { setFormError(err instanceof Error ? err.message : 'Something went wrong'); } finally { setSubmitting(false); }
  };
  return { values, set, errors, setErrors, formError, setFormError, submitting, handleSubmit, reset: () => setValues(initial) };
}

const base = 'mt-1 block w-full rounded-md border px-3 py-2 text-sm shadow-sm focus:border-brand-600 disabled:bg-slate-100';
export function Field({ label, name, error, children, hint }: { label: string; name: string; error?: string; hint?: string; children: (p: { id: string; 'aria-invalid': boolean; 'aria-describedby'?: string; className: string }) => ReactNode }) {
  const id = useId(); const eid = `${id}-err`;
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium text-slate-700">{label}</label>
      {children({ id, 'aria-invalid': !!error, 'aria-describedby': error ? eid : undefined, className: `${base} ${error ? 'border-red-500' : 'border-slate-300'}` })}
      {hint && !error && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
      {error && <p id={eid} role="alert" className="mt-1 text-sm text-red-600" data-testid={`error-${name}`}>{error}</p>}
    </div>
  );
}
export function TextField(p: { label: string; name: string; value: string; onChange: (v: string) => void; error?: string; type?: string; autoComplete?: string; hint?: string; disabled?: boolean }) {
  return <Field label={p.label} name={p.name} error={p.error} hint={p.hint}>{(a) => <input {...a} name={p.name} type={p.type ?? 'text'} value={p.value} autoComplete={p.autoComplete} disabled={p.disabled} onChange={(e) => p.onChange(e.target.value)} />}</Field>;
}
export function SelectField(p: { label: string; name: string; value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; error?: string; disabled?: boolean }) {
  return <Field label={p.label} name={p.name} error={p.error}>{(a) => <select {...a} name={p.name} value={p.value} disabled={p.disabled} onChange={(e) => p.onChange(e.target.value)}>{p.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>}</Field>;
}
export function TextArea(p: { label: string; name: string; value: string; onChange: (v: string) => void; error?: string; rows?: number; disabled?: boolean }) {
  return <Field label={p.label} name={p.name} error={p.error}>{(a) => <textarea {...a} name={p.name} rows={p.rows ?? 4} value={p.value} disabled={p.disabled} onChange={(e) => p.onChange(e.target.value)} />}</Field>;
}
export function SubmitButton({ children, busy, disabled }: { children: ReactNode; busy: boolean; disabled?: boolean }) {
  return <button type="submit" disabled={busy || disabled} className="rounded-md bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-60">{busy ? 'Please wait…' : children}</button>;
}
export function FormError({ message }: { message: string | null }) {
  return message ? <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{message}</p> : null;
}
