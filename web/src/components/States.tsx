import type { ReactNode } from 'react';
import { errorMessage } from '@/lib/api';

export const Loading = ({ label = 'Loading…' }: { label?: string }) => <p role="status" className="py-8 text-center text-sm text-slate-500">{label}</p>;
export const Empty = ({ title, hint }: { title: string; hint?: string }) => <div className="rounded-lg border border-dashed border-slate-300 py-10 text-center"><p className="font-medium text-slate-700">{title}</p>{hint && <p className="mt-1 text-sm text-slate-500">{hint}</p>}</div>;
export const ErrorState = ({ error, onRetry }: { error: unknown; onRetry?: () => void }) => (
  <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-800">
    <p>{errorMessage(error)}</p>{onRetry && <button onClick={onRetry} className="mt-2 rounded border border-red-300 px-2 py-1 text-red-800 hover:bg-red-100">Try again</button>}
  </div>
);
export const Forbidden = ({ what = 'this page' }: { what?: string }) => <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 p-6 text-amber-900"><h2 className="font-semibold">Not available for your role</h2><p className="mt-1 text-sm">Your role does not have access to {what}.</p></div>;
export const Card = ({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) => <section className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm"><div className="mb-3 flex items-center justify-between"><h2 className="font-semibold text-slate-800">{title}</h2>{action}</div>{children}</section>;
export const Badge = ({ children, tone = 'slate' }: { children: ReactNode; tone?: 'slate' | 'green' | 'amber' | 'red' | 'indigo' }) => {
  const t = { slate: 'bg-slate-100 text-slate-700', green: 'bg-green-100 text-green-800', amber: 'bg-amber-100 text-amber-800', red: 'bg-red-100 text-red-800', indigo: 'bg-indigo-100 text-indigo-800' }[tone];
  return <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${t}`}>{children}</span>;
};
