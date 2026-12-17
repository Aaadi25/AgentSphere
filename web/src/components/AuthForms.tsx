'use client';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ApiError } from '@/lib/api';
import { loginSchema, signupSchema } from '@/lib/schemas';
import { FormError, SubmitButton, TextField, useZodForm } from './Form';

async function post(url: string, body: unknown) {
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => { throw new ApiError(0, 'NETWORK_ERROR', 'Cannot reach the server. Check your connection and try again.'); });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, json?.error?.code ?? 'ERROR', json?.error?.message ?? 'Something went wrong', json?.error?.details);
  return json;
}
const safeNext = (n: string | null) => (n && n.startsWith('/') && !n.startsWith('//') ? n : '/orgs'); // no open redirects

export function LoginForm() {
  const router = useRouter(); const next = safeNext(useSearchParams().get('next'));
  const f = useZodForm(loginSchema, { email: '', password: '' });
  return (
    <form onSubmit={f.handleSubmit(async (v) => { await post('/api/auth/login', v); router.push(next); router.refresh(); })} className="space-y-4" noValidate aria-label="Log in">
      <TextField label="Email" name="email" type="email" autoComplete="email" value={f.values.email!} onChange={(v) => f.set('email', v)} error={f.errors.email} />
      <TextField label="Password" name="password" type="password" autoComplete="current-password" value={f.values.password!} onChange={(v) => f.set('password', v)} error={f.errors.password} />
      <FormError message={f.formError} />
      <SubmitButton busy={f.submitting}>Log in</SubmitButton>
      <p className="text-sm text-slate-600">New here? <Link className="text-brand-700 underline" href="/signup">Create an organization</Link></p>
    </form>
  );
}
export function SignupForm() {
  const router = useRouter(); const f = useZodForm(signupSchema, { name: '', orgName: '', email: '', password: '' });
  return (
    <form onSubmit={f.handleSubmit(async (v) => { await post('/api/auth/signup', v); router.push('/orgs'); router.refresh(); })} className="space-y-4" noValidate aria-label="Sign up">
      <TextField label="Your name" name="name" autoComplete="name" value={f.values.name!} onChange={(v) => f.set('name', v)} error={f.errors.name} />
      <TextField label="Organization name" name="orgName" value={f.values.orgName!} onChange={(v) => f.set('orgName', v)} error={f.errors.orgName} />
      <TextField label="Email" name="email" type="email" autoComplete="email" value={f.values.email!} onChange={(v) => f.set('email', v)} error={f.errors.email} />
      <TextField label="Password" name="password" type="password" autoComplete="new-password" hint="At least 10 characters" value={f.values.password!} onChange={(v) => f.set('password', v)} error={f.errors.password} />
      <FormError message={f.formError} />
      <SubmitButton busy={f.submitting}>Create account</SubmitButton>
      <p className="text-sm text-slate-600">Already have an account? <Link className="text-brand-700 underline" href="/login">Log in</Link></p>
    </form>
  );
}
